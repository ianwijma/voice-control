// Lane A: the shared glass pill: DOM, canvas wave, drag-to-move, a11y label.
// Used by overlay-stt/ui.ts and overlay-tts/ui.ts. Never imports window.vc.
import { createWave, type Wave, type WaveState } from './wave'

export interface Pill {
  wave: Wave
  /** Set the state and the screen-reader label. */
  setState(s: WaveState, message?: string): void
  /** Level from the mic / player; ignored in dev-demo mode. */
  setLevel(level: number): void
  /** Progress from the player; ignored in dev-demo mode. */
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
/** A single click acts after this delay unless a second click turns it into a double-click. */
const DOUBLE_CLICK_MS = 250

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
  // `home`: where the window was before the user first moved it; `placed`: where the last
  // drag left it. If the window is somewhere else at the next drag, someone else moved it
  // (e.g. main), so that position becomes the new home.
  let home: { x: number; y: number } | null = null
  let placed: { x: number; y: number } | null = null
  let clickTimer: ReturnType<typeof setTimeout> | null = null
  let cleanup: (() => void) | null = null
  pill.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return
    cleanup?.() // a previous press that never got its up/cancel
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
        if (!home || !placed || placed.x !== wx || placed.y !== wy) home = { x: wx, y: wy }
      }
      placed = { x: Math.round(wx + dx), y: Math.round(wy + dy) }
      window.moveTo(placed.x, placed.y)
    }
    // pointerup = click if not dragged; cancel / lost capture (window hidden mid-drag) = just clean up
    const up = (): void => {
      const wasDrag = dragging
      cleanup?.()
      if (wasDrag) return
      // A click waits briefly so the second click of a double-click can cancel it.
      if (clickTimer) {
        clearTimeout(clickTimer)
        clickTimer = null
        return
      }
      clickTimer = setTimeout(() => {
        clickTimer = null
        clickCb?.()
      }, DOUBLE_CLICK_MS)
    }
    cleanup = (): void => {
      pill.removeEventListener('pointermove', move)
      pill.removeEventListener('pointerup', up)
      pill.removeEventListener('pointercancel', cleanup!)
      pill.removeEventListener('lostpointercapture', cleanup!)
      pill.classList.remove('dragging')
      cleanup = null
    }
    pill.addEventListener('pointermove', move)
    pill.addEventListener('pointerup', up)
    pill.addEventListener('pointercancel', cleanup)
    pill.addEventListener('lostpointercapture', cleanup)
  })
  // double-click puts the pill back where it started
  pill.addEventListener('dblclick', () => {
    if (home) window.moveTo(home.x, home.y)
    home = null
    placed = null
  })

  // Dev only: `pnpm task overlay-demo` reloads the page with ?vc-demo=1 and feeds a
  // simulated level / progress through the `vc-demo` window event. Real mic / player
  // input is ignored in that mode. Normal windows never carry the query.
  const demo = new URLSearchParams(location.search).has('vc-demo')
  if (demo) {
    window.addEventListener('vc-demo', (e) => {
      const d = (e as CustomEvent<{ level: number; progress: number }>).detail
      wave.setLevel(d.level)
      wave.setProgress(d.progress)
    })
  }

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
      if (!demo) wave.setLevel(level)
    },
    setProgress(progress) {
      if (!demo) wave.setProgress(progress)
    },
    onClick(cb) {
      clickCb = cb
    },
  }
}
