//! Headless test client for the voice engine: joins a space without any audio device, plays a WAV at the
//! "microphone" and logs what comes out of the "speakers".
//!
//! ```text
//! callout-probe --server URL --space NAME --name N [--wav speech.wav | --say "text"] [--seconds N]
//!               [--meter out.json] [--settle S] [--mode voice|open|ptt] [--password P]
//! ```
//!
//! Commands on stdin, one per line: `state`, `reset`, `dump`, `chat TEXT`, `move CHANNEL`, `create NAME`,
//! `sound ID`, `mute`, `deafen`, `quit`. Chat messages and state answers are printed as JSON lines; the last line
//! is the final state with the peer list.

use callout_core::{
    Command, Engine, EngineConfig, HeadlessAudio, Meter, Settings, TransmitMode,
    audio::{resample::resample_clip, wav::parse_wav},
    session::peers_json,
};
use std::{
    io::BufRead,
    path::PathBuf,
    process::exit,
    sync::{Arc, mpsc},
    time::{Duration, Instant},
};

struct Args {
    server: String,
    space: String,
    name: String,
    wav: Option<PathBuf>,
    say: Option<String>,
    seconds: f64,
    meter: Option<PathBuf>,
    settle: f64,
    mode: TransmitMode,
    password: String,
}

fn parse_args() -> Result<Args, String> {
    let mut a = Args {
        server: String::new(),
        space: String::new(),
        name: "Probe".into(),
        wav: None,
        say: None,
        seconds: 10.0,
        meter: None,
        settle: 0.0,
        mode: TransmitMode::Voice,
        password: String::new(),
    };
    let mut it = std::env::args().skip(1);
    while let Some(flag) = it.next() {
        let mut value = || it.next().ok_or(format!("{flag} needs a value"));
        match flag.as_str() {
            "--server" => a.server = value()?,
            "--space" => a.space = value()?,
            "--name" => a.name = value()?,
            "--wav" => a.wav = Some(value()?.into()),
            "--say" => a.say = Some(value()?),
            "--seconds" => a.seconds = value()?.parse().map_err(|_| "--seconds is not a number")?,
            "--meter" => a.meter = Some(value()?.into()),
            "--settle" => a.settle = value()?.parse().map_err(|_| "--settle is not a number")?,
            "--password" => a.password = value()?,
            "--mode" => {
                a.mode = match value()?.as_str() {
                    "voice" => TransmitMode::Voice,
                    "open" => TransmitMode::Open,
                    "ptt" => TransmitMode::Ptt,
                    other => return Err(format!("unknown mode {other}")),
                }
            }
            other => return Err(format!("unknown flag {other}")),
        }
    }
    if a.server.is_empty() || a.space.is_empty() {
        return Err("usage: callout-probe --server URL --space NAME --name N [--wav f.wav | --say TEXT] [--seconds N] [--meter out.json]".into());
    }
    Ok(a)
}

/// 48 kHz mono samples of the speech to play, from a file or from macOS `say`.
fn load_speech(a: &Args) -> Result<Option<Vec<f32>>, String> {
    let path = match (&a.wav, &a.say) {
        (Some(p), _) => p.clone(),
        (None, Some(text)) => {
            let path = std::env::temp_dir().join(format!("callout-probe-{}.wav", std::process::id()));
            let status = std::process::Command::new("say")
                .args(["-r", "190", "-o"])
                .arg(&path)
                .arg("--data-format=LEI16@48000")
                .arg(text)
                .status()
                .map_err(|e| format!("could not run say: {e}"))?;
            if !status.success() {
                return Err("say failed".into());
            }
            path
        }
        (None, None) => return Ok(None),
    };
    let bytes = std::fs::read(&path).map_err(|e| format!("{}: {e}", path.display()))?;
    if a.wav.is_none() {
        let _ = std::fs::remove_file(&path);
    }
    let wav = parse_wav(&bytes).ok_or("not a WAV file this tool can read")?;
    Ok(Some(resample_clip(&wav.samples, wav.rate, 48_000)))
}

fn main() {
    let args = match parse_args() {
        Ok(a) => a,
        Err(e) => {
            eprintln!("{e}");
            exit(2);
        }
    };
    let speech = match load_speech(&args) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("{e}");
            exit(2);
        }
    };
    let meter = args.meter.as_ref().map(|_| Arc::new(Meter::default()));
    // The probe never touches the user's real settings.
    let dir = std::env::temp_dir().join(format!("callout-probe-{}", std::process::id()));
    let engine = match Engine::start(EngineConfig {
        settings_path: Some(dir.join("settings.json")),
        default_server: Some(args.server.clone()),
        headless: Some(HeadlessAudio { input: speech.map(Arc::new), meter: meter.clone() }),
    }) {
        Ok(e) => e,
        Err(e) => {
            eprintln!("engine: {e}");
            exit(1);
        }
    };
    let settings = Settings {
        server: args.server.clone(),
        nickname: args.name.clone(),
        transmit: args.mode,
        cues: false,
        ..Settings::default()
    };
    engine.send(Command::Settings(Box::new(settings)));
    engine.send(Command::Join { target: args.space.clone(), password: args.password.clone() });

    let (line_tx, line_rx) = mpsc::channel::<String>();
    std::thread::spawn(move || {
        for line in std::io::stdin().lock().lines().map_while(Result::ok) {
            if line_tx.send(line).is_err() {
                return;
            }
        }
    });

    let started = Instant::now();
    let mut settled = args.settle <= 0.0;
    let mut seen_chat = 0usize;
    let dump = |meter: &Option<Arc<Meter>>| {
        if let (Some(path), Some(m)) = (&args.meter, meter) {
            if let Err(e) = std::fs::write(path, m.to_json().to_string()) {
                eprintln!("meter: {e}");
            }
        }
    };
    loop {
        if args.seconds >= 0.0 && started.elapsed().as_secs_f64() >= args.seconds {
            break;
        }
        if !settled && started.elapsed().as_secs_f64() >= args.settle {
            settled = true;
            if let Some(m) = &meter {
                m.reset();
            }
        }
        let state = engine.state();
        for c in state.chat.iter().skip(seen_chat) {
            println!("{}", serde_json::json!({"ev": "chat", "from": c.name, "text": c.text}));
        }
        seen_chat = state.chat.len();
        match line_rx.recv_timeout(Duration::from_millis(50)) {
            Ok(line) => {
                let (cmd, rest) = line.trim().split_once(' ').unwrap_or((line.trim(), ""));
                match cmd {
                    "state" => println!("{}", peers_json(&engine.state())),
                    "reset" => {
                        if let Some(m) = &meter {
                            m.reset();
                        }
                    }
                    "dump" => dump(&meter),
                    "chat" => engine.send(Command::Chat(rest.into())),
                    "move" => engine.send(Command::Move(rest.into())),
                    "create" => engine.send(Command::CreateChannel(rest.into())),
                    "sound" => engine.send(Command::Sound(rest.into())),
                    "mute" => engine.send(Command::ToggleMute),
                    "deafen" => engine.send(Command::ToggleDeafen),
                    "quit" => break,
                    _ => {}
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                // stdin closed: keep running until the time is up.
                if args.seconds < 0.0 {
                    break;
                }
                std::thread::sleep(Duration::from_millis(50));
            }
        }
    }
    dump(&meter);
    let mut last = peers_json(&engine.state());
    if let Some(o) = last.as_object_mut() {
        o.insert("final".into(), true.into());
    }
    println!("{last}");
    engine.send(Command::Leave);
    std::thread::sleep(Duration::from_millis(300));
    let _ = std::fs::remove_dir_all(&dir);
    exit(0);
}
