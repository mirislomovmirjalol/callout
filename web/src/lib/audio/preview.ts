/** Lobby-only mic level meter. Uses its own throwaway AudioContext, closed before joining. */
export class MicPreview {
  private readonly ctx: AudioContext
  private readonly stream: MediaStream
  private readonly timer: number
  private readonly wake: () => void

  private constructor(stream: MediaStream, onLevel: (db: number) => void) {
    this.stream = stream
    this.ctx = new AudioContext({ latencyHint: 'interactive' })
    this.wake = () => void this.ctx.resume().catch(() => undefined)
    this.wake()
    document.addEventListener('pointerdown', this.wake, { passive: true })
    document.addEventListener('keydown', this.wake, { passive: true })

    const analyser = this.ctx.createAnalyser()
    analyser.fftSize = 1024
    this.ctx.createMediaStreamSource(stream).connect(analyser)
    const buffer = new Float32Array(analyser.fftSize)
    this.timer = window.setInterval(() => {
      if (this.ctx.state !== 'running') return onLevel(-120)
      analyser.getFloatTimeDomainData(buffer)
      let sum = 0
      for (const v of buffer) sum += v * v
      const rms = Math.sqrt(sum / buffer.length)
      onLevel(rms > 1e-6 ? 20 * Math.log10(rms) : -120)
    }, 50)
  }

  static async open(deviceId: string, onLevel: (db: number) => void): Promise<MicPreview> {
    const base: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: deviceId ? { ...base, deviceId: { exact: deviceId } } : base,
      })
    } catch (err) {
      if (!deviceId) throw err
      stream = await navigator.mediaDevices.getUserMedia({ audio: base })
    }
    return new MicPreview(stream, onLevel)
  }

  stop() {
    window.clearInterval(this.timer)
    document.removeEventListener('pointerdown', this.wake)
    document.removeEventListener('keydown', this.wake)
    this.stream.getTracks().forEach((t) => t.stop())
    void this.ctx.close().catch(() => undefined)
  }
}
