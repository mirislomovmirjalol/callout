//! The few maths functions the audio path needs. `no_std` has no `sin`, `sqrt` or `tanh`, and pulling in
//! a library for them would cost more bytes than all the rest of this crate.

pub const PI: f32 = 3.141_592_7;
pub const TAU: f32 = 6.283_185_5;

/// Sine of `x` radians, error below 4e-6 over any sane range.
pub fn sin(x: f32) -> f32 {
    // Bring x into [-pi, pi], then fold to [-pi/2, pi/2] where a 9th-order series is accurate.
    let k = (x * (1.0 / TAU)) as i32;
    let mut x = x - (k as f32) * TAU;
    if x > PI {
        x -= TAU;
    } else if x < -PI {
        x += TAU;
    }
    if x > PI * 0.5 {
        x = PI - x;
    } else if x < -PI * 0.5 {
        x = -PI - x;
    }
    let x2 = x * x;
    x * (1.0 + x2 * (-1.0 / 6.0 + x2 * (1.0 / 120.0 + x2 * (-1.0 / 5040.0 + x2 * (1.0 / 362_880.0)))))
}

pub fn cos(x: f32) -> f32 {
    sin(x + PI * 0.5)
}

/// Square root. Zero for zero and negatives, never NaN.
pub fn sqrt(x: f32) -> f32 {
    if x <= 1e-30 {
        return 0.0;
    }
    let mut y = f32::from_bits((x.to_bits() >> 1).wrapping_add(0x1fbd_1df5));
    y = 0.5 * (y + x / y);
    y = 0.5 * (y + x / y);
    0.5 * (y + x / y)
}

/// A smooth saturator: linear near zero, exactly +-1 from |x| = 3. Rational, no `exp`.
pub fn soft(x: f32) -> f32 {
    let x = x.clamp(-3.0, 3.0);
    let x2 = x * x;
    x * (27.0 + x2) / (27.0 + 9.0 * x2)
}

/// Replaces NaN and infinity by zero.
#[inline]
pub fn clean(x: f32) -> f32 {
    if x.is_finite() {
        x
    } else {
        0.0
    }
}

/// Flushes tiny values to zero so filters never reach denormals.
#[inline]
pub fn flush(x: f32) -> f32 {
    if x > -1e-20 && x < 1e-20 {
        0.0
    } else {
        x
    }
}

#[derive(Clone, Copy)]
pub struct Biquad {
    b0: f32,
    b1: f32,
    b2: f32,
    a1: f32,
    a2: f32,
    z1: f32,
    z2: f32,
}

impl Biquad {
    pub const fn new() -> Self {
        Biquad { b0: 0.0, b1: 0.0, b2: 0.0, a1: 0.0, a2: 0.0, z1: 0.0, z2: 0.0 }
    }

    /// Second-order Butterworth high-pass (`high`) or low-pass at `hz`.
    pub fn butter(fs: f32, hz: f32, high: bool) -> Self {
        let w = TAU * hz / fs;
        let (s, c) = (sin(w), cos(w));
        let alpha = s * core::f32::consts::FRAC_1_SQRT_2;
        let a0 = 1.0 + alpha;
        let inv = 1.0 / a0;
        let (b0, b1, b2) = if high {
            ((1.0 + c) * 0.5, -(1.0 + c), (1.0 + c) * 0.5)
        } else {
            ((1.0 - c) * 0.5, 1.0 - c, (1.0 - c) * 0.5)
        };
        Biquad { b0: b0 * inv, b1: b1 * inv, b2: b2 * inv, a1: -2.0 * c * inv, a2: (1.0 - alpha) * inv, z1: 0.0, z2: 0.0 }
    }

    pub fn clear(&mut self) {
        self.z1 = 0.0;
        self.z2 = 0.0;
    }

    #[inline]
    pub fn tick(&mut self, x: f32) -> f32 {
        let y = self.b0 * x + self.z1;
        self.z1 = flush(self.b1 * x - self.a1 * y + self.z2);
        self.z2 = flush(self.b2 * x - self.a2 * y);
        y
    }
}
