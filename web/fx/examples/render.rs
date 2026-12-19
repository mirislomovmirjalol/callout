//! Audition renders: runs a 16-bit mono WAV through every voice and writes `<outdir>/<nn>-<name>.wav`.
//! Usage: cargo run --release --example render -- in.wav outdir
use callout_fx::voices::{Fx, VOICES};
use std::{env, fs};

const NAMES: [&str; VOICES] = [
    "normal", "deep", "giant", "high", "radio", "robot", "demon", "chipmunk", "alien", "stadium", "megaphone", "underwater", "ghost",
];

/// Reads a 16-bit PCM mono WAV: (sample rate, samples).
fn read_wav(b: &[u8]) -> (u32, Vec<f32>) {
    assert!(b.len() > 12 && &b[0..4] == b"RIFF" && &b[8..12] == b"WAVE", "not a WAV file");
    let (mut rate, mut pos) = (48_000u32, 12usize);
    while pos + 8 <= b.len() {
        let len = u32::from_le_bytes([b[pos + 4], b[pos + 5], b[pos + 6], b[pos + 7]]) as usize;
        let body = pos + 8;
        match &b[pos..pos + 4] {
            b"fmt " => {
                let ch = u16::from_le_bytes([b[body + 2], b[body + 3]]);
                rate = u32::from_le_bytes([b[body + 4], b[body + 5], b[body + 6], b[body + 7]]);
                let bits = u16::from_le_bytes([b[body + 14], b[body + 15]]);
                assert!(ch == 1 && bits == 16, "need 16-bit mono PCM");
            }
            b"data" => {
                let end = (body + len).min(b.len());
                let s = b[body..end].chunks_exact(2).map(|c| i16::from_le_bytes([c[0], c[1]]) as f32 / 32768.0).collect();
                return (rate, s);
            }
            _ => {}
        }
        pos = body + len + (len & 1);
    }
    panic!("no data chunk");
}

fn write_wav(rate: u32, x: &[f32]) -> Vec<u8> {
    let n = (x.len() * 2) as u32;
    let mut o = Vec::with_capacity(44 + x.len() * 2);
    o.extend_from_slice(b"RIFF");
    o.extend_from_slice(&(36 + n).to_le_bytes());
    o.extend_from_slice(b"WAVEfmt ");
    o.extend_from_slice(&16u32.to_le_bytes());
    o.extend_from_slice(&1u16.to_le_bytes());
    o.extend_from_slice(&1u16.to_le_bytes());
    o.extend_from_slice(&rate.to_le_bytes());
    o.extend_from_slice(&(rate * 2).to_le_bytes());
    o.extend_from_slice(&2u16.to_le_bytes());
    o.extend_from_slice(&16u16.to_le_bytes());
    o.extend_from_slice(b"data");
    o.extend_from_slice(&n.to_le_bytes());
    for v in x {
        o.extend_from_slice(&((v.clamp(-1.0, 1.0) * 32767.0).round() as i16).to_le_bytes());
    }
    o
}

fn peak(x: &[f32]) -> f32 {
    x.iter().fold(0.0, |a, v| a.max(v.abs()))
}

fn rms(x: &[f32]) -> f32 {
    (x.iter().map(|v| v * v).sum::<f32>() / x.len().max(1) as f32).sqrt()
}

fn main() {
    let args: Vec<String> = env::args().collect();
    if args.len() < 3 {
        eprintln!("usage: render in.wav outdir");
        std::process::exit(2);
    }
    let (rate, input) = read_wav(&fs::read(&args[1]).expect("cannot read input"));
    fs::create_dir_all(&args[2]).expect("cannot create outdir");
    // Two seconds of silence after the talking so reverb tails and delays are heard.
    let mut padded = input.clone();
    padded.extend(std::iter::repeat(0.0).take(rate as usize * 2));
    let in_rms = rms(&input);
    println!("input: {rate} Hz, {:.2} s, peak {:.3}, rms {:.4}", input.len() as f32 / rate as f32, peak(&input), in_rms);
    println!("{:>2} {:<11} {:>6} {:>8} {:>8}", "nn", "voice", "peak", "rms", "rms/in");
    for v in 0..VOICES {
        let mut fx = Box::new(Fx::new());
        fx.init(rate as f32);
        fx.set_voice(v);
        let mut out = Vec::with_capacity(padded.len());
        let mut block = [0.0f32; 128];
        for chunk in padded.chunks(128) {
            let n = chunk.len();
            block[..n].copy_from_slice(chunk);
            fx.process(&mut block[..n]);
            out.extend_from_slice(&block[..n]);
        }
        let path = format!("{}/{:02}-{}.wav", args[2], v, NAMES[v]);
        fs::write(&path, write_wav(rate, &out)).expect("cannot write output");
        let r = rms(&out);
        println!("{v:>2} {:<11} {:>6.3} {:>8.4} {:>8.2}", NAMES[v], peak(&out), r, r / in_rms.max(1e-9));
    }
}
