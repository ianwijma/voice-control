// Lane A: overlay demo dev task. Run: pnpm task overlay-demo
// Cycles every state on both pills (STT and TTS) at the same time, feeding a simulated
// voice level into the overlays through the `vc-demo` window event (there is no mic or
// player in this task). Set VC_DEMO_CAPTURE=<dir> to also save a PNG of each state.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { SttOverlayState, TtsOverlayState, WindowId } from '../../shared/contracts'
import type { DevTask } from './types'

type OverlayId = 'stt-overlay' | 'tts-overlay'

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** Wait this long into a state before saving its screenshot. */
const CAPTURE_AT_MS = 1200

export default (async (ctx) => {
  const captureDir = process.env['VC_DEMO_CAPTURE']
  if (captureDir) mkdirSync(captureDir, { recursive: true })

  const stt = (state: SttOverlayState['state'], message?: string): SttOverlayState => ({
    state,
    level: 0,
    ...(message ? { message } : {}),
  })
  const tts = (state: TtsOverlayState['state'], message?: string): TtsOverlayState => ({
    state,
    level: 0,
    progress: 0,
    ...(message ? { message } : {}),
  })

  // Simulated voice: syllable-like pulses with pauses, plus a slowly rising progress.
  let voiceOn = true
  let progress = 0
  const t0 = Date.now()
  const feed = setInterval(() => {
    const t = (Date.now() - t0) / 1000
    const phrase = 0.5 + 0.5 * Math.sin(t * 1.1)
    const syl = 0.5 + 0.5 * Math.sin(t * 27)
    const level = voiceOn ? phrase * (0.25 + 0.75 * syl) : 0
    for (const id of ['stt-overlay', 'tts-overlay'] as const) {
      const win = ctx.windows[id]
      if (win.isDestroyed()) continue
      void win.webContents.executeJavaScript(
        `window.dispatchEvent(new CustomEvent('vc-demo',{detail:{level:${level.toFixed(3)},progress:${progress.toFixed(3)}}}))`,
      )
    }
  }, 33)

  const shot = async (id: OverlayId, name: string): Promise<void> => {
    if (!captureDir) return
    const img = await ctx.windows[id as WindowId].webContents.capturePage()
    writeFileSync(join(captureDir, `${id}-${name}.png`), img.toPNG())
  }

  const step = async (
    id: OverlayId,
    name: string,
    payload: SttOverlayState | TtsOverlayState,
    dwell: number,
  ): Promise<void> => {
    ctx.log(`${id}: ${name}`)
    if (id === 'stt-overlay') ctx.send(id, 'stt:state', payload as SttOverlayState)
    else ctx.send(id, 'tts:state', payload as TtsOverlayState)
    await sleep(Math.min(CAPTURE_AT_MS, dwell))
    await shot(id, name)
    await sleep(Math.max(0, dwell - CAPTURE_AT_MS))
  }

  ctx.showOverlay('stt-overlay')
  ctx.showOverlay('tts-overlay')
  await sleep(1000)

  const sttRun = async (): Promise<void> => {
    await step('stt-overlay', 'listening', stt('listening'), 3500)
    voiceOn = true
    await step('stt-overlay', 'processing', stt('processing'), 2400)
    await step('stt-overlay', 'done', stt('done'), 2800)
    await step('stt-overlay', 'error', stt('error', 'Microphone not available'), 2400)
    await step('stt-overlay', 'hidden', stt('hidden'), 800)
  }
  const ttsRun = async (): Promise<void> => {
    progress = 0.12
    await step('tts-overlay', 'speaking', tts('speaking'), 3000)
    progress = 0.45
    await step('tts-overlay', 'paused', tts('paused'), 2400)
    progress = 0.6
    await step('tts-overlay', 'resumed', tts('speaking'), 1800)
    progress = 1
    await step('tts-overlay', 'finished', tts('finished'), 2800)
    progress = 0
    await step('tts-overlay', 'error', tts('error', 'Voice request failed'), 2400)
    await step('tts-overlay', 'hidden', tts('hidden'), 800)
  }
  await Promise.all([sttRun(), ttsRun()])

  clearInterval(feed)
  ctx.windows['stt-overlay'].hide()
  ctx.windows['tts-overlay'].hide()
  ctx.log('overlay-demo: all states shown on both pills')
}) satisfies DevTask
