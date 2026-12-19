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
 *   onlyMe       bool  "Only my voice" (worklet default false; the engine sends the setting). In 'voice' mode the open
 *                      threshold follows YOUR voice: it is never below `threshold`, and never below (your level -
 *                      onlyMeDb). A neighbour who shouts louder than `threshold` but quieter than you no longer opens
 *                      the mic. See "Only my voice" below.
 *   onlyMeDb     dB    K: open only for sound at most K dB below your voice level (default 14)
 *   youDb        dB    seed for the learned voice level (the Voice lab uses it for renders); counts as 2 s of learning
 *   resetYou     bool  true = forget the learned voice level (mic changed, threshold slider moved)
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
 * Only my voice (zero added latency, all on the audio thread). The boom mic sits ~3 cm from your mouth and a neighbour
 * ~1 m away, so in this mic you are usually 10-25 dB louder than a shouting neighbour.
 *   You level `you`: learned in 50 ms windows (max detector level of the window, voice mode, not muted).
 *     - first window at or above `threshold` sets it (a quick 2 s of learning follows, steps 1.5 dB up / 0.75 dB down);
 *       after that 0.5 dB up / 0.12 dB down (about the p80 of your syllable peaks).
 *     - only a "top" window teaches: one within M dB of `you` (12 dB while learning, then 8 dB) = confidently you.
 *     - a window that opened the gate but is not top (a "mid" window) never teaches. A window below the effective
 *       threshold never teaches either, so a silence full of neighbours cannot pull `you` toward them.
 *     - recovery from a level learned too high: 10 s without a top window, of which 2 s were mid windows, then every
 *       further mid window lowers `you` (0.3 dB per second).
 *   Effective threshold `eff` = max(threshold, you - onlyMeDb). While it is lifted above `threshold` the hysteresis is
 *   at most 2 dB, so a neighbour just under the open level cannot keep the gate open after you stop.
 *   Soft hold: while lifted and counting down the hold time (gate detected, level under the close level) the output is
 *   ducked to 0.25 (-12 dB) after 60 ms, with a 40 ms time constant, and back to 1 within ~2 ms the moment the level is
 *   back above the close level (the look-ahead means the next word still starts at full gain).
 *   With onlyMe off nothing above applies and the output is exactly the classic gate.
 *
 * Messages out: { level, open, speaking, transmitting, gainDb, threshold, you } roughly every reportMs
 *   level        - peak of the fast level envelope (dBFS) since the last report; this is the very value
 *                  the gate compares with the threshold, so meters and calibration agree with the gate
 *   open         - the gate is actually passing audio (false while muted)
 *   transmitting - same as open: the mic is really feeding the call right now
 *   speaking     - passing and the detector is above threshold (or in its hold time)
 *   gainDb       - the makeup gain right now (manual value, or what auto level has settled on)
 *   threshold    - the effective open threshold right now (the setting, or higher while Only my voice follows you)
 *   you          - the learned voice level in dBFS, or null while it is still unknown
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

// Only my voice.
const YOU_WINDOW_MS = 50
const YOU_MAX_DB = -3
const YOU_FAST_S = 2 // seconds of teaching windows with the quick steps and the wide "top" band
const YOU_TOP_FAST_DB = 12
const YOU_TOP_DB = 8
const YOU_UP_FAST_DB = 1.5
const YOU_DOWN_FAST_DB = 0.75
const YOU_UP_DB = 0.5
const YOU_DOWN_DB = 0.12
const YOU_RECOVER_AFTER_MS = 10000 // without a top window ...
const YOU_RECOVER_MID_MS = 2000 // ... of which this much was mid windows
const YOU_RECOVER_DB_PER_S = 0.3
const LIFT_HYSTERESIS_DB = 2
const DUCK_AFTER_MS = 60
const DUCK_GAIN = 0.25
const DUCK_DOWN_TAU_S = 0.04
const DUCK_UP_TAU_S = 0.0004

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

    // Only my voice.
    this.onlyMe = false
    this.onlyMeDb = 14
    this.you = null // learned voice level, dB (null = unknown)
    this.learnS = 0 // seconds of teaching windows so far
    this.winMax = -120
    this.winMs = 0
    this.noTopMs = 0
    this.midMs = 0
    this.softMs = 0 // time spent counting down the hold while lifted
    this.duck = 1
    this.duckDown = 1 - Math.exp(-1 / (sampleRate * DUCK_DOWN_TAU_S))
    this.duckUp = 1 - Math.exp(-1 / (sampleRate * DUCK_UP_TAU_S))
    this.effThreshold = this.threshold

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
      if (typeof m.onlyMe === 'boolean') this.onlyMe = m.onlyMe
      if (typeof m.onlyMeDb === 'number' && Number.isFinite(m.onlyMeDb)) this.onlyMeDb = Math.min(40, Math.max(0, m.onlyMeDb))
      if (m.resetYou === true) this.forgetYou()
      if (typeof m.youDb === 'number' && Number.isFinite(m.youDb)) {
        this.forgetYou()
        this.you = Math.min(YOU_MAX_DB, m.youDb)
        this.learnS = YOU_FAST_S
      }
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

  forgetYou() {
    this.you = null
    this.learnS = 0
    this.winMax = -120
    this.winMs = 0
    this.noTopMs = 0
    this.midMs = 0
  }

  /** The open threshold: the setting, or (Only my voice, voice mode, level known) your level minus K if that is higher. */
  effectiveThreshold(voiceMode) {
    if (!voiceMode || !this.onlyMe || this.you === null) return this.threshold
    return Math.max(this.threshold, this.you - this.onlyMeDb)
  }

  /** One 50 ms window is over: teach `you` (or not). `eff` is the effective threshold the window was heard with. */
  learn(winMax, winS, eff) {
    if (this.you === null) {
      if (winMax >= this.threshold) {
        this.you = Math.min(YOU_MAX_DB, winMax)
        this.learnS = YOU_WINDOW_MS / 1000
      }
      return
    }
    const fast = this.learnS < YOU_FAST_S
    if (winMax >= this.you - (fast ? YOU_TOP_FAST_DB : YOU_TOP_DB)) {
      // A top window: confidently you. Asymmetric steps follow roughly the p80 of your syllable peaks.
      const d = winMax - this.you
      const up = fast ? YOU_UP_FAST_DB : YOU_UP_DB
      const down = fast ? YOU_DOWN_FAST_DB : YOU_DOWN_DB
      this.you = Math.min(YOU_MAX_DB, this.you + (d > 0 ? up : down) * Math.max(-1, Math.min(1, d / 3)))
      this.learnS += winS
      this.noTopMs = 0
      this.midMs = 0
      return
    }
    this.noTopMs += winS * 1000
    if (winMax >= eff) {
      // A mid window opened the gate but does not teach.
      this.midMs += winS * 1000
      if (this.noTopMs >= YOU_RECOVER_AFTER_MS && this.midMs >= YOU_RECOVER_MID_MS) this.you -= YOU_RECOVER_DB_PER_S * winS
    }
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

    // 1b. Only my voice: learn your level (50 ms windows), then work out the effective threshold.
    const voiceMode = this.mode === 'voice'
    if (voiceMode && !this.muted) {
      if (levelDb > this.winMax) this.winMax = levelDb
      this.winMs += blockMs
      if (this.winMs >= YOU_WINDOW_MS) {
        this.learn(this.winMax, this.winMs / 1000, this.effectiveThreshold(voiceMode))
        this.winMax = -120
        this.winMs = 0
      }
    } else if (this.winMs > 0) {
      this.winMax = -120
      this.winMs = 0
    }
    const eff = this.effectiveThreshold(voiceMode)
    const lifting = voiceMode && eff > this.threshold
    this.effThreshold = eff

    // 2. Hysteresis + hold. Open at >= eff; stay open while >= eff - hysteresis;
    //    close once it has been below that for holdMs. (eff is the threshold unless Only my voice lifts it.)
    const closeLevel = eff - (lifting ? Math.min(this.hysteresisDb, LIFT_HYSTERESIS_DB) : this.hysteresisDb)
    let counting = false
    if (!this.detected) {
      if (levelDb >= eff) {
        this.detected = true
        this.holdLeftMs = this.holdMs
      }
    } else if (levelDb >= closeLevel) {
      this.holdLeftMs = this.holdMs
    } else {
      counting = true
      this.holdLeftMs -= blockMs
      if (this.holdLeftMs <= 0) this.detected = false
    }
    // Soft hold: ducking target while a lifted gate only stays open because of its hold time.
    if (lifting && counting) this.softMs += blockMs
    else this.softMs = 0
    const duckTarget = this.softMs >= DUCK_AFTER_MS ? DUCK_GAIN : 1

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
    // With Only my voice lifting the gate, "is it you" is a level test against your learned level instead.
    const speechLevel =
      lifting && this.you !== null ? this.you - (this.learnS < YOU_FAST_S ? YOU_TOP_FAST_DB : YOU_TOP_DB) : closeLevel
    const speech = passing && !this.muted && this.gain > 0.95 && levelDb >= Math.max(speechLevel, AUTO_FLOOR_DB)
    let energy = 0
    let g = this.gain
    let w = this.writePos
    const out0 = output[0]
    let duck = this.duck
    const ducking = duck !== 1 || duckTarget !== 1
    for (let i = 0; i < frames; i++) {
      ring[w] = input ? input[i] : 0
      let r = w - delay
      if (r < 0) r += size
      if (g < target) g = Math.min(target, g + upStep)
      else if (g > target) g = Math.max(target, g - downStep)
      const dry = ring[r]
      energy += dry * dry
      if (ducking) {
        duck += (duckTarget - duck) * (duckTarget < duck ? this.duckDown : this.duckUp)
        out0[i] = dry * g * duck
      } else out0[i] = dry * g
      w = w + 1 === size ? 0 : w + 1
    }
    this.gain = g
    this.duck = duckTarget === 1 && duck > 0.9995 ? 1 : duck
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
        threshold: eff,
        you: this.you,
      })
    }
    return true
  }
}

registerProcessor('callout-gate', GateProcessor)
