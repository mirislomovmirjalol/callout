/* Callout voice gate. Runs on the audio thread so it keeps working while the
 * tab is in the background (main-thread timers are throttled there).
 *
 * Messages in (all optional):
 *   threshold    dB    open threshold
 *   hysteresisDb dB    the gate closes once the level is this far BELOW the threshold (default 4)
 *   holdMs       ms    how long the level must stay below the close threshold before closing (default 200)
 *   mode         'voice' | 'ptt' | 'open'
 *   enabled      bool  legacy: true = 'voice', false = 'open'
 *   pttHeld      bool  push-to-talk key is down (only matters in 'ptt')
 *   muted        bool  hard mute (8 ms fade)
 *   voiceBand    bool  run the level detector on a 300 Hz - 3 kHz band-passed copy (audio is untouched)
 *   lookaheadMs  ms    audio is delayed this long in 'voice' mode so the gate is already open when the
 *                      first syllable arrives (default 5; costs exactly that much latency)
 *   reportMs     ms    report interval (default 50)
 *   micGainDb    dB    makeup gain 0..24 for output 1 (see below); with autoLevel on it is the starting point
 *   autoLevel    bool  auto level: steer the makeup gain so your gated SPEECH sits near autoTargetDb (default off)
 *   autoTargetDb dB    target speech level after the gain, speech p50 (default -18)
 * The same keys are accepted as processorOptions when the node is created.
 * lookaheadMs 0 is the "instant gate": no added delay, but the first syllable can lose a few ms.
 *
 * Outputs: 0 = the gated audio. 1 = the makeup gain as an audio-rate signal for a GainNode's `gain` AudioParam
 *   (linear gain x GAIN_HEADROOM, smoothed per sample), so the gain is applied on the audio thread and keeps
 *   working in a background tab. The GainNode's own value stays 0 and the signal is its only contribution.
 *
 * Auto level: the speech level is measured BEFORE the makeup gain (so there is no feedback loop and the gate
 * threshold, meter and calibration are untouched) in 20 ms RMS windows, and only in windows where the gate is
 * passing and the detector is above the close threshold (and above AUTO_FLOOR_DB). Noise behind a closed gate,
 * hold-time tails, muted audio and PTT-off never move it. The windows feed a running median (speech p50), and the
 * gain slews toward (target - median), clamped to 0..+24 dB: it never attenuates and never exceeds +24 dB.
 *
 * Messages out: { level, open, speaking, transmitting, gainDb } roughly every reportMs
 *   level        - peak of the fast level envelope (dBFS) since the last report; this is the very value
 *                  the gate compares with the threshold, so meters and calibration agree with the gate
 *   open         - the gate is actually passing audio (false while muted)
 *   transmitting - same as open: the mic is really feeding the call right now
 *   speaking     - passing and the detector is above threshold (or in its hold time)
 *   gainDb       - the makeup gain right now (manual value, or what auto level has settled on)
 *
 * Timing (CS2 callouts are short: "one B!", "flash!"):
 *   detector attack  ~2 ms   (fast: the first syllable crosses the threshold within a block)
 *   gain attack      2 ms linear ramp in voice mode, 5 ms in ptt mode
 *   lookahead        5 ms    (voice mode only)
 *   hold             200 ms  bridges the gap between words, tail stays natural
 *   gain release     30 ms
 *   ptt tail         40 ms   so the end of a word is not cut when the key is released early
 */

const MAX_LOOKAHEAD_MS = 20

// The soft clipper after the gain is a WaveShaper, which only sees input in +-1. The gain signal is scaled by
// 0.25 so the shaper's +-1 input range covers +-4 of real signal (boosted peaks above 1.0 are not hard-clipped
// before the curve). Keep in sync with SOFT_CLIP_RANGE in audio.ts, whose curve undoes this scale.
const GAIN_SCALE = 0.25
const MAX_GAIN_DB = 24
const AUTO_WINDOW_MS = 20
const AUTO_FLOOR_DB = -60 // detector level below which a frame is never speech for auto level
const AUTO_UP_TAU_S = 2 // gain rises slowly ...
const AUTO_DOWN_TAU_S = 1 // ... and drops a little faster, so a sudden loud talker is tamed sooner
const AUTO_WARMUP_S = 2 // first seconds of speech after joining: faster, so it settles within a few seconds
const AUTO_WARMUP_TAU_S = 0.5
const AUTO_MEDIAN_STEP_DB = 0.15

// Direct-form-I biquad coefficients (RBJ cookbook).
function biquad(type, fc, q) {
  const w = (2 * Math.PI * fc) / sampleRate
  const cos = Math.cos(w)
  const alpha = Math.sin(w) / (2 * q)
  let b0, b1, b2
  if (type === 'hp') {
    b0 = (1 + cos) / 2
    b1 = -(1 + cos)
    b2 = (1 + cos) / 2
  } else {
    b0 = (1 - cos) / 2
    b1 = 1 - cos
    b2 = (1 - cos) / 2
  }
  const a0 = 1 + alpha
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: (-2 * cos) / a0, a2: (1 - alpha) / a0, x1: 0, x2: 0, y1: 0, y2: 0 }
}

class GateProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super()
    this.threshold = -50
    this.hysteresisDb = 4
    this.holdMs = 200
    this.mode = 'voice'
    this.pttHeld = false
    this.muted = false
    this.voiceBand = true
    this.lookaheadMs = 5
    this.reportMs = 50

    // Detector.
    this.hp = biquad('hp', 300, Math.SQRT1_2)
    this.lp = biquad('lp', 3000, Math.SQRT1_2)
    this.power = 0
    this.powerAttack = 1 - Math.exp(-1 / (sampleRate * 0.002))
    this.powerRelease = 1 - Math.exp(-1 / (sampleRate * 0.015))

    // State machines.
    this.detected = false
    this.holdLeftMs = 0
    this.pttTailLeftMs = 0
    this.prevPttHeld = false
    this.gain = 0
    this.passing = false

    // Look-ahead delay line.
    this.ring = new Float32Array(Math.ceil((sampleRate * MAX_LOOKAHEAD_MS) / 1000) + 256)
    this.writePos = 0

    this.peakPower = 0
    this.sinceReportMs = 0

    // Makeup gain / auto level.
    this.micGainDb = 0
    this.autoLevel = false
    this.autoTargetDb = -18
    this.gainDb = 0 // the value being applied (auto level moves it, manual mode follows micGainDb)
    this.gainSmooth = 0 // linear value on output 1, smoothed per sample
    this.gainInit = false
    this.estDb = null // running median of the speech level, dBFS, before the gain
    this.winSum = 0
    this.winN = 0
    this.speechS = 0

    const apply = (m) => {
      if (typeof m.threshold === 'number') this.threshold = m.threshold
      if (typeof m.hysteresisDb === 'number') this.hysteresisDb = Math.max(0, m.hysteresisDb)
      if (typeof m.holdMs === 'number') this.holdMs = Math.max(0, m.holdMs)
      if (m.mode === 'voice' || m.mode === 'ptt' || m.mode === 'open') this.mode = m.mode
      else if (typeof m.enabled === 'boolean') this.mode = m.enabled ? 'voice' : 'open'
      if (typeof m.pttHeld === 'boolean') this.pttHeld = m.pttHeld
      if (typeof m.muted === 'boolean') this.muted = m.muted
      if (typeof m.voiceBand === 'boolean') this.voiceBand = m.voiceBand
      if (typeof m.lookaheadMs === 'number') this.lookaheadMs = Math.min(MAX_LOOKAHEAD_MS, Math.max(0, m.lookaheadMs))
      if (typeof m.reportMs === 'number') this.reportMs = Math.max(10, m.reportMs)
      if (typeof m.autoTargetDb === 'number') this.autoTargetDb = Math.min(-6, Math.max(-40, m.autoTargetDb))
      if (typeof m.micGainDb === 'number' && Number.isFinite(m.micGainDb)) {
        // Manual value, or the seed (persisted or club-check value) that auto level starts from.
        this.micGainDb = Math.min(MAX_GAIN_DB, Math.max(0, m.micGainDb))
        this.gainDb = this.micGainDb
      }
      if (typeof m.autoLevel === 'boolean') {
        // Turning it off freezes whatever it had settled on.
        if (!m.autoLevel && this.autoLevel && typeof m.micGainDb !== 'number') this.micGainDb = this.gainDb
        this.autoLevel = m.autoLevel
      }
    }
    // Initial settings can come in processorOptions: they are in place before the first block (an
    // OfflineAudioContext may start rendering before a port message is delivered).
    apply((options && options.processorOptions) || {})
    this.port.onmessage = (event) => apply(event.data)
  }

  process(inputs, outputs) {
    const output = outputs[0]
    if (!output || output.length === 0) return true
    const input = inputs[0] && inputs[0][0]
    const frames = output[0].length
    const blockMs = (frames / sampleRate) * 1000

    // 1. Level detector: fast power envelope, optionally on the voice band only.
    let blockPeak = this.power
    const hp = this.hp
    const lp = this.lp
    const useBand = this.voiceBand
    if (input) {
      let p = this.power
      for (let i = 0; i < frames; i++) {
        let x = input[i]
        if (useBand) {
          const h = hp.b0 * x + hp.b1 * hp.x1 + hp.b2 * hp.x2 - hp.a1 * hp.y1 - hp.a2 * hp.y2
          hp.x2 = hp.x1
          hp.x1 = x
          hp.y2 = hp.y1
          hp.y1 = h
          const l = lp.b0 * h + lp.b1 * lp.x1 + lp.b2 * lp.x2 - lp.a1 * lp.y1 - lp.a2 * lp.y2
          lp.x2 = lp.x1
          lp.x1 = h
          lp.y2 = lp.y1
          lp.y1 = l
          x = l
        }
        const sq = x * x
        p += (sq - p) * (sq > p ? this.powerAttack : this.powerRelease)
        if (p > blockPeak) blockPeak = p
      }
      this.power = p
    } else {
      this.power *= 0.9
    }
    if (blockPeak > this.peakPower) this.peakPower = blockPeak
    const levelDb = blockPeak > 1e-12 ? 10 * Math.log10(blockPeak) : -120

    // 2. Hysteresis + hold. Open at >= threshold; stay open while >= threshold - hysteresis;
    //    close once it has been below that for holdMs.
    const closeLevel = this.threshold - this.hysteresisDb
    if (!this.detected) {
      if (levelDb >= this.threshold) {
        this.detected = true
        this.holdLeftMs = this.holdMs
      }
    } else if (levelDb >= closeLevel) {
      this.holdLeftMs = this.holdMs
    } else {
      this.holdLeftMs -= blockMs
      if (this.holdLeftMs <= 0) this.detected = false
    }

    // 3. Transmit decision.
    let passing
    if (this.muted) {
      passing = false
      this.pttTailLeftMs = 0
    } else if (this.mode === 'open') {
      passing = true
    } else if (this.mode === 'ptt') {
      if (this.pttHeld) this.pttTailLeftMs = 40
      else if (this.prevPttHeld || this.pttTailLeftMs > 0) this.pttTailLeftMs = Math.max(0, this.pttTailLeftMs - blockMs)
      passing = this.pttHeld || this.pttTailLeftMs > 0
    } else {
      passing = this.detected
    }
    this.prevPttHeld = this.pttHeld
    this.passing = passing

    // 4. Apply gain, with the look-ahead delay in voice mode only.
    const target = passing ? 1 : 0
    const upMs = this.mode === 'ptt' ? 5 : 2
    const upStep = 1 / (sampleRate * (upMs / 1000))
    const downStep = 1 / (sampleRate * ((this.muted ? 8 : 30) / 1000))
    const delay = this.mode === 'voice' ? Math.round((this.lookaheadMs * sampleRate) / 1000) : 0
    const ring = this.ring
    const size = ring.length
    // Auto level looks at speech only: passing, gate open, detector above the close threshold.
    const speech = passing && !this.muted && this.gain > 0.95 && levelDb >= Math.max(closeLevel, AUTO_FLOOR_DB)
    let energy = 0
    let g = this.gain
    let w = this.writePos
    const out0 = output[0]
    for (let i = 0; i < frames; i++) {
      ring[w] = input ? input[i] : 0
      let r = w - delay
      if (r < 0) r += size
      if (g < target) g = Math.min(target, g + upStep)
      else if (g > target) g = Math.max(target, g - downStep)
      const dry = ring[r]
      energy += dry * dry
      out0[i] = dry * g
      w = w + 1 === size ? 0 : w + 1
    }
    this.gain = g
    this.writePos = w
    for (let c = 1; c < output.length; c++) output[c].set(out0)

    // 4b. Auto level (speech frames only) and the makeup gain signal on output 1.
    if (this.autoLevel && speech) {
      this.winSum += energy
      this.winN += frames
      if (this.winN >= (sampleRate * AUTO_WINDOW_MS) / 1000) {
        const winS = this.winN / sampleRate
        const mean = this.winSum / this.winN
        this.winSum = 0
        this.winN = 0
        if (mean > 3e-8) {
          const db = 10 * Math.log10(mean)
          if (this.estDb === null) this.estDb = db
          else this.estDb += AUTO_MEDIAN_STEP_DB * Math.max(-1, Math.min(1, (db - this.estDb) / 1.5))
          const desired = Math.min(MAX_GAIN_DB, Math.max(0, this.autoTargetDb - this.estDb))
          const tau = this.speechS < AUTO_WARMUP_S ? AUTO_WARMUP_TAU_S : desired > this.gainDb ? AUTO_UP_TAU_S : AUTO_DOWN_TAU_S
          this.gainDb += (desired - this.gainDb) * (1 - Math.exp(-winS / tau))
          this.speechS += winS
        }
      }
    } else if (!this.autoLevel) {
      this.gainDb = this.micGainDb
    }
    {
      const gainOut = outputs[1] && outputs[1][0]
      if (gainOut) {
        const targetLin = Math.pow(10, this.gainDb / 20) * GAIN_SCALE
        if (!this.gainInit) {
          this.gainSmooth = targetLin
          this.gainInit = true
        }
        const k = 1 - Math.exp(-1 / (sampleRate * 0.01))
        let s = this.gainSmooth
        for (let i = 0; i < frames; i++) {
          s += (targetLin - s) * k
          gainOut[i] = s
        }
        this.gainSmooth = s
      }
    }

    // 5. Report.
    this.sinceReportMs += blockMs
    if (this.sinceReportMs >= this.reportMs) {
      this.sinceReportMs = 0
      const peak = this.peakPower
      this.peakPower = 0
      this.port.postMessage({
        level: peak > 1e-12 ? 10 * Math.log10(peak) : -120,
        open: passing,
        speaking: passing && this.detected,
        transmitting: passing,
        gainDb: this.gainDb,
      })
    }
    return true
  }
}

registerProcessor('callout-gate', GateProcessor)
