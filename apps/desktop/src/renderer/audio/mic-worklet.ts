// Lane D: AudioWorklet that turns float32 mic samples into s16le batches.
// Runs in the audio rendering thread; loaded by mic.ts via `?worker&url`.
// Posts { pcm: ArrayBuffer, rms } per 512 samples (32 ms at 16 kHz, so the level
// updates ~31 times/s), plus the remainder and then 'flushed' on a 'flush' message.

interface WorkletPort {
  onmessage: ((ev: { data: unknown }) => void) | null
  postMessage(message: unknown, transfer?: Transferable[]): void
}

declare class AudioWorkletProcessor {
  readonly port: WorkletPort
}

declare function registerProcessor(name: string, ctor: new () => AudioWorkletProcessor): void

const BATCH_SAMPLES = 512

class MicProcessor extends AudioWorkletProcessor {
  private buf = new Int16Array(BATCH_SAMPLES)
  private n = 0
  private sumSq = 0

  constructor() {
    super()
    this.port.onmessage = (ev) => {
      if (ev.data === 'flush') {
        this.emit()
        this.port.postMessage('flushed')
      }
    }
  }

  private emit(): void {
    if (this.n === 0) return
    const out = this.buf.slice(0, this.n)
    const rms = Math.sqrt(this.sumSq / this.n)
    this.n = 0
    this.sumSq = 0
    this.port.postMessage({ pcm: out.buffer, rms }, [out.buffer])
  }

  process(inputs: Float32Array[][]): boolean {
    const channel = inputs[0]?.[0]
    if (channel === undefined) return true
    for (let i = 0; i < channel.length; i++) {
      const s = Math.max(-1, Math.min(1, channel[i] as number))
      this.buf[this.n++] = s < 0 ? s * 0x8000 : s * 0x7fff
      this.sumSq += s * s
      if (this.n === BATCH_SAMPLES) this.emit()
    }
    return true
  }
}

registerProcessor('mic-processor', MicProcessor)
