// Lane E: streaming PCM playback (Web Audio, no worklet).
import type { CreatePlayer } from '../boot/types'

interface Scheduled {
  start: number
  dur: number
}

const TICK_MS = 33
const PROGRESS_EVERY_MS = 200
const MIN_LEAD_SEC = 0.05

/**
 * Dev-only hook: `globalThis.__vcPlayerGain` (a finite number) sets the master gain,
 * read at each utterance start. Used by `pnpm task read-aloud` for low test volume.
 */
function masterGain(): number {
  const g = (globalThis as { __vcPlayerGain?: unknown }).__vcPlayerGain
  return typeof g === 'number' && Number.isFinite(g) ? g : 1
}

export const createPlayer: CreatePlayer = (h) => {
  let ctx: AudioContext | undefined
  let gain: GainNode | undefined
  let analyser: AnalyserNode | undefined
  let analyserBuf: Float32Array<ArrayBuffer> | undefined

  // Utterance state.
  let active = false
  let paused = false
  let endFlag = false
  let pendingPause = false
  let carry: number | undefined
  let receivedSec = 0
  let nextTime = 0
  let lastProgress = 0
  let scheduled: Scheduled[] = []
  let sources: AudioBufferSourceNode[] = []
  let ticker: ReturnType<typeof setInterval> | undefined
  let lastEmit = 0

  function fail(e: unknown): void {
    const message = e instanceof Error ? e.message : String(e)
    resetUtterance()
    h.onLevel(0)
    h.onState({ state: 'error', progress: lastProgress, message })
  }

  function progress(): number {
    if (!ctx || receivedSec <= 0) return lastProgress
    const now = ctx.currentTime
    let played = 0
    for (const s of scheduled) played += Math.min(Math.max(now - s.start, 0), s.dur)
    const p = Math.min(Math.max(played / receivedSec, 0), 1)
    if (p > lastProgress) lastProgress = p
    return lastProgress
  }

  function stopTicker(): void {
    if (ticker !== undefined) clearInterval(ticker)
    ticker = undefined
  }

  function startTicker(): void {
    if (ticker !== undefined) return
    lastEmit = performance.now()
    ticker = setInterval(tick, TICK_MS)
  }

  function tick(): void {
    try {
      if (!active || paused || !analyser || !analyserBuf) return
      analyser.getFloatTimeDomainData(analyserBuf)
      let sum = 0
      for (let i = 0; i < analyserBuf.length; i++) sum += analyserBuf[i]! * analyserBuf[i]!
      const rms = Math.sqrt(sum / analyserBuf.length)
      // Undo the master gain so the level shows the audio, not the test volume.
      const g = Math.max(masterGain(), 0.01)
      h.onLevel(Math.min(1, (rms / g) * 3))
      const t = performance.now()
      if (t - lastEmit >= PROGRESS_EVERY_MS) {
        lastEmit = t
        h.onState({ state: 'playing', progress: progress() })
      }
    } catch (e) {
      fail(e)
    }
  }

  function resetUtterance(): void {
    stopTicker()
    for (const s of sources) {
      s.onended = null
      try {
        s.stop()
      } catch {
        // already stopped
      }
      s.disconnect()
    }
    sources = []
    scheduled = []
    active = false
    paused = false
    endFlag = false
    pendingPause = false
    carry = undefined
    receivedSec = 0
    nextTime = 0
    lastProgress = 0
  }

  function ensureContext(): AudioContext {
    if (!ctx) {
      ctx = new AudioContext()
      gain = ctx.createGain()
      analyser = ctx.createAnalyser()
      analyser.fftSize = 1024
      analyserBuf = new Float32Array(analyser.fftSize)
      gain.connect(analyser)
      analyser.connect(ctx.destination)
    }
    return ctx
  }

  function finishEnded(): void {
    stopTicker()
    resetUtterance()
    h.onLevel(0)
    h.onState({ state: 'ended', progress: 1 })
  }

  function push(chunk: { pcm: Uint8Array; sampleRate: number; end: boolean }): void {
    try {
      const c = ensureContext()
      // The contract has no utterance id, so a chunk arriving after 'stop' starts a new
      // utterance. Main MUST stop forwarding chunks (incl. end:true) BEFORE sending 'stop'.
      if (!active) {
        // New utterance.
        const wantPause = pendingPause
        resetUtterance()
        active = true
        gain!.gain.value = masterGain()
        if (wantPause) {
          paused = true
          h.onLevel(0)
          h.onState({ state: 'paused', progress: lastProgress })
          void c.suspend().catch(fail)
        } else {
          if (c.state === 'suspended') void c.resume().catch(fail)
          startTicker()
        }
      }
      // Carry an odd trailing byte into the next chunk so samples stay aligned.
      let bytes = chunk.pcm
      if (carry !== undefined) {
        const joined = new Uint8Array(bytes.byteLength + 1)
        joined[0] = carry
        joined.set(bytes, 1)
        bytes = joined
        carry = undefined
      }
      if (bytes.byteLength & 1) {
        carry = bytes[bytes.byteLength - 1]
      }
      const samples = bytes.byteLength >> 1
      if (samples > 0) {
        const view = new DataView(bytes.buffer, bytes.byteOffset, samples * 2)
        const buf = c.createBuffer(1, samples, chunk.sampleRate)
        const data = buf.getChannelData(0)
        for (let i = 0; i < samples; i++) data[i] = view.getInt16(i * 2, true) / 32768
        const src = c.createBufferSource()
        src.buffer = buf
        src.connect(gain!)
        const start = Math.max(nextTime, c.currentTime + MIN_LEAD_SEC)
        nextTime = start + buf.duration
        scheduled.push({ start, dur: buf.duration })
        receivedSec += buf.duration
        sources.push(src)
        src.onended = () => {
          sources = sources.filter((s) => s !== src)
          src.disconnect()
          if (endFlag && sources.length === 0 && active) finishEnded()
        }
        src.start(start)
      }
      if (chunk.end) {
        endFlag = true
        if (sources.length === 0) finishEnded()
      }
    } catch (e) {
      fail(e)
    }
  }

  function control(c: 'pause' | 'resume' | 'stop'): void {
    try {
      if (!active) {
        // Pause before the first audio: remember it and apply on the first chunk.
        pendingPause = c === 'pause'
        return
      }
      if (c === 'pause') {
        if (paused || !ctx) return
        paused = true
        const p = progress()
        h.onLevel(0)
        h.onState({ state: 'paused', progress: p })
        void ctx.suspend().catch(fail)
      } else if (c === 'resume') {
        if (!paused || !ctx) return
        paused = false
        startTicker()
        lastEmit = performance.now()
        h.onState({ state: 'playing', progress: progress() })
        void ctx.resume().catch(fail)
      } else {
        const p = progress()
        resetUtterance()
        h.onLevel(0)
        h.onState({ state: 'stopped', progress: p })
      }
    } catch (e) {
      fail(e)
    }
  }

  return { push, control }
}
