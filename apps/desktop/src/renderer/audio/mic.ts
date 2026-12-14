// Lane D: microphone capture (16 kHz s16le mono) via getUserMedia + AudioWorklet.
// CSP (overlay index.html: default-src 'self') blocks blob:/data: worklets, so the
// worklet is its own file (mic-worklet.ts) loaded through a Vite URL import.
import { MIC_SAMPLE_RATE } from '../../shared/contracts'
import type { StartMic } from '../boot/types'
import workletUrl from './mic-worklet.ts?worker&url'

interface MicStats {
  chunks: number
  bytes: number
  levelCount: number
  levelMin: number
  levelMax: number
}

const FLUSH_TIMEOUT_MS = 500

function levelFromRms(rms: number): number {
  const db = 20 * Math.log10(Math.max(rms, 1e-9))
  return Math.min(1, Math.max(0, (db + 60) / 60))
}

export const startMic: StartMic = async (h) => {
  // Read by the dictation dev task.
  const stats: MicStats = { chunks: 0, bytes: 0, levelCount: 0, levelMin: 1, levelMax: 0 }
  ;(globalThis as unknown as { __vcMicStats: MicStats }).__vcMicStats = stats

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: false, noiseSuppression: true, autoGainControl: true },
  })
  let ctx: AudioContext | null = null
  let source: MediaStreamAudioSourceNode | null = null
  let node: AudioWorkletNode | null = null
  const release = (): void => {
    node?.disconnect()
    source?.disconnect()
    for (const t of stream.getTracks()) t.stop()
    if (ctx !== null && ctx.state !== 'closed') void ctx.close().catch(() => {})
  }

  try {
    ctx = new AudioContext({ sampleRate: MIC_SAMPLE_RATE })
    await ctx.audioWorklet.addModule(workletUrl)
    source = ctx.createMediaStreamSource(stream)
    node = new AudioWorkletNode(ctx, 'mic-processor', { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 1 })
  } catch (e) {
    release()
    throw e instanceof Error ? e : new Error(String(e))
  }

  let stopped = false
  let onFlushed: (() => void) | null = null
  node.port.onmessage = (ev: MessageEvent) => {
    const data = ev.data as unknown
    if (data === 'flushed') {
      onFlushed?.()
      return
    }
    if (stopped) return
    const { pcm, rms } = data as { pcm: ArrayBuffer; rms: number }
    const level = levelFromRms(rms)
    stats.chunks++
    stats.bytes += pcm.byteLength
    stats.levelCount++
    stats.levelMin = Math.min(stats.levelMin, level)
    stats.levelMax = Math.max(stats.levelMax, level)
    h.onChunk(new Uint8Array(pcm))
    h.onLevel(level)
  }
  node.onprocessorerror = () => h.onError(new Error('Microphone processing failed'))
  ctx.onstatechange = () => {
    if (!stopped && ctx?.state === 'closed') h.onError(new Error('Audio context closed'))
  }
  for (const track of stream.getAudioTracks()) {
    track.onended = () => {
      if (!stopped) h.onError(new Error('Microphone disconnected'))
    }
  }
  source.connect(node)

  return {
    async stop() {
      if (stopped) return
      const n = node as AudioWorkletNode
      await new Promise<void>((resolve) => {
        const finish = (): void => {
          clearTimeout(timer)
          onFlushed = null
          stopped = true // no chunk goes out after this, even after a flush timeout
          resolve()
        }
        const timer = setTimeout(finish, FLUSH_TIMEOUT_MS)
        onFlushed = finish
        n.port.postMessage('flush')
      })
      release()
    },
  }
}
