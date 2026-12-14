// Lane A: overlay demo dev task. Run: pnpm task overlay-demo
// Cycles every state on both pills (STT and TTS) at the same time, feeding a simulated
// voice level into the overlays through the `vc-demo` window event (pages are reloaded
// with ?vc-demo=1 so they ignore the mic / player; there is no real audio in this task). Set VC_DEMO_CAPTURE=<dir> to also save a PNG of each state.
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
  let progress = 0
  const t0 = Date.now()
  const feed = setInterval(() => {
    const t = (Date.now() - t0) / 1000
    const phrase = 0.75 + 0.25 * Math.sin(t * 1.1)
    const syl = 0.5 + 0.5 * Math.sin(t * 27)
    const level = phrase * (0.4 + 0.6 * syl)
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

  // Reload both pages in demo mode (?vc-demo=1): the UI then takes the simulated level
  // from the feed above instead of the mic / player. Production windows never get it.
  // Afterwards (`demo = false`) they go back to their normal pages.
  const reloadAll = async (demo: boolean): Promise<void> => {
    for (const id of ['stt-overlay', 'tts-overlay'] as const) {
      const wc = ctx.windows[id].webContents
      // The window's first page may still be loading (no URL yet): let it finish first.
      if (wc.isLoading() || !wc.getURL()) {
        await new Promise<void>((r) => wc.once('did-finish-load', () => r()))
      }
      const loaded = new Promise<void>((r) => wc.once('did-finish-load', () => r()))
      void wc.loadURL(`${wc.getURL().split('?')[0]}${demo ? '?vc-demo=1' : ''}`)
      await loaded
    }
  }

  const sttRun = async (): Promise<void> => {
    await step('stt-overlay', 'listening', stt('listening'), 3500)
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
  try {
    await reloadAll(true)
    ctx.showOverlay('stt-overlay')
    ctx.showOverlay('tts-overlay')
    await sleep(1000)
    await Promise.all([sttRun(), ttsRun()])
    ctx.log('overlay-demo: all states shown on both pills')
  } finally {
    clearInterval(feed)
    for (const id of ['stt-overlay', 'tts-overlay'] as const) ctx.windows[id].hide()
    if (!ctx.windows['stt-overlay'].isDestroyed()) await reloadAll(false)
    ctx.log(
      `overlay-demo: overlays back on their normal pages (${ctx.windows['stt-overlay'].webContents.getURL().split('/').slice(-2).join('/')})`,
    )
  }
}) satisfies DevTask
