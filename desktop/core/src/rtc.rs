//! The mesh: one PeerConnection per person in my channel, with the rules of web/src/lib/{mesh,peer}.ts.
//!
//! Whoever enters a channel offers. `generation` numbers the generations of a link: a rebuilt connection gets a higher one,
//! which tells the answering side to throw its old connection away. Candidates are queued until the SDP they belong
//! to has been sent (or received). The offerer restarts ICE after a drop; after three failed restarts it rebuilds.
//!
//! Every link is a small task that owns its PeerConnection and handles one message at a time, which is the
//! serial negotiation chain of the browser version.

use crate::{
    protocol::{CandidateInit, SignalData},
    route::{Cand, classify_route, estimate_delay, snap_frame},
    sdp::munge_opus_sdp,
    Route,
};
use libwebrtc::{
    audio_source::{AudioSourceOptions, native::NativeAudioSource},
    audio_stream::native::{NativeAudioStream, NativeAudioStreamOptions},
    peer_connection::{AnswerOptions, OfferOptions, PeerConnection, PeerConnectionState, SignalingState},
    peer_connection_factory::{IceServer, PeerConnectionFactory, RtcConfiguration, native::PeerConnectionFactoryExt},
    prelude::{AudioFrame, IceCandidate, MediaStreamTrack, Priority, RtcAudioTrack, SdpType, SessionDescription},
    rtp_sender::RtpSender,
    stats::RtcStats,
};
use futures_util::{FutureExt, StreamExt};
use rtrb::{Consumer, RingBuffer};
use std::{
    borrow::Cow,
    collections::HashMap,
    future::pending,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU32, Ordering},
    },
    time::{Duration, Instant},
};
use tokio::{
    sync::mpsc::{UnboundedReceiver, UnboundedSender, unbounded_channel},
    task::JoinHandle,
    time::sleep_until,
};

const MAX_RESTARTS: u32 = 3;
const DISCONNECT_GRACE: Duration = Duration::from_secs(4);
const RECOVERY_RETRY: Duration = Duration::from_secs(10);
const OFFER_PATIENCE: Duration = Duration::from_secs(5);
const STATS_EVERY: Duration = Duration::from_secs(2);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ConnState {
    New,
    Connecting,
    Connected,
    Disconnected,
    Failed,
    Closed,
}

impl From<PeerConnectionState> for ConnState {
    fn from(s: PeerConnectionState) -> Self {
        match s {
            PeerConnectionState::New => ConnState::New,
            PeerConnectionState::Connecting => ConnState::Connecting,
            PeerConnectionState::Connected => ConnState::Connected,
            PeerConnectionState::Disconnected => ConnState::Disconnected,
            PeerConnectionState::Failed => ConnState::Failed,
            PeerConnectionState::Closed => ConnState::Closed,
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct LinkStats {
    pub rtt_ms: Option<f64>,
    pub route: Option<Route>,
    pub jitter_buffer_ms: Option<f64>,
    pub frame_ms: Option<u32>,
    pub packets_received: u64,
    pub packets_lost: i64,
    pub bitrate_kbps: Option<f64>,
}

pub enum RtcEvent {
    Signal { to: String, data: SignalData },
    State { id: String, state: ConnState },
    /// A person's audio is flowing: the ring the mixer reads, and the level the receive task keeps up to date.
    Audio { id: String, key: u32, cons: Consumer<f32>, level: Arc<AtomicU32> },
    Stats { id: String, stats: LinkStats },
}

/// What every link shares.
pub struct RtcEnv {
    factory: PeerConnectionFactory,
    track: RtcAudioTrack,
    pub source: NativeAudioSource,
    events: UnboundedSender<RtcEvent>,
    ice: Mutex<Vec<IceServer>>,
    next_key: AtomicU32,
}

impl RtcEnv {
    pub fn new(events: UnboundedSender<RtcEvent>) -> Arc<Self> {
        let factory = PeerConnectionFactory::default();
        // No queue: frames go straight to the encoder and must be exactly 10 ms. Echo cancellation, noise suppression
        // and gain control stay off: our own chain does the job and libwebrtc's would only add delay.
        let source = NativeAudioSource::new(AudioSourceOptions::default(), 48_000, 1, 0);
        let track = factory.create_audio_track("callout-mic", source.clone());
        Arc::new(Self { factory, track, source, events, ice: Mutex::new(Vec::new()), next_key: AtomicU32::new(1) })
    }

    pub fn set_ice_servers(&self, servers: Vec<IceServer>) {
        if let Ok(mut g) = self.ice.lock() {
            *g = servers;
        }
    }

    fn ice_servers(&self) -> Vec<IceServer> {
        self.ice.lock().map(|g| g.clone()).unwrap_or_default()
    }

    /// Hands one 10 ms frame (480 samples at 48 kHz) to the encoder. Synchronous: the source has no queue.
    pub fn push_frame(&self, pcm: &[i16]) {
        let frame = AudioFrame { data: Cow::Borrowed(pcm), sample_rate: 48_000, num_channels: 1, samples_per_channel: pcm.len() as u32 };
        let _ = self.source.capture_frame(&frame).now_or_never();
    }
}

pub enum LinkCmd {
    Signal(SignalData),
    Candidate { generation: u32, cand: CandidateInit },
    State { generation: u32, state: ConnState },
    Track { generation: u32, track: RtcAudioTrack },
    /// Output latency of this machine, for the delay estimate.
    Locals { output_ms: f64, chain_ms: f64 },
    Close,
}

struct Handle {
    tx: UnboundedSender<LinkCmd>,
    task: JoinHandle<()>,
}

/// All links of the current channel.
pub struct Mesh {
    env: Arc<RtcEnv>,
    links: HashMap<String, Handle>,
}

impl Mesh {
    pub fn new(env: Arc<RtcEnv>) -> Self {
        Self { env, links: HashMap::new() }
    }

    /// We just entered the channel: offer to someone who was already in it.
    pub fn connect_to(&mut self, id: &str) {
        self.remove(id);
        self.spawn(id, true);
    }

    pub fn handle_signal(&mut self, from: &str, data: SignalData) {
        if !self.links.contains_key(from) {
            // Whoever was here first creates its link when the newcomer's offer arrives.
            if data.sdp.as_ref().is_none_or(|s| s.kind != "offer") {
                return;
            }
            self.spawn(from, false);
        }
        if let Some(h) = self.links.get(from) {
            let _ = h.tx.send(LinkCmd::Signal(data));
        }
    }

    pub fn set_locals(&self, output_ms: f64, chain_ms: f64) {
        for h in self.links.values() {
            let _ = h.tx.send(LinkCmd::Locals { output_ms, chain_ms });
        }
    }

    pub fn remove(&mut self, id: &str) {
        if let Some(h) = self.links.remove(id) {
            let _ = h.tx.send(LinkCmd::Close);
            // The task ends itself after closing its connection; abort only as a backstop.
            let task = h.task;
            tokio::spawn(async move {
                tokio::time::sleep(Duration::from_secs(3)).await;
                task.abort();
            });
        }
    }

    pub fn close_all(&mut self) {
        let ids: Vec<String> = self.links.keys().cloned().collect();
        for id in ids {
            self.remove(&id);
        }
    }

    pub fn ids(&self) -> Vec<String> {
        self.links.keys().cloned().collect()
    }

    fn spawn(&mut self, id: &str, offerer: bool) {
        let (tx, rx) = unbounded_channel();
        let link = Link::new(id.to_owned(), offerer, self.env.clone(), tx.clone());
        let task = tokio::spawn(link.run(rx));
        self.links.insert(id.to_owned(), Handle { tx, task });
    }
}

impl Drop for Mesh {
    fn drop(&mut self) {
        for (_, h) in self.links.drain() {
            let _ = h.tx.send(LinkCmd::Close);
        }
    }
}

struct PcCtx {
    pc: PeerConnection,
    sender: Option<RtpSender>,
    has_remote: bool,
    recv_task: Option<JoinHandle<()>>,
}

struct Prev {
    at: Instant,
    packets: u64,
    bytes: u64,
    jb_delay: f64,
    jb_count: u64,
}

struct Link {
    id: String,
    offerer: bool,
    env: Arc<RtcEnv>,
    self_tx: UnboundedSender<LinkCmd>,
    ctx: Option<PcCtx>,
    generation: u32,
    state: ConnState,
    pending_ice: Vec<CandidateInit>,
    outbox: Vec<SignalData>,
    sdp_sent: bool,
    restarts: u32,
    offer_sent_at: Option<Instant>,
    disconnect_at: Option<Instant>,
    retry_at: Option<Instant>,
    prev: Option<Prev>,
    output_ms: f64,
    chain_ms: f64,
    closed: bool,
}

async fn wait(at: Option<Instant>) {
    match at {
        Some(t) => sleep_until(t.into()).await,
        None => pending().await,
    }
}

impl Link {
    fn new(id: String, offerer: bool, env: Arc<RtcEnv>, self_tx: UnboundedSender<LinkCmd>) -> Self {
        Self {
            id,
            offerer,
            env,
            self_tx,
            ctx: None,
            generation: 0,
            state: ConnState::New,
            pending_ice: Vec::new(),
            outbox: Vec::new(),
            sdp_sent: false,
            restarts: 0,
            offer_sent_at: None,
            disconnect_at: None,
            retry_at: None,
            prev: None,
            output_ms: 0.0,
            chain_ms: 0.0,
            closed: false,
        }
    }

    async fn run(mut self, mut rx: UnboundedReceiver<LinkCmd>) {
        if self.offerer {
            if self.create_pc(1) {
                self.negotiate(false).await;
            }
        }
        let mut stats_tick = tokio::time::interval(STATS_EVERY);
        stats_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        while !self.closed {
            tokio::select! {
                cmd = rx.recv() => match cmd {
                    Some(cmd) => self.on_cmd(cmd).await,
                    None => break,
                },
                _ = wait(self.disconnect_at) => {
                    self.disconnect_at = None;
                    self.recover().await;
                }
                _ = wait(self.retry_at) => {
                    self.retry_at = None;
                    self.recover().await;
                }
                _ = stats_tick.tick() => self.poll_stats().await,
            }
        }
        self.teardown();
    }

    async fn on_cmd(&mut self, cmd: LinkCmd) {
        match cmd {
            LinkCmd::Close => self.closed = true,
            LinkCmd::Locals { output_ms, chain_ms } => {
                self.output_ms = output_ms;
                self.chain_ms = chain_ms;
            }
            LinkCmd::Signal(data) => self.on_signal(data).await,
            LinkCmd::Candidate { generation, cand } => {
                if generation == self.generation {
                    self.send_signal(SignalData::candidate(cand, generation));
                }
            }
            LinkCmd::State { generation, state } => {
                if generation == self.generation {
                    self.on_state(state).await;
                }
            }
            LinkCmd::Track { generation, track } => {
                if generation == self.generation {
                    self.on_track(track);
                }
            }
        }
    }

    // ---- connection lifecycle ----------------------------------------------

    fn create_pc(&mut self, generation: u32) -> bool {
        self.generation = generation;
        self.pending_ice.clear();
        self.outbox.clear();
        self.sdp_sent = false;
        self.prev = None;
        self.state = ConnState::New;
        let mut config = RtcConfiguration::default();
        config.ice_servers = self.env.ice_servers();
        let pc = match self.env.factory.create_peer_connection(config) {
            Ok(pc) => pc,
            Err(err) => {
                log::warn!("peer connection for {} failed: {err}", self.id);
                return false;
            }
        };
        let sender = pc.add_track(MediaStreamTrack::Audio(self.env.track.clone()), &["callout"]).ok();

        let tx = self.self_tx.clone();
        pc.on_ice_candidate(Some(Box::new(move |c: IceCandidate| {
            let cand = CandidateInit {
                candidate: c.candidate(),
                sdp_mid: Some(c.sdp_mid()),
                sdp_mline_index: Some(c.sdp_mline_index()),
                username_fragment: None,
            };
            let _ = tx.send(LinkCmd::Candidate { generation, cand });
        })));
        let tx = self.self_tx.clone();
        pc.on_connection_state_change(Some(Box::new(move |s| {
            let _ = tx.send(LinkCmd::State { generation, state: s.into() });
        })));
        let tx = self.self_tx.clone();
        pc.on_track(Some(Box::new(move |ev| {
            if let MediaStreamTrack::Audio(track) = ev.track {
                let _ = tx.send(LinkCmd::Track { generation, track });
            }
        })));
        self.ctx = Some(PcCtx { pc, sender, has_remote: false, recv_task: None });
        self.emit(RtcEvent::State { id: self.id.clone(), state: ConnState::New });
        true
    }

    fn teardown(&mut self) {
        self.disconnect_at = None;
        self.retry_at = None;
        if let Some(ctx) = self.ctx.take() {
            if let Some(t) = ctx.recv_task {
                t.abort();
            }
            ctx.pc.on_ice_candidate(None);
            ctx.pc.on_connection_state_change(None);
            ctx.pc.on_track(None);
            ctx.pc.close();
        }
    }

    fn emit(&self, e: RtcEvent) {
        let _ = self.env.events.send(e);
    }

    async fn on_state(&mut self, state: ConnState) {
        self.state = state;
        self.emit(RtcEvent::State { id: self.id.clone(), state });
        self.disconnect_at = None;
        match state {
            ConnState::Connected => {
                self.retry_at = None;
                self.restarts = 0;
            }
            ConnState::Disconnected => self.disconnect_at = Some(Instant::now() + DISCONNECT_GRACE),
            ConnState::Failed => self.recover().await,
            _ => {}
        }
    }

    /// The offerer restarts ICE (or rebuilds); the answerer asks the offerer to.
    async fn recover(&mut self) {
        if self.closed || self.ctx.is_none() || matches!(self.state, ConnState::Connected | ConnState::Closed) {
            return;
        }
        // Keep trying even if no further state change comes.
        self.retry_at = Some(Instant::now() + RECOVERY_RETRY);
        if !self.offerer {
            self.send_raw(SignalData::restart(self.generation));
            return;
        }
        if self.restarts >= MAX_RESTARTS {
            self.rebuild().await;
            return;
        }
        self.restarts += 1;
        self.negotiate(true).await;
    }

    /// The answerer saw the link die; we may still look connected, so a request restarts ICE regardless.
    async fn on_restart_request(&mut self) {
        let Some(ctx) = &self.ctx else { return };
        if ctx.pc.signaling_state() == SignalingState::HaveLocalOffer && self.offer_sent_at.is_some_and(|t| t.elapsed() < OFFER_PATIENCE) {
            return;
        }
        if self.state == ConnState::Connected {
            // Not a failure on our side, so it does not count toward the rebuild limit.
            self.negotiate(true).await;
        } else {
            self.recover().await;
        }
    }

    async fn rebuild(&mut self) {
        let generation = self.generation + 1;
        self.teardown();
        self.restarts = 0;
        if self.create_pc(generation) {
            self.negotiate(false).await;
        }
    }

    // ---- negotiation -----------------------------------------------------------

    async fn negotiate(&mut self, ice_restart: bool) {
        let Some(ctx) = &self.ctx else { return };
        let pc = ctx.pc.clone();
        let generation = self.generation;
        if pc.signaling_state() == SignalingState::HaveLocalOffer {
            if let Ok(rollback) = SessionDescription::parse("", SdpType::Rollback) {
                let _ = pc.set_local_description(rollback).await;
            }
        }
        if ice_restart {
            pc.restart_ice();
        }
        self.sdp_sent = false;
        let options = OfferOptions { ice_restart, offer_to_receive_audio: None, offer_to_receive_video: None };
        let offer = match pc.create_offer(options).await {
            Ok(o) => o,
            Err(err) => return log::warn!("offer for {} failed: {err}", self.id),
        };
        if self.generation != generation || self.ctx.is_none() {
            return;
        }
        let sdp = munge_opus_sdp(&offer.to_string());
        let Ok(desc) = SessionDescription::parse(&sdp, SdpType::Offer) else { return };
        if let Err(err) = pc.set_local_description(desc).await {
            return log::warn!("set local offer for {} failed: {err}", self.id);
        }
        self.send_sdp("offer", sdp);
        self.tune_sender();
    }

    async fn on_signal(&mut self, data: SignalData) {
        if let Some(sdp) = data.sdp {
            match (sdp.kind.as_str(), self.offerer) {
                ("offer", false) => self.on_offer(sdp.sdp, data.generation).await,
                ("answer", true) => self.on_answer(sdp.sdp, data.generation).await,
                _ => {}
            }
        } else if let Some(cand) = data.candidate {
            self.on_candidate(cand, data.generation).await;
        } else if data.restart == Some(true) && self.offerer && data.generation == self.generation && self.ctx.is_some() {
            self.on_restart_request().await;
        }
    }

    async fn on_offer(&mut self, sdp: String, generation: u32) {
        if generation < self.generation {
            return;
        }
        if generation > self.generation || self.ctx.is_none() {
            self.teardown();
            if !self.create_pc(generation) {
                return;
            }
        }
        let Some(ctx) = &self.ctx else { return };
        let pc = ctx.pc.clone();
        self.sdp_sent = false;
        let Ok(desc) = SessionDescription::parse(&sdp, SdpType::Offer) else { return };
        if let Err(err) = pc.set_remote_description(desc).await {
            return log::warn!("remote offer from {} rejected: {err}", self.id);
        }
        if let Some(ctx) = self.ctx.as_mut() {
            ctx.has_remote = true;
        }
        self.flush_ice(&pc).await;
        let answer = match pc.create_answer(AnswerOptions::default()).await {
            Ok(a) => a,
            Err(err) => return log::warn!("answer for {} failed: {err}", self.id),
        };
        if self.generation != generation || self.ctx.is_none() {
            return;
        }
        let sdp = munge_opus_sdp(&answer.to_string());
        let Ok(desc) = SessionDescription::parse(&sdp, SdpType::Answer) else { return };
        if let Err(err) = pc.set_local_description(desc).await {
            return log::warn!("set local answer for {} failed: {err}", self.id);
        }
        self.send_sdp("answer", sdp);
        self.tune_sender();
    }

    async fn on_answer(&mut self, sdp: String, generation: u32) {
        let Some(ctx) = &self.ctx else { return };
        if generation != self.generation || ctx.pc.signaling_state() != SignalingState::HaveLocalOffer {
            return;
        }
        let pc = ctx.pc.clone();
        let Ok(desc) = SessionDescription::parse(&sdp, SdpType::Answer) else { return };
        if let Err(err) = pc.set_remote_description(desc).await {
            return log::warn!("answer from {} rejected: {err}", self.id);
        }
        if let Some(ctx) = self.ctx.as_mut() {
            ctx.has_remote = true;
        }
        self.flush_ice(&pc).await;
    }

    async fn on_candidate(&mut self, cand: CandidateInit, generation: u32) {
        let Some(ctx) = &self.ctx else { return };
        if generation != self.generation {
            return;
        }
        if !ctx.has_remote {
            self.pending_ice.push(cand);
            return;
        }
        let pc = ctx.pc.clone();
        add_candidate(&pc, &cand).await;
    }

    async fn flush_ice(&mut self, pc: &PeerConnection) {
        for cand in std::mem::take(&mut self.pending_ice) {
            add_candidate(pc, &cand).await;
        }
    }

    /// Candidates are held back until the SDP they belong to has gone out.
    fn send_sdp(&mut self, kind: &str, sdp: String) {
        if kind == "offer" {
            self.offer_sent_at = Some(Instant::now());
        }
        self.send_raw(SignalData::sdp(kind, sdp, self.generation));
        self.sdp_sent = true;
        for data in std::mem::take(&mut self.outbox) {
            self.send_raw(data);
        }
    }

    fn send_signal(&mut self, data: SignalData) {
        if self.sdp_sent {
            self.send_raw(data);
        } else {
            self.outbox.push(data);
        }
    }

    fn send_raw(&self, data: SignalData) {
        self.emit(RtcEvent::Signal { to: self.id.clone(), data });
    }

    /// Same sender tuning as the web: high priority, 48 kbit/s ceiling. Retried after every local description,
    /// because the encoding only exists once negotiation has produced one.
    fn tune_sender(&self) {
        let Some(sender) = self.ctx.as_ref().and_then(|c| c.sender.as_ref()) else { return };
        let mut params = sender.parameters();
        let Some(enc) = params.encodings.first_mut() else { return };
        enc.priority = Priority::High;
        enc.max_bitrate = Some(48_000);
        let _ = sender.set_parameters(params);
    }

    // ---- audio in -----------------------------------------------------------

    fn on_track(&mut self, track: RtcAudioTrack) {
        let Some(ctx) = self.ctx.as_mut() else { return };
        if let Some(old) = ctx.recv_task.take() {
            old.abort();
        }
        let key = self.env.next_key.fetch_add(1, Ordering::Relaxed);
        // 200 ms of room; the mixer keeps the fill far below that.
        let (mut prod, cons) = RingBuffer::<f32>::new(9_600);
        let level = Arc::new(AtomicU32::new(0));
        let level_task = level.clone();
        let mut stream = NativeAudioStream::with_options(track, 48_000, 1, NativeAudioStreamOptions { queue_size_frames: Some(4) });
        ctx.recv_task = Some(tokio::spawn(async move {
            let mut smooth = 0.0f32;
            while let Some(frame) = stream.next().await {
                let mut sum = 0.0f32;
                for &s in frame.data.iter() {
                    let x = s as f32 / 32768.0;
                    sum += x * x;
                    let _ = prod.push(x);
                }
                let rms = (sum / frame.data.len().max(1) as f32).sqrt();
                smooth = rms.max(smooth * 0.8);
                level_task.store(smooth.to_bits(), Ordering::Relaxed);
            }
        }));
        self.emit(RtcEvent::Audio { id: self.id.clone(), key, cons, level });
    }

    // ---- stats ----------------------------------------------------------------

    async fn poll_stats(&mut self) {
        let Some(ctx) = &self.ctx else { return };
        if self.state != ConnState::Connected {
            return;
        }
        let pc = ctx.pc.clone();
        let generation = self.generation;
        let Ok(all) = pc.get_stats().await else { return };
        if self.generation != generation {
            return;
        }
        let now = Instant::now();
        let mut transport_pair: Option<&str> = None;
        for s in &all {
            if let RtcStats::Transport(t) = s {
                if !t.transport.selected_candidate_pair_id.is_empty() {
                    transport_pair = Some(&t.transport.selected_candidate_pair_id);
                }
            }
        }
        let mut pair = None;
        for s in &all {
            if let RtcStats::CandidatePair(p) = s {
                let chosen = match transport_pair {
                    Some(id) => p.rtc.id == id,
                    None => p.candidate_pair.nominated,
                };
                if chosen {
                    pair = Some(p);
                }
            }
        }
        let mut stats = LinkStats::default();
        if let Some(p) = pair {
            let rtt = p.candidate_pair.current_round_trip_time * 1000.0;
            stats.rtt_ms = Some(rtt);
            let mut local = Cand { kind: None, address: None };
            let mut remote = Cand { kind: None, address: None };
            let (mut lk, mut rk) = (None, None);
            for s in &all {
                match s {
                    RtcStats::LocalCandidate(c) if c.rtc.id == p.candidate_pair.local_candidate_id => {
                        local.address = Some(&c.local_candidate.address);
                        lk = c.local_candidate.candidate_type;
                    }
                    RtcStats::RemoteCandidate(c) if c.rtc.id == p.candidate_pair.remote_candidate_id => {
                        remote.address = Some(&c.remote_candidate.address);
                        rk = c.remote_candidate.candidate_type;
                    }
                    _ => {}
                }
            }
            let name = |k: Option<libwebrtc::stats::IceCandidateType>| {
                k.map(|k| match k {
                    libwebrtc::stats::IceCandidateType::Host => "host",
                    libwebrtc::stats::IceCandidateType::Srflx => "srflx",
                    libwebrtc::stats::IceCandidateType::Prflx => "prflx",
                    libwebrtc::stats::IceCandidateType::Relay => "relay",
                })
            };
            local.kind = name(lk);
            remote.kind = name(rk);
            stats.route = Some(classify_route(&local, &remote, Some(rtt)));
        }
        for s in &all {
            let RtcStats::InboundRtp(i) = s else { continue };
            if i.stream.kind != "audio" {
                continue;
            }
            let (packets, bytes) = (i.received.packets_received, i.inbound.bytes_received);
            let (jb_delay, jb_count) = (i.inbound.jitter_buffer_delay, i.inbound.jitter_buffer_emitted_count);
            stats.packets_received = packets;
            stats.packets_lost = i.received.packets_lost;
            if let Some(prev) = &self.prev {
                let dt = now.duration_since(prev.at).as_secs_f64();
                if dt > 0.2 && packets > prev.packets {
                    stats.frame_ms = Some(snap_frame(dt * 1000.0 / (packets - prev.packets) as f64));
                }
                if dt > 0.2 && bytes >= prev.bytes {
                    stats.bitrate_kbps = Some(((bytes - prev.bytes) as f64 * 8.0 / dt / 100.0).round() / 10.0);
                }
                if jb_count > prev.jb_count {
                    stats.jitter_buffer_ms = Some((jb_delay - prev.jb_delay) / (jb_count - prev.jb_count) as f64 * 1000.0);
                }
            }
            if stats.jitter_buffer_ms.is_none() && jb_count > 0 {
                stats.jitter_buffer_ms = Some(jb_delay / jb_count as f64 * 1000.0);
            }
            self.prev = Some(Prev { at: now, packets, bytes, jb_delay, jb_count });
        }
        self.emit(RtcEvent::Stats { id: self.id.clone(), stats });
        let _ = (estimate_delay, self.output_ms, self.chain_ms);
    }
}

async fn add_candidate(pc: &PeerConnection, cand: &CandidateInit) {
    if cand.candidate.is_empty() {
        return;
    }
    let mid = cand.sdp_mid.clone().unwrap_or_default();
    let Ok(parsed) = IceCandidate::parse(&mid, cand.sdp_mline_index.unwrap_or(0), &cand.candidate) else { return };
    let _ = pc.add_ice_candidate(parsed).await;
}
