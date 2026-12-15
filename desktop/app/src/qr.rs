//! A small QR encoder for invite links: byte mode, error correction M, versions 1 to 10 (up to 213 bytes).
//! The invite tray draws the modules as rounded dots in the room's colour. The structure follows ISO 18004;
//! it is checked by decoding a rendered image in the screenshot workflow.

pub struct Qr {
    pub n: usize,
    dark: Vec<bool>,
}

impl Qr {
    pub fn is_dark(&self, x: usize, y: usize) -> bool {
        self.dark[y * self.n + x]
    }
}

/// (EC codewords per block, blocks in group 1, data per block in group 1, blocks in group 2, data per block in group 2)
const M_TABLE: [(usize, usize, usize, usize, usize); 10] = [
    (10, 1, 16, 0, 0),
    (16, 1, 28, 0, 0),
    (26, 1, 44, 0, 0),
    (18, 2, 32, 0, 0),
    (24, 2, 43, 0, 0),
    (16, 4, 27, 0, 0),
    (18, 4, 31, 0, 0),
    (22, 2, 38, 2, 39),
    (22, 3, 36, 2, 37),
    (26, 4, 43, 1, 44),
];

const ALIGN: [&[usize]; 10] = [&[], &[6, 18], &[6, 22], &[6, 26], &[6, 30], &[6, 34], &[6, 22, 38], &[6, 24, 42], &[6, 26, 46], &[6, 28, 50]];

fn data_capacity(v: usize) -> usize {
    let (_, b1, d1, b2, d2) = M_TABLE[v - 1];
    b1 * d1 + b2 * d2
}

// ---- Reed-Solomon over GF(256), polynomial 0x11D ---------------------------------------------

fn gf_mul(a: u8, b: u8) -> u8 {
    let mut z: u32 = 0;
    for i in (0..8).rev() {
        z = (z << 1) ^ ((z >> 7) * 0x11D);
        z ^= ((b as u32 >> i) & 1) * a as u32;
    }
    z as u8
}

fn rs_divisor(degree: usize) -> Vec<u8> {
    let mut result = vec![0u8; degree];
    result[degree - 1] = 1;
    let mut root = 1u8;
    for _ in 0..degree {
        for j in 0..degree {
            result[j] = gf_mul(result[j], root);
            if j + 1 < degree {
                result[j] ^= result[j + 1];
            }
        }
        root = gf_mul(root, 2);
    }
    result
}

fn rs_remainder(data: &[u8], divisor: &[u8]) -> Vec<u8> {
    let mut result = vec![0u8; divisor.len()];
    for &b in data {
        let factor = b ^ result.remove(0);
        result.push(0);
        for (r, &d) in result.iter_mut().zip(divisor) {
            *r ^= gf_mul(d, factor);
        }
    }
    result
}

// ---- Encoding --------------------------------------------------------------------------------

fn bit(v: u32, i: usize) -> bool {
    (v >> i) & 1 != 0
}

struct Grid {
    n: usize,
    m: Vec<bool>,
    f: Vec<bool>,
}

impl Grid {
    fn set_fn(&mut self, x: usize, y: usize, dark: bool) {
        self.m[y * self.n + x] = dark;
        self.f[y * self.n + x] = true;
    }

    fn finder(&mut self, cx: i32, cy: i32) {
        for dy in -4i32..=4 {
            for dx in -4i32..=4 {
                let d = dx.abs().max(dy.abs());
                let (x, y) = (cx + dx, cy + dy);
                if x >= 0 && y >= 0 && (x as usize) < self.n && (y as usize) < self.n {
                    self.set_fn(x as usize, y as usize, d != 2 && d != 4);
                }
            }
        }
    }

    fn alignment(&mut self, cx: usize, cy: usize) {
        for dy in -2i32..=2 {
            for dx in -2i32..=2 {
                self.set_fn((cx as i32 + dx) as usize, (cy as i32 + dy) as usize, dx.abs().max(dy.abs()) != 1);
            }
        }
    }

    fn format(&mut self, mask: u32) {
        let data = mask; // error correction level M is 00
        let mut rem = data;
        for _ in 0..10 {
            rem = (rem << 1) ^ ((rem >> 9) * 0x537);
        }
        let bits = ((data << 10) | rem) ^ 0x5412;
        let n = self.n;
        for i in 0..=5 {
            self.set_fn(8, i, bit(bits, i));
        }
        self.set_fn(8, 7, bit(bits, 6));
        self.set_fn(8, 8, bit(bits, 7));
        self.set_fn(7, 8, bit(bits, 8));
        for i in 9..15 {
            self.set_fn(14 - i, 8, bit(bits, i));
        }
        for i in 0..8 {
            self.set_fn(n - 1 - i, 8, bit(bits, i));
        }
        for i in 8..15 {
            self.set_fn(8, n - 15 + i, bit(bits, i));
        }
        self.set_fn(8, n - 8, true);
    }

    fn version(&mut self, v: usize) {
        if v < 7 {
            return;
        }
        let mut rem = v as u32;
        for _ in 0..12 {
            rem = (rem << 1) ^ ((rem >> 11) * 0x1F25);
        }
        let bits = ((v as u32) << 12) | rem;
        for i in 0..18 {
            let a = self.n - 11 + i % 3;
            let b = i / 3;
            self.set_fn(a, b, bit(bits, i));
            self.set_fn(b, a, bit(bits, i));
        }
    }
}

fn masked(mask: u32, x: usize, y: usize) -> bool {
    let (x, y) = (x as u32, y as u32);
    match mask {
        0 => (x + y) % 2 == 0,
        1 => y % 2 == 0,
        2 => x % 3 == 0,
        3 => (x + y) % 3 == 0,
        4 => (x / 3 + y / 2) % 2 == 0,
        5 => x * y % 2 + x * y % 3 == 0,
        6 => (x * y % 2 + x * y % 3) % 2 == 0,
        _ => ((x + y) % 2 + x * y % 3) % 2 == 0,
    }
}

fn penalty(m: &[bool], n: usize) -> u32 {
    let at = |x: usize, y: usize| m[y * n + x];
    let mut p = 0u32;
    for horizontal in [true, false] {
        for a in 0..n {
            let mut run = 1u32;
            let mut hist: Vec<bool> = Vec::with_capacity(n);
            for b in 0..n {
                let c = if horizontal { at(b, a) } else { at(a, b) };
                hist.push(c);
                if b > 0 {
                    let prev = hist[b - 1];
                    if prev == c {
                        run += 1;
                        if run == 5 {
                            p += 3;
                        } else if run > 5 {
                            p += 1;
                        }
                    } else {
                        run = 1;
                    }
                }
            }
            // finder-like 1:1:3:1:1 with four light modules on a side
            let pats: [[bool; 11]; 2] = [
                [true, false, true, true, true, false, true, false, false, false, false],
                [false, false, false, false, true, false, true, true, true, false, true],
            ];
            if n >= 11 {
                for s in 0..=n - 11 {
                    for pat in &pats {
                        if (0..11).all(|k| hist[s + k] == pat[k]) {
                            p += 40;
                        }
                    }
                }
            }
        }
    }
    for y in 0..n - 1 {
        for x in 0..n - 1 {
            let c = at(x, y);
            if c == at(x + 1, y) && c == at(x, y + 1) && c == at(x + 1, y + 1) {
                p += 3;
            }
        }
    }
    let dark = m.iter().filter(|d| **d).count() as i64;
    let total = (n * n) as i64;
    let k = ((dark * 20 - total * 10).abs() + total - 1) / total - 1;
    p + (k.max(0) as u32) * 10
}

pub fn encode(text: &str) -> Option<Qr> {
    let bytes = text.as_bytes();
    let v = (1..=10).find(|v| bytes.len() <= data_capacity(*v) - if *v < 10 { 2 } else { 3 })?;
    let cap = data_capacity(v);
    // bit stream
    let mut bits: Vec<bool> = Vec::new();
    let push = |val: u32, len: usize, bits: &mut Vec<bool>| {
        for i in (0..len).rev() {
            bits.push(bit(val, i));
        }
    };
    push(0b0100, 4, &mut bits);
    push(bytes.len() as u32, if v < 10 { 8 } else { 16 }, &mut bits);
    for &b in bytes {
        push(b as u32, 8, &mut bits);
    }
    let room = cap * 8 - bits.len();
    push(0, room.min(4), &mut bits);
    while !bits.len().is_multiple_of(8) {
        bits.push(false);
    }
    let mut data: Vec<u8> = bits.chunks(8).map(|c| c.iter().fold(0u8, |a, b| (a << 1) | *b as u8)).collect();
    let mut pad = 0xECu8;
    while data.len() < cap {
        data.push(pad);
        pad = if pad == 0xEC { 0x11 } else { 0xEC };
    }
    // blocks
    let (ec, b1, d1, b2, d2) = M_TABLE[v - 1];
    let divisor = rs_divisor(ec);
    let mut data_blocks: Vec<Vec<u8>> = Vec::new();
    let mut ec_blocks: Vec<Vec<u8>> = Vec::new();
    let mut at = 0;
    for len in std::iter::repeat_n(d1, b1).chain(std::iter::repeat_n(d2, b2)) {
        let blk = data[at..at + len].to_vec();
        at += len;
        ec_blocks.push(rs_remainder(&blk, &divisor));
        data_blocks.push(blk);
    }
    let mut out: Vec<u8> = Vec::new();
    let longest = data_blocks.iter().map(Vec::len).max().unwrap_or(0);
    for i in 0..longest {
        for b in &data_blocks {
            if i < b.len() {
                out.push(b[i]);
            }
        }
    }
    for i in 0..ec {
        for b in &ec_blocks {
            out.push(b[i]);
        }
    }

    // function patterns
    let n = v * 4 + 17;
    let mut g = Grid { n, m: vec![false; n * n], f: vec![false; n * n] };
    for i in 0..n {
        g.set_fn(6, i, i % 2 == 0);
        g.set_fn(i, 6, i % 2 == 0);
    }
    g.finder(3, 3);
    g.finder(n as i32 - 4, 3);
    g.finder(3, n as i32 - 4);
    let pos = ALIGN[v - 1];
    for (i, &a) in pos.iter().enumerate() {
        for (j, &b) in pos.iter().enumerate() {
            if (i == 0 && j == 0) || (i == 0 && j == pos.len() - 1) || (i == pos.len() - 1 && j == 0) {
                continue;
            }
            g.alignment(a, b);
        }
    }
    g.format(0);
    g.version(v);

    // codewords
    let mut i = 0usize;
    let mut right = n as i32 - 1;
    while right >= 1 {
        if right == 6 {
            right = 5;
        }
        for vert in 0..n {
            for j in 0..2 {
                let x = (right - j) as usize;
                let upward = ((right + 1) & 2) == 0;
                let y = if upward { n - 1 - vert } else { vert };
                if !g.f[y * n + x] && i < out.len() * 8 {
                    g.m[y * n + x] = bit(out[i >> 3] as u32, 7 - (i & 7));
                    i += 1;
                }
            }
        }
        right -= 2;
    }

    // best mask
    let mut best: Option<(u32, u32, Vec<bool>)> = None;
    for mask in 0..8u32 {
        let mut m = g.m.clone();
        for y in 0..n {
            for x in 0..n {
                if !g.f[y * n + x] && masked(mask, x, y) {
                    m[y * n + x] = !m[y * n + x];
                }
            }
        }
        let mut t = Grid { n, m, f: g.f.clone() };
        t.format(mask);
        let p = penalty(&t.m, n);
        if best.as_ref().is_none_or(|b| p < b.0) {
            best = Some((p, mask, t.m));
        }
    }
    let (_, _, dark) = best?;
    Some(Qr { n, dark })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rs_matches_known_vector() {
        // From the QR spec's worked example (1-M "01234567"): 16 data codewords, 10 EC codewords.
        let data: [u8; 16] = [0x10, 0x20, 0x0C, 0x56, 0x61, 0x80, 0xEC, 0x11, 0xEC, 0x11, 0xEC, 0x11, 0xEC, 0x11, 0xEC, 0x11];
        let ec = rs_remainder(&data, &rs_divisor(10));
        assert_eq!(ec, vec![0xA5, 0x24, 0xD4, 0xC1, 0xED, 0x36, 0xC7, 0x87, 0x2C, 0x55]);
    }

    #[test]
    fn sizes_and_finders() {
        let q = encode("https://callout.example.com/r/evening-squad").unwrap();
        assert_eq!(q.n, 33); // 43 bytes needs version 4
        // top-left finder: dark ring, light ring, dark core
        assert!(q.is_dark(0, 0) && q.is_dark(6, 0) && q.is_dark(0, 6));
        assert!(!q.is_dark(1, 1) && q.is_dark(3, 3));
        // timing pattern
        assert!(q.is_dark(8, 6) && !q.is_dark(9, 6) && q.is_dark(10, 6));
    }

    #[test]
    fn too_long_is_none() {
        assert!(encode(&"x".repeat(300)).is_none());
        assert!(encode(&"x".repeat(211)).is_some());
    }
}
