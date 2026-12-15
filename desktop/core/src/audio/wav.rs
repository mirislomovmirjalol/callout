//! Minimal WAV reader: PCM 16/24/32-bit and float32, any channel count (mixed down to mono).

pub struct Wav {
    pub samples: Vec<f32>,
    pub rate: u32,
}

fn u16_at(b: &[u8], i: usize) -> Option<u16> {
    Some(u16::from_le_bytes(b.get(i..i + 2)?.try_into().ok()?))
}
fn u32_at(b: &[u8], i: usize) -> Option<u32> {
    Some(u32::from_le_bytes(b.get(i..i + 4)?.try_into().ok()?))
}

pub fn parse_wav(bytes: &[u8]) -> Option<Wav> {
    if bytes.get(0..4)? != b"RIFF" || bytes.get(8..12)? != b"WAVE" {
        return None;
    }
    let mut pos = 12;
    let mut fmt: Option<(u16, u16, u32, u16)> = None;
    while pos + 8 <= bytes.len() {
        let id = &bytes[pos..pos + 4];
        let size = u32_at(bytes, pos + 4)? as usize;
        let body = pos + 8;
        let end = body.saturating_add(size).min(bytes.len());
        if id == b"fmt " {
            fmt = Some((u16_at(bytes, body)?, u16_at(bytes, body + 2)?, u32_at(bytes, body + 4)?, u16_at(bytes, body + 14)?));
        } else if id == b"data" {
            let (format, channels, rate, bits) = fmt?;
            let channels = channels as usize;
            if channels == 0 || rate == 0 {
                return None;
            }
            let data = &bytes[body..end];
            let width = (bits / 8) as usize;
            if width == 0 || !matches!((format, bits), (1, 16) | (1, 24) | (1, 32) | (3, 32) | (0xFFFE, 16) | (0xFFFE, 24)) {
                return None;
            }
            let frame = width * channels;
            let mut samples = Vec::with_capacity(data.len() / frame);
            for f in data.chunks_exact(frame) {
                let mut sum = 0.0;
                for c in 0..channels {
                    let s = &f[c * width..(c + 1) * width];
                    sum += match (format, bits) {
                        (3, 32) => f32::from_le_bytes([s[0], s[1], s[2], s[3]]),
                        (_, 16) => i16::from_le_bytes([s[0], s[1]]) as f32 / 32768.0,
                        (_, 24) => (i32::from_le_bytes([0, s[0], s[1], s[2]]) >> 8) as f32 / 8_388_608.0,
                        _ => i32::from_le_bytes([s[0], s[1], s[2], s[3]]) as f32 / 2_147_483_648.0,
                    };
                }
                samples.push(sum / channels as f32);
            }
            return Some(Wav { samples, rate });
        }
        pos = body.saturating_add(size).saturating_add(size & 1);
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wav16(rate: u32, channels: u16, samples: &[i16]) -> Vec<u8> {
        let data: Vec<u8> = samples.iter().flat_map(|s| s.to_le_bytes()).collect();
        let mut b = Vec::new();
        b.extend(b"RIFF");
        b.extend((36 + data.len() as u32).to_le_bytes());
        b.extend(b"WAVEfmt ");
        b.extend(16u32.to_le_bytes());
        b.extend(1u16.to_le_bytes());
        b.extend(channels.to_le_bytes());
        b.extend(rate.to_le_bytes());
        b.extend((rate * 2 * channels as u32).to_le_bytes());
        b.extend((2 * channels).to_le_bytes());
        b.extend(16u16.to_le_bytes());
        b.extend(b"data");
        b.extend((data.len() as u32).to_le_bytes());
        b.extend(data);
        b
    }

    #[test]
    fn mono_and_stereo() {
        let w = parse_wav(&wav16(48_000, 1, &[0, 16384, -16384])).unwrap();
        assert_eq!(w.rate, 48_000);
        assert_eq!(w.samples, vec![0.0, 0.5, -0.5]);
        let w = parse_wav(&wav16(44_100, 2, &[16384, 0, 0, 16384])).unwrap();
        assert_eq!(w.samples, vec![0.25, 0.25]);
    }

    #[test]
    fn garbage_is_none() {
        assert!(parse_wav(b"nope").is_none());
        assert!(parse_wav(&[]).is_none());
        let mut b = wav16(48_000, 1, &[1, 2, 3]);
        b.truncate(30);
        assert!(parse_wav(&b).is_none());
    }

    #[test]
    fn the_shipped_clips_parse() {
        {
            let bytes = include_bytes!("../../../../shared/sounds/ding.wav").as_slice();
            let w = parse_wav(bytes).unwrap();
            assert_eq!(w.rate, 48_000);
            assert!(w.samples.len() > 1000);
        }
    }
}
