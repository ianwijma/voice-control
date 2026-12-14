// Lane A: the shared glass pill: DOM, canvas wave, drag-to-move, a11y label.
// Used by overlay-stt/ui.ts and overlay-tts/ui.ts. Never imports window.vc.
import { createWave, type Wave, type WaveState } from './wave'

export interface Pill {
  wave: Wave
  /** Set the state and the screen-reader label. */
  setState(s: WaveState, message?: string): void
  /** Level from the mic / player; ignored while a dev-demo feed is active. */
  setLevel(level: number): void
  /** Progress from the player; ignored while a dev-demo feed is active. */
  setProgress(progress: number): void
  /** Called for a click that was not a drag. */
  onClick(cb: () => void): void
}

const LABELS: Record<WaveState, string> = {
  hidden: '',
  listening: 'Listening',
  processing: 'Processing',
  done: 'Done',
  error: 'Error',
  speaking: 'Speaking. Click to pause',
  paused: 'Paused. Click to resume',
  finished: 'Finished',
}

/** Pixels the pointer must travel before a press counts as a drag, not a click. */
const DRAG_THRESHOLD = 4
/** The dev "demo states" task pushes levels through the `vc-demo` window event. */
const DEMO_HOLD_MS = 400

export function createPill(root: HTMLElement, kind: 'stt' | 'tts'): Pill {
  const pill = document.createElement('div')
  pill.className = `pill pill-${kind}`
  pill.setAttribute('role', 'status')
  pill.style.visibility = 'hidden'
  const canvas = document.createElement('canvas')
  canvas.setAttribute('aria-hidden', 'true')
  pill.append(canvas)
  root.append(pill)

  const wave = createWave(pill, canvas, kind)
  let clickCb: (() => void) | null = null

  // ---- drag: moves the whole (frameless) window; a press without movement is a click
  pill.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return
    const sx = e.screenX
    const sy = e.screenY
    const wx = window.screenX
    const wy = window.screenY
    let dragging = false
    pill.setPointerCapture(e.pointerId)
    e.preventDefault()
    const move = (ev: PointerEvent): void => {
      const dx = ev.screenX - sx
      const dy = ev.screenY - sy
      if (!dragging && Math.hypot(dx, dy) < DRAG_THRESHOLD) return
      if (!dragging) {
        dragging = true
        pill.classList.add('dragging')
      }
      window.moveTo(Math.round(wx + dx), Math.round(wy + dy))
    }
    const end = (ev: PointerEvent): void => {
      pill.removeEventListener('pointermove', move)
      pill.removeEventListener('pointerup', end)
      pill.removeEventListener('pointercancel', end)
      pill.classList.remove('dragging')
      if (!dragging && ev.type === 'pointerup') clickCb?.()
    }
    pill.addEventListener('pointermove', move)
    pill.addEventListener('pointerup', end)
    pill.addEventListener('pointercancel', end)
  })

  let demoUntil = 0
  window.addEventListener('vc-demo', (e) => {
    const d = (e as CustomEvent<{ level: number; progress: number }>).detail
    demoUntil = performance.now() + DEMO_HOLD_MS
    wave.setLevel(d.level)
    wave.setProgress(d.progress)
  })
  const live = (): boolean => performance.now() > demoUntil

  return {
    wave,
    setState(s, message) {
      wave.setState(s)
      const label = LABELS[s]
      pill.setAttribute('aria-label', message && label ? `${label}: ${message}` : label)
      if (message) pill.title = message
      else pill.removeAttribute('title')
    },
    setLevel(level) {
      if (live()) wave.setLevel(level)
    },
    setProgress(progress) {
      if (live()) wave.setProgress(progress)
    },
    onClick(cb) {
      clickCb = cb
    },
  }
}
