// Lane A: the shared glass pill: DOM, canvas wave, drag-to-move, a11y label.
// Used by overlay-stt/ui.ts and overlay-tts/ui.ts. Never imports window.vc.
import { OVERLAY_WIDTH, PILL_SCALE_MAX, PILL_SCALE_MIN, clampPillScale } from '../../shared/overlay-size'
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
  /** Called while the user scrolls on the pill, with the new pill scale. Main resizes the window. */
  onScale(cb: (scale: number) => void): void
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
/** Scroll speed: the scale changes by e^(-deltaY * this) (about 14 % per mouse-wheel notch of 100 px). */
const WHEEL_ZOOM = 0.0015
/** After this long without scrolling, the next scroll starts again from the window's real size. */
const WHEEL_IDLE_MS = 400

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

  // ---- scroll: up = larger, down = smaller. Main resizes the window (kept centred) and
  // the page zooms to fill it, so both overlays and every scale stay in step.
  let scaleCb: ((scale: number) => void) | null = null
  let size = { w: window.innerWidth, h: window.innerHeight }
  let target = window.innerWidth / OVERLAY_WIDTH
  let lastWheel = 0
  pill.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      if (cleanup) return // not while dragging
      const now = performance.now()
      if (now - lastWheel > WHEEL_IDLE_MS) target = window.innerWidth / OVERLAY_WIDTH
      lastWheel = now
      // Raw deltas, unrounded, so small trackpad steps add up.
      const dy = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 33 : e.deltaY
      target = Math.min(PILL_SCALE_MAX, Math.max(PILL_SCALE_MIN, target * Math.exp(-dy * WHEEL_ZOOM)))
      scaleCb?.(clampPillScale(target))
    },
    { passive: false },
  )
  const fit = (): void => {
    const zoom = window.innerWidth / OVERLAY_WIDTH
    root.style.zoom = String(zoom)
    wave.setZoom(zoom)
    // Main kept the centre: move the double-click home (and the last drag position) with it.
    const dx = Math.round((size.w - window.innerWidth) / 2)
    const dy = Math.round((size.h - window.innerHeight) / 2)
    if (home) home = { x: home.x + dx, y: home.y + dy }
    if (placed) placed = { x: placed.x + dx, y: placed.y + dy }
    size = { w: window.innerWidth, h: window.innerHeight }
  }
  fit()
  window.addEventListener('resize', fit)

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
    onScale(cb) {
      scaleCb = cb
    },
  }
}
