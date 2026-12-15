// Lane A: the glass pill's canvas wave and state animation (ported from
// docs/designs/01-glass/overlays.js). One engine drives both pills; only the layout
// (`kind`) differs: the TTS pill has a progress bar and sits its bars a little higher.
// Input is real: `setLevel` (mic / player level 0..1) and `setProgress`. No simulation here.

export type WaveState =
  | 'hidden'
  | 'listening'
  | 'processing'
  | 'done'
  | 'error'
  | 'speaking'
  | 'paused'
  | 'finished'

export interface Wave {
  setState(s: WaveState): void
  /** Raw input level 0..1 (mic or player). */
  setLevel(level: number): void
  /** TTS only, 0..1. */
  setProgress(progress: number): void
  setAccent(accent: string): void
  /** Page zoom of the pill (pill scale), so the canvas stays sharp when the pill is resized. */
  setZoom(zoom: number): void
}

type Rgb = [number, number, number]

const clamp = (x: number, a = 0, b = 1): number => Math.min(b, Math.max(a, x))
const easeOut = (t: number): number => 1 - Math.pow(1 - t, 3)
const mixC = (a: Rgb, b: Rgb, t: number): Rgb => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
]
const rgba = (c: Rgb, a: number): string => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`

const probe = document.createElement('canvas').getContext('2d')
/** Any CSS colour -> rgb; falls back to grey for junk. */
function parseColor(v: string): Rgb {
  if (!probe) return [136, 136, 136]
  probe.fillStyle = '#888'
  probe.fillStyle = v
  const s = probe.fillStyle
  if (s[0] === '#') {
    return [
      parseInt(s.slice(1, 3), 16),
      parseInt(s.slice(3, 5), 16),
      parseInt(s.slice(5, 7), 16),
    ]
  }
  const n = s.match(/[\d.]+/g)
  return n ? [Number(n[0]), Number(n[1]), Number(n[2])] : [136, 136, 136]
}

interface Mix {
  amp: number
  bars: number
  swell: number
  check: number
  grey: number
  pause: number
  err: number
  run: number
}
const TARGETS: Record<WaveState, Mix> = {
  listening: { amp: 1, bars: 1, swell: 0, check: 0, grey: 0, pause: 0, err: 0, run: 1 },
  processing: { amp: 0, bars: 1, swell: 1, check: 0, grey: 0, pause: 0, err: 0, run: 1 },
  done: { amp: 0, bars: 0, swell: 0, check: 1, grey: 0, pause: 0, err: 0, run: 1 },
  speaking: { amp: 1, bars: 1, swell: 0, check: 0, grey: 0, pause: 0, err: 0, run: 1 },
  paused: { amp: 1, bars: 1, swell: 0, check: 0, grey: 1, pause: 1, err: 0, run: 0 },
  finished: { amp: 0, bars: 1, swell: 0, check: 0, grey: 0, pause: 0, err: 0, run: 1 },
  error: { amp: 0, bars: 0, swell: 0, check: 0, grey: 0, pause: 0, err: 1, run: 1 },
  hidden: { amp: 0, bars: 0, swell: 0, check: 0, grey: 0, pause: 0, err: 0, run: 1 },
}

const GREY: Rgb = [150, 156, 168]
const BAD: Rgb = [255, 107, 107]
const W = 260
const H = 64
const N = 44
const BW = 2.4
const X0 = 28
const X1 = 232
const HZ = 60 // level history: 60 samples/s, ~1 s
const HN = 64

/** Seconds a terminal state stays before the pill fades out. */
const FADE_AFTER: Partial<Record<WaveState, number>> = { done: 1.6, finished: 1.6, error: 3 }

export function createWave(pill: HTMLElement, canvas: HTMLCanvasElement, kind: 'stt' | 'tts'): Wave {
  const ctx = canvas.getContext('2d')
  const tts = kind === 'tts'
  const cy = tts ? 27 : 32
  const maxHalf = tts ? 17 : 22
  const reduceMQ = matchMedia('(prefers-reduced-motion: reduce)')

  const bars = new Float32Array(N)
  const hist = new Float32Array(HN)
  let hp = 0
  let hAcc = 0
  const m: Mix = { ...TARGETS.hidden }
  let state: WaveState = 'hidden'
  let tState = 0
  let tv = 0
  let tAbs = 0
  let level = 0
  let inLevel = 0
  let prog = 0
  let shownProg = 0
  let fade = 0
  let accent: Rgb = parseColor(tts ? '#ffb340' : '#5ea8ff')
  let color: Rgb = accent
  let dpr = 1
  let zoom = 1
  let last = performance.now()

  function resize(): void {
    dpr = Math.min(window.devicePixelRatio || 1, 3) * zoom
    canvas.width = Math.round(W * dpr)
    canvas.height = Math.round(H * dpr)
  }
  resize()
  window.addEventListener('resize', resize)

  function histAt(age: number): number {
    const f = hp - 1 - age * HZ
    const i = Math.floor(f)
    const t = f - i
    const a = hist[((i % HN) + HN) % HN] ?? 0
    const b = hist[(((i + 1) % HN) + HN) % HN] ?? 0
    return a + (b - a) * t
  }

  /** One animation step. Returns false when the pill is fully faded out (loop stops). */
  function tick(now: number): boolean {
    const dt = Math.min(0.05, (now - last) / 1000)
    last = now
    if (!ctx) return false
    const reduced = reduceMQ.matches
    tState += dt
    tAbs += dt

    const T = TARGETS[state]
    const k = reduced ? 40 : 8
    for (const key of ['amp', 'bars', 'swell', 'check', 'grey', 'pause', 'err'] as const) {
      const kk = key === 'amp' ? k * 0.75 : key === 'grey' ? k * 0.6 : k
      m[key] += (T[key] - m[key]) * (1 - Math.exp(-dt * kk))
    }
    m.run += (T.run - m.run) * (1 - Math.exp(-dt * (reduced ? 40 : 4.5))) // soft freeze / restart
    tv += dt * m.run
    color = mixC(color, accent, 1 - Math.exp(-dt * 10)) // live recolour, eased

    if (tts) shownProg += (prog - shownProg) * (1 - Math.exp(-dt * 8))

    // smoothed level (fast attack, slow release); sqrt lifts quiet speech
    const target = Math.sqrt(clamp(inLevel))
    if (state !== 'paused') level += (target - level) * (1 - Math.exp(-dt * (target > level ? 20 : 7)))
    const shown = reduced ? clamp(level * 0.6 + 0.2) : level
    hAcc += dt * m.run
    while (hAcc >= 1 / HZ) {
      hAcc -= 1 / HZ
      hist[hp % HN] = level
      hp++
    }

    // fade after a terminal state; hidden fades straight out
    const after = FADE_AFTER[state]
    const fadeTo = state === 'hidden' || (after !== undefined && tState > after) ? 0 : 1
    fade += (fadeTo - fade) * (1 - Math.exp(-dt * (fadeTo === 0 ? 3.2 : 14)))
    pill.style.opacity = fade.toFixed(3)
    pill.style.transform = `scale(${(1 - (1 - fade) * 0.05).toFixed(4)})`
    if (fade < 0.004 && fadeTo === 0) {
      pill.style.visibility = 'hidden'
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, W, H)
      return false
    }
    pill.style.visibility = 'visible'

    // bars: energy travels outward from the centre, with a gentle idle breath in silence
    const sw1 = reduced ? 0.5 : ((tAbs * 0.5) % 1.5) - 0.25
    const sw2 = reduced ? 0.5 : ((tAbs * 0.5 + 0.75) % 1.5) - 0.25
    for (let i = 0; i < N; i++) {
      const s = i / (N - 1)
      const u = Math.abs(s * 2 - 1)
      const w = Math.exp(-u * u * 2.2)
      const lv = reduced ? shown : histAt(u * 0.2)
      const n =
        0.5 + 0.5 * (0.6 * Math.sin(tv * (4.6 + (i % 7) * 0.7) + i * 1.7) + 0.4 * Math.sin(tv * 2.1 - i * 0.55))
      let raw = lv * (0.2 + 0.8 * w) * (0.62 + 0.38 * n)
      raw += 0.05 * (0.5 + 0.5 * Math.sin(tv * 1.5 - u * 3.4)) * (1 - clamp(lv * 3))
      const g1 = Math.exp(-Math.pow((s - sw1) / 0.1, 2))
      const g2 = Math.exp(-Math.pow((s - sw2) / 0.1, 2)) * 0.55
      const swell = m.swell * (g1 + g2) * (reduced ? 0.3 : 1)
      const tgt = raw * m.amp + swell * 0.42
      const cur = bars[i] ?? 0
      bars[i] = cur + (tgt - cur) * (1 - Math.exp(-dt * (tgt > cur ? 26 : 9)))
    }

    // ---------- draw ----------
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, W, H)
    const col = mixC(mixC(color, GREY, m.grey), BAD, m.err)
    const light = mixC(col, [255, 255, 255], 0.5)
    const energy = clamp(shown * m.amp * m.bars * 1.1 + m.swell * 0.5)

    if (energy > 0.01) {
      const ax = m.swell > 0.05 ? clamp(sw1 + 0.125, 0, 1) * (X1 - X0) + X0 : W / 2
      const g = ctx.createRadialGradient(ax, cy, 0, ax, cy, 96)
      g.addColorStop(0, rgba(col, 0.2 * energy))
      g.addColorStop(1, rgba(col, 0))
      ctx.fillStyle = g
      ctx.fillRect(0, 0, W, H)
    }

    if (m.bars > 0.01) {
      const g = ctx.createLinearGradient(0, cy - maxHalf, 0, cy + maxHalf)
      g.addColorStop(0, rgba(light, m.bars))
      g.addColorStop(0.5, rgba(col, m.bars))
      g.addColorStop(1, rgba(mixC(col, light, 0.35), m.bars))
      ctx.fillStyle = g
      ctx.shadowColor = rgba(col, (0.12 + 0.22 * energy) * m.bars)
      ctx.shadowBlur = 2 + 3 * energy
      const pitch = (X1 - X0) / (N - 1)
      ctx.beginPath()
      for (let i = 0; i < N; i++) {
        const h = Math.min(BW / 2 + (bars[i] ?? 0) * maxHalf * 2.1, maxHalf)
        ctx.roundRect(X0 + i * pitch - BW / 2, cy - h, BW, h * 2, BW / 2)
      }
      ctx.fill()
      ctx.shadowBlur = 0
    }

    // check mark with a soft ripple
    if (m.check > 0.01) {
      const p = state === 'done' ? easeOut(clamp((tState - 0.12) / 0.55)) : 1
      const pts: [number, number][] = [
        [W / 2 - 13, cy + 1],
        [W / 2 - 4, cy + 10],
        [W / 2 + 14, cy - 10],
      ]
      const l1 = Math.hypot(9, 9)
      const l2 = Math.hypot(18, 20)
      const d = (reduced ? 1 : p) * (l1 + l2)
      ctx.lineWidth = 3.4
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.strokeStyle = rgba(col, m.check)
      ctx.shadowColor = rgba(col, 0.6)
      ctx.shadowBlur = 10
      ctx.beginPath()
      ctx.moveTo(pts[0]![0], pts[0]![1])
      if (d <= l1) {
        const f = d / l1
        ctx.lineTo(pts[0]![0] + 9 * f, pts[0]![1] + 9 * f)
      } else {
        const f = (d - l1) / l2
        ctx.lineTo(pts[1]![0], pts[1]![1])
        ctx.lineTo(pts[1]![0] + 18 * f, pts[1]![1] - 20 * f)
      }
      ctx.stroke()
      ctx.shadowBlur = 0
      if (!reduced && state === 'done') {
        const r = easeOut(clamp((tState - 0.3) / 0.9))
        if (r > 0 && r < 1) {
          ctx.lineWidth = 1.2
          ctx.strokeStyle = rgba(col, 0.35 * (1 - r))
          ctx.beginPath()
          ctx.arc(W / 2, cy, 12 + 34 * r, 0, 6.2832)
          ctx.stroke()
        }
      }
    }

    // error mark: "!" in the warning colour
    if (m.err > 0.01) {
      ctx.fillStyle = rgba(col, m.err)
      ctx.shadowColor = rgba(col, 0.6 * m.err)
      ctx.shadowBlur = 10
      ctx.beginPath()
      ctx.roundRect(W / 2 - 2, cy - 15, 4, 19, 2)
      ctx.roundRect(W / 2 - 2.2, cy + 8, 4.4, 4.4, 2.2)
      ctx.fill()
      ctx.shadowBlur = 0
    }

    // pause icon
    if (m.pause > 0.01) {
      ctx.fillStyle = rgba([14, 16, 22], 0.55 * m.pause)
      ctx.beginPath()
      ctx.arc(W / 2, cy, 15 * (0.85 + 0.15 * m.pause), 0, 6.2832)
      ctx.fill()
      ctx.strokeStyle = rgba([255, 255, 255], 0.18 * m.pause)
      ctx.lineWidth = 1
      ctx.stroke()
      ctx.fillStyle = rgba([235, 238, 245], m.pause)
      ctx.beginPath()
      ctx.roundRect(W / 2 - 6, cy - 7, 4, 14, 1.6)
      ctx.roundRect(W / 2 + 2, cy - 7, 4, 14, 1.6)
      ctx.fill()
    }

    // text-remaining progress bar (TTS)
    if (tts) {
      const y = 51
      const h = 3.4
      const w = X1 - X0
      ctx.fillStyle = 'rgba(255,255,255,.14)'
      ctx.beginPath()
      ctx.roundRect(X0, y, w, h, h / 2)
      ctx.fill()
      const fw = Math.max(h, w * shownProg)
      const g = ctx.createLinearGradient(X0, 0, X0 + w, 0)
      g.addColorStop(0, rgba(mixC(col, [255, 255, 255], 0.25), 1))
      g.addColorStop(1, rgba(col, 1))
      ctx.fillStyle = g
      ctx.shadowColor = rgba(col, 0.5)
      ctx.shadowBlur = 6
      ctx.beginPath()
      ctx.roundRect(X0, y, fw, h, h / 2)
      ctx.fill()
      ctx.shadowBlur = 0
      if (state === 'finished' && !reduced) {
        const sp = clamp(tState / 1.0)
        if (sp < 1) {
          const sxp = X0 + w * easeOut(sp)
          const gg = ctx.createRadialGradient(sxp, y + h / 2, 0, sxp, y + h / 2, 26)
          gg.addColorStop(0, rgba([255, 255, 255], 0.6 * (1 - sp)))
          gg.addColorStop(1, rgba([255, 255, 255], 0))
          ctx.fillStyle = gg
          ctx.fillRect(sxp - 26, y - 10, 52, 24)
        }
      }
    }
    return true
  }

  // The loop only runs while the pill is visible; setState restarts it.
  let running = false
  function frame(now: number): void {
    if (tick(now)) requestAnimationFrame(frame)
    else running = false
  }
  function start(): void {
    if (running) return
    running = true
    last = performance.now()
    requestAnimationFrame(frame)
  }

  return {
    setZoom(z) {
      if (z === zoom) return
      zoom = z
      resize()
    },
    setState(s) {
      if (s === state) return
      if (s !== 'hidden') start()
      if (s === 'hidden') {
        // stay hidden until the next real state; the window itself is hidden by main
        inLevel = 0
      } else if (state === 'hidden') {
        // coming from hidden: restart cleanly, no stale bars
        bars.fill(0)
        hist.fill(0)
        level = 0
        if (tts) {
          prog = 0
          shownProg = 0
        }
      }
      state = s
      tState = 0
      if (tts && s === 'finished') prog = 1
      if (s === 'processing' || s === 'done' || s === 'error') inLevel = 0
    },
    setLevel(l) {
      inLevel = Number.isFinite(l) ? l : 0
    },
    setProgress(p) {
      if (tts && state !== 'finished') prog = clamp(p)
    },
    setAccent(a) {
      accent = parseColor(a)
    },
  }
}
