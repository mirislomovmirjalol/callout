//! Sound card access (cpal). All cpal objects live on one dedicated thread: streams are not always `Send`, and
//! opening a device can take a while, so none of it may happen on the engine's async tasks.

use super::{capture::Feeder, dsp::RATE, mixer::Mixer, resample::PushResampler};
use crate::Device;
use cpal::{
    BufferSize, Error as CpalError, ErrorKind, FromSample, Sample, SampleFormat, SizedSample, Stream, StreamConfig, SupportedStreamConfigRange,
    traits::{DeviceTrait, HostTrait, StreamTrait},
};
use std::{
    str::FromStr,
    sync::{Arc, Mutex, mpsc},
    thread,
};
use tokio::sync::{mpsc as tmpsc, oneshot};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DeviceError {
    PermissionDenied,
    NotFound,
    Other(String),
}

impl From<CpalError> for DeviceError {
    fn from(e: CpalError) -> Self {
        match e.kind() {
            ErrorKind::PermissionDenied => DeviceError::PermissionDenied,
            ErrorKind::DeviceNotAvailable => DeviceError::NotFound,
            _ => DeviceError::Other(e.to_string()),
        }
    }
}

#[derive(Debug, Clone)]
pub struct StreamInfo {
    pub name: String,
    pub rate: u32,
    /// Frames per callback when the device accepted a fixed size.
    pub buffer: Option<u32>,
}

#[derive(Debug)]
pub enum DevEvent {
    InputLost,
    InputDenied,
    OutputLost,
}

pub enum DevCmd {
    List(oneshot::Sender<(Vec<Device>, Vec<Device>)>),
    OpenInput { id: Option<String>, feeder: Feeder, reply: oneshot::Sender<Result<StreamInfo, DeviceError>> },
    CloseInput,
    OpenOutput { id: Option<String>, mixer: Arc<Mutex<Mixer>>, reply: oneshot::Sender<Result<StreamInfo, DeviceError>> },
    CloseOutput,
}

#[derive(Clone)]
pub struct Devices {
    tx: mpsc::Sender<DevCmd>,
}

impl Devices {
    pub fn start(events: tmpsc::UnboundedSender<DevEvent>) -> Self {
        let (tx, rx) = mpsc::channel();
        let _ = thread::Builder::new().name("callout-devices".into()).spawn(move || device_thread(rx, events));
        Self { tx }
    }

    pub fn send(&self, cmd: DevCmd) {
        let _ = self.tx.send(cmd);
    }

    pub async fn list(&self) -> (Vec<Device>, Vec<Device>) {
        let (tx, rx) = oneshot::channel();
        self.send(DevCmd::List(tx));
        rx.await.unwrap_or_default()
    }

    pub async fn open_input(&self, id: Option<String>, feeder: Feeder) -> Result<StreamInfo, DeviceError> {
        let (tx, rx) = oneshot::channel();
        self.send(DevCmd::OpenInput { id, feeder, reply: tx });
        rx.await.unwrap_or_else(|_| Err(DeviceError::Other("audio thread is gone".into())))
    }

    pub async fn open_output(&self, id: Option<String>, mixer: Arc<Mutex<Mixer>>) -> Result<StreamInfo, DeviceError> {
        let (tx, rx) = oneshot::channel();
        self.send(DevCmd::OpenOutput { id, mixer, reply: tx });
        rx.await.unwrap_or_else(|_| Err(DeviceError::Other("audio thread is gone".into())))
    }
}

#[allow(unused_assignments)] // the streams are held only to keep them running
fn device_thread(rx: mpsc::Receiver<DevCmd>, events: tmpsc::UnboundedSender<DevEvent>) {
    let host = cpal::default_host();
    let mut _input: Option<Stream> = None;
    let mut _output: Option<Stream> = None;
    while let Ok(cmd) = rx.recv() {
        match cmd {
            DevCmd::List(reply) => {
                let _ = reply.send(list_devices(&host));
            }
            DevCmd::OpenInput { id, feeder, reply } => {
                _input = None;
                match open_input(&host, id.as_deref(), feeder, events.clone()) {
                    Ok((stream, info)) => {
                        _input = Some(stream);
                        let _ = reply.send(Ok(info));
                    }
                    Err(e) => {
                        let _ = reply.send(Err(e));
                    }
                }
            }
            DevCmd::CloseInput => _input = None,
            DevCmd::OpenOutput { id, mixer, reply } => {
                _output = None;
                match open_output(&host, id.as_deref(), mixer, events.clone()) {
                    Ok((stream, info)) => {
                        _output = Some(stream);
                        let _ = reply.send(Ok(info));
                    }
                    Err(e) => {
                        let _ = reply.send(Err(e));
                    }
                }
            }
            DevCmd::CloseOutput => _output = None,
        }
    }
}

fn describe(device: &cpal::Device) -> Option<Device> {
    let id = device.id().ok()?.to_string();
    let name = device.description().map(|d| d.name().to_owned()).unwrap_or_else(|_| id.clone());
    Some(Device { id, name })
}

fn list_devices(host: &cpal::Host) -> (Vec<Device>, Vec<Device>) {
    let inputs = host.input_devices().map(|it| it.filter_map(|d| describe(&d)).collect()).unwrap_or_default();
    let outputs = host.output_devices().map(|it| it.filter_map(|d| describe(&d)).collect()).unwrap_or_default();
    (inputs, outputs)
}

fn find_device(host: &cpal::Host, id: Option<&str>, input: bool) -> Option<cpal::Device> {
    if let Some(id) = id {
        if let Some(d) = cpal::DeviceId::from_str(id).ok().and_then(|id| host.device_by_id(&id)) {
            return Some(d);
        }
        // The saved device is gone: fall through to the default one.
    }
    if input { host.default_input_device() } else { host.default_output_device() }
}

fn format_rank(f: SampleFormat) -> u8 {
    match f {
        SampleFormat::F32 => 0,
        SampleFormat::I16 => 1,
        SampleFormat::I32 => 2,
        _ => 9,
    }
}

/// 48 kHz if the device does it, else the default rate. Mono preferred for input, stereo for output.
fn pick_config(
    ranges: Vec<SupportedStreamConfigRange>,
    default: Option<cpal::SupportedStreamConfig>,
    prefer_channels: u16,
) -> Option<cpal::SupportedStreamConfig> {
    let mut best: Option<(u8, u16, cpal::SupportedStreamConfig)> = None;
    for r in ranges {
        if format_rank(r.sample_format()) == 9 {
            continue;
        }
        let Some(cfg) = r.try_with_sample_rate(48_000) else { continue };
        let ch_cost = (cfg.channels() as i32 - prefer_channels as i32).unsigned_abs() as u16;
        let key = (format_rank(cfg.sample_format()), ch_cost);
        if best.as_ref().is_none_or(|(rank, cost, _)| key < (*rank, *cost)) {
            best = Some((key.0, key.1, cfg));
        }
    }
    best.map(|(_, _, c)| c).or(default)
}

/// Candidate fixed buffer sizes at `rate`, smallest first, ending with the platform default.
fn buffer_sizes(range: &cpal::SupportedBufferSize, rate: u32) -> Vec<BufferSize> {
    let mut out = Vec::new();
    if let cpal::SupportedBufferSize::Range { min, max } = range {
        // 2.7 ms at 48 kHz, then 5.3 ms.
        for want in [128u32 * rate / 48_000, 256 * rate / 48_000] {
            let n = want.clamp(*min, *max);
            if !out.contains(&BufferSize::Fixed(n)) {
                out.push(BufferSize::Fixed(n));
            }
        }
    }
    out.push(BufferSize::Default);
    out
}

fn open_input(
    host: &cpal::Host,
    id: Option<&str>,
    feeder: Feeder,
    events: tmpsc::UnboundedSender<DevEvent>,
) -> Result<(Stream, StreamInfo), DeviceError> {
    let device = find_device(host, id, true).ok_or(DeviceError::NotFound)?;
    let name = describe(&device).map(|d| d.name).unwrap_or_default();
    let ranges: Vec<_> = device.supported_input_configs()?.collect();
    let cfg = pick_config(ranges, device.default_input_config().ok(), 1).ok_or(DeviceError::NotFound)?;
    let format = cfg.sample_format();
    let (channels, rate) = (cfg.channels(), cfg.sample_rate());
    let sizes = buffer_sizes(cfg.buffer_size(), rate);
    // The callback shares the feeder so a failed attempt (a buffer size the device refuses) can try the next one.
    let shared: SharedFeeder = Arc::new(Mutex::new(feeder));
    let mut last_err = DeviceError::NotFound;
    for size in sizes {
        let config = StreamConfig { channels, sample_rate: rate, buffer_size: size };
        match build_input(&device, config, format, shared.clone(), events.clone()) {
            Ok(stream) => {
                stream.play()?;
                let buffer = if let BufferSize::Fixed(n) = size { Some(n) } else { None };
                return Ok((stream, StreamInfo { name, rate, buffer }));
            }
            Err(e) => last_err = e.into(),
        }
    }
    Err(last_err)
}

type SharedFeeder = Arc<Mutex<Feeder>>;

fn build_input(
    device: &cpal::Device,
    config: StreamConfig,
    format: SampleFormat,
    feeder: SharedFeeder,
    events: tmpsc::UnboundedSender<DevEvent>,
) -> Result<Stream, CpalError> {
    match format {
        SampleFormat::F32 => build_input_typed::<f32>(device, config, feeder, events),
        SampleFormat::I16 => build_input_typed::<i16>(device, config, feeder, events),
        SampleFormat::I32 => build_input_typed::<i32>(device, config, feeder, events),
        _ => Err(CpalError::from(ErrorKind::UnsupportedConfig)),
    }
}

fn build_input_typed<T>(
    device: &cpal::Device,
    config: StreamConfig,
    feeder: SharedFeeder,
    events: tmpsc::UnboundedSender<DevEvent>,
) -> Result<Stream, CpalError>
where
    T: SizedSample + Send + 'static,
    f32: FromSample<T>,
{
    let channels = config.channels as usize;
    let mut resampler = PushResampler::new(config.sample_rate, RATE as u32);
    device.build_input_stream::<T, _, _>(
        config,
        move |data: &[T], _| {
            // Nobody else locks it while the stream runs; try_lock never waits.
            let Ok(mut feeder) = feeder.try_lock() else { return };
            let inv = 1.0 / channels as f32;
            for frame in data.chunks_exact(channels) {
                let mut sum = 0.0;
                for &s in frame {
                    sum += f32::from_sample(s);
                }
                let mono = sum * inv;
                if resampler.is_identity() {
                    feeder.push(mono);
                } else {
                    resampler.push(mono, |y| feeder.push(y));
                }
            }
            feeder.wake();
        },
        move |err| {
            match err.kind() {
                ErrorKind::PermissionDenied => {
                    let _ = events.send(DevEvent::InputDenied);
                }
                ErrorKind::DeviceNotAvailable | ErrorKind::StreamInvalidated => {
                    let _ = events.send(DevEvent::InputLost);
                }
                _ => {}
            }
        },
        None,
    )
}

fn open_output(
    host: &cpal::Host,
    id: Option<&str>,
    mixer: Arc<Mutex<Mixer>>,
    events: tmpsc::UnboundedSender<DevEvent>,
) -> Result<(Stream, StreamInfo), DeviceError> {
    let device = find_device(host, id, false).ok_or(DeviceError::NotFound)?;
    let name = describe(&device).map(|d| d.name).unwrap_or_default();
    let ranges: Vec<_> = device.supported_output_configs()?.collect();
    let cfg = pick_config(ranges, device.default_output_config().ok(), 2).ok_or(DeviceError::NotFound)?;
    let format = cfg.sample_format();
    let (channels, rate) = (cfg.channels(), cfg.sample_rate());
    if let Ok(mut m) = mixer.lock() {
        m.set_rate(rate);
    }
    let mut last_err = DeviceError::NotFound;
    for size in buffer_sizes(cfg.buffer_size(), rate) {
        let config = StreamConfig { channels, sample_rate: rate, buffer_size: size };
        let built = match format {
            SampleFormat::F32 => build_output_typed::<f32>(&device, config, mixer.clone(), events.clone()),
            SampleFormat::I16 => build_output_typed::<i16>(&device, config, mixer.clone(), events.clone()),
            SampleFormat::I32 => build_output_typed::<i32>(&device, config, mixer.clone(), events.clone()),
            _ => Err(CpalError::from(ErrorKind::UnsupportedConfig)),
        };
        match built {
            Ok(stream) => {
                stream.play()?;
                let buffer = if let BufferSize::Fixed(n) = size { Some(n) } else { None };
                return Ok((stream, StreamInfo { name, rate, buffer }));
            }
            Err(e) => last_err = e.into(),
        }
    }
    Err(last_err)
}

fn build_output_typed<T>(
    device: &cpal::Device,
    config: StreamConfig,
    mixer: Arc<Mutex<Mixer>>,
    events: tmpsc::UnboundedSender<DevEvent>,
) -> Result<Stream, CpalError>
where
    T: SizedSample + FromSample<f32> + Send + 'static,
{
    let channels = config.channels as usize;
    // Preallocated: the callback must not allocate. Blocks larger than this are rendered in pieces.
    let mut scratch = vec![0.0f32; 8192];
    device.build_output_stream::<T, _, _>(
        config,
        move |data: &mut [T], _| {
            let mut rest = data;
            while !rest.is_empty() {
                let frames = (rest.len() / channels).min(scratch.len());
                if frames == 0 {
                    break;
                }
                let (now, later) = rest.split_at_mut(frames * channels);
                match mixer.try_lock() {
                    Ok(mut m) => m.render(&mut scratch[..frames]),
                    Err(_) => scratch[..frames].fill(0.0),
                }
                for (frame, &y) in now.chunks_exact_mut(channels).zip(&scratch[..frames]) {
                    let s = T::from_sample(y);
                    frame.fill(s);
                }
                rest = later;
            }
        },
        move |err| {
            if matches!(err.kind(), ErrorKind::DeviceNotAvailable | ErrorKind::StreamInvalidated) {
                let _ = events.send(DevEvent::OutputLost);
            }
        },
        None,
    )
}
