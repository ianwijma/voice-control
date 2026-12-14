/* Glass overlays: canvas speech wave driven by a simulated voice signal. No audio, no microphone. */
(() => {
  'use strict';
  const reduceMQ = matchMedia('(prefers-reduced-motion: reduce)');
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const rand = (a, b) => a + Math.random() * (b - a);
  const easeOut = t => 1 - Math.pow(1 - t, 3);
  const mixC = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;

  const probe = document.createElement('canvas').getContext('2d');
  function readColor(name) {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888';
    probe.fillStyle = '#000'; probe.fillStyle = v;
    const s = probe.fillStyle;
    if (s[0] === '#') return [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
    return s.match(/[\d.]+/g).slice(0, 3).map(Number);
  }

  /* Simulated voice: phrases of syllables with pauses between, slow stress contour,
     plus a little consonant jitter. Returns a smoothed 0..1 level. */
  class Voice {
    constructor(kind) {
      this.kind = kind; this.t = 0; this.on = true; this.left = 1.6; this.level = 0;
      this.target = .8; this.f = 4.6; this.ph = rand(0, 9); this.jit = 1; this.jitT = 1;
    }
    step(dt, run) {
      const d = dt * run;
      if (d <= 0) return this.level;
      this.t += d; this.left -= d;
      if (this.left <= 0) {
        this.on = !this.on;
        if (this.on) { this.left = rand(1.0, 2.8); this.target = rand(.55, 1); this.f = rand(3.4, 5.6); }
        else this.left = this.kind === 'tts' ? rand(.18, .5) : rand(.4, 1.0);
      }
      if (Math.random() < d * 14) this.jitT = rand(.82, 1.12);
      this.jit += (this.jitT - this.jit) * (1 - Math.exp(-d * 18));
      let tgt = 0;
      if (this.on) {
        const stress = .75 + .25 * Math.sin(this.t * .9 + this.ph);
        const syl = .5 + .5 * Math.sin(this.t * this.f * 6.283 + this.ph + Math.sin(this.t * 1.3) * 1.6);
        tgt = this.target * stress * this.jit * (.22 + .78 * Math.pow(syl, .8));
      }
      const k = (tgt > this.level ? 20 : 7) * d;
      this.level += (tgt - this.level) * (1 - Math.exp(-k));
      return this.level;
    }
  }

  const TARGETS = {
    listening:  { amp: 1, bars: 1, swell: 0, check: 0, grey: 0, run: 1, pause: 0 },
    processing: { amp: 0, bars: 1, swell: 1, check: 0, grey: 0, run: 1, pause: 0 },
    done:       { amp: 0, bars: 0, swell: 0, check: 1, grey: 0, run: 1, pause: 0 },
    speaking:   { amp: 1, bars: 1, swell: 0, check: 0, grey: 0, run: 1, pause: 0 },
    paused:     { amp: 1, bars: 1, swell: 0, check: 0, grey: 1, run: 0, pause: 1 },
    finished:   { amp: 0, bars: 1, swell: 0, check: 0, grey: 0, run: 1, pause: 0 },
  };
  const GREY = [150, 156, 168];
  const HZ = 60, HN = 64;   // level history: 60 samples/s, ~1 s

  function Overlay({ pill, stage, canvas, kind, accent, buttons, initial, onFrame }) {
    const ctx = canvas.getContext('2d');
    const W = 260, H = 64, N = 44, BW = 2.6, X0 = 28, X1 = 232;
    const tts = kind === 'tts';
    const cy = tts ? 27 : 32, maxHalf = tts ? 17 : 22;
    const voice = new Voice(kind);
    const bars = new Float32Array(N);
    const hist = new Float32Array(HN); let hp = 0, hAcc = 0;
    const m = { amp: 1, bars: 1, swell: 0, check: 0, grey: 0, run: 1, pause: 0 };
    let state = initial, tState = 0, prog = tts ? .32 : 0, shownProg = prog, fade = 1, visible = true;
    let col0 = readColor(accent), colorAge = 0, tv = 0, tAbs = 0, dpr = 1, last = performance.now();

    function setState(s) {
      state = s; tState = 0;
      if (tts && s === 'speaking' && prog >= 1) { prog = 0; shownProg = 0; }
      if (tts && s === 'finished') prog = 1;
      buttons.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.s === s)));
    }
    buttons.forEach(b => b.addEventListener('click', () => setState(b.dataset.s)));

    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, 3);
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    }
    resize();
    window.addEventListener('resize', resize);
    new IntersectionObserver(e => { visible = e[0].isIntersecting; }).observe(pill);

    /* ---- drag from any point, anywhere on the backdrop ---- */
    let ox = 0, oy = 0, sx = 0, sy = 0, dragging = false;
    const place = () => { pill.style.translate = `${ox}px ${oy}px`; };
    pill.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      dragging = true; pill.setPointerCapture(e.pointerId); pill.classList.add('dragging');
      sx = e.clientX - ox; sy = e.clientY - oy; e.preventDefault();
    });
    pill.addEventListener('pointermove', e => {
      if (!dragging) return;
      const r = stage.getBoundingClientRect();
      const mx = (r.width - pill.offsetWidth) / 2, my = (r.height - pill.offsetHeight) / 2;
      ox = clamp(e.clientX - sx, -mx, mx); oy = clamp(e.clientY - sy, -my, my); place();
    });
    const end = () => { dragging = false; pill.classList.remove('dragging'); };
    pill.addEventListener('pointerup', end);
    pill.addEventListener('pointercancel', end);
    pill.addEventListener('dblclick', () => { ox = oy = 0; place(); });

    let color = col0;
    function histAt(age) {                       // level `age` seconds ago, interpolated
      const f = hp - 1 - age * HZ, i = Math.floor(f), t = f - i;
      const a = hist[((i % HN) + HN) % HN], b = hist[(((i + 1) % HN) + HN) % HN];
      return a + (b - a) * t;
    }

    function frame(now) {
      requestAnimationFrame(frame);
      const dt = Math.min(.05, (now - last) / 1000); last = now;
      if (!visible) return;
      const reduced = reduceMQ.matches;
      tState += dt; tAbs += dt;
      if ((colorAge -= dt) < 0) { col0 = readColor(accent); colorAge = .08; }
      color = mixC(color, col0, 1 - Math.exp(-dt * 10));          // live recolour, eased

      const T = TARGETS[state];
      const k = reduced ? 40 : 8;
      for (const key of ['amp', 'bars', 'swell', 'check', 'grey', 'pause']) {
        const kk = key === 'amp' ? k * .75 : key === 'grey' ? k * .6 : k;
        m[key] += (T[key] - m[key]) * (1 - Math.exp(-dt * kk));
      }
      m.run += (T.run - m.run) * (1 - Math.exp(-dt * (reduced ? 40 : 4.5)));   // soft freeze / restart
      tv += dt * m.run;

      if (tts) {
        if (state === 'speaking') { prog = Math.min(1, prog + dt * m.run / 38); if (prog >= 1) setState('finished'); }
        shownProg += (prog - shownProg) * (1 - Math.exp(-dt * 8));
      }

      // voice level and its history (history only advances in "voice time", so pause freezes it)
      const level = reduced ? .5 + .12 * Math.sin(tAbs * .7) : voice.step(dt, m.run);
      hAcc += dt * m.run;
      while (hAcc >= 1 / HZ) { hAcc -= 1 / HZ; hist[hp % HN] = level; hp++; }

      // bars: energy travels outward from the centre, with a gentle idle breath in silence
      const sw1 = reduced ? .5 : ((tAbs * .5) % 1.5) - .25, sw2 = reduced ? .5 : ((tAbs * .5 + .75) % 1.5) - .25;
      for (let i = 0; i < N; i++) {
        const s = i / (N - 1), u = Math.abs(s * 2 - 1);
        const w = Math.exp(-u * u * 2.2);
        const lv = reduced ? level : histAt(u * .2);
        const n = .5 + .5 * (.6 * Math.sin(tv * (4.6 + (i % 7) * .7) + i * 1.7) + .4 * Math.sin(tv * 2.1 - i * .55));
        let raw = lv * (.2 + .8 * w) * (.62 + .38 * n);
        raw += .05 * (.5 + .5 * Math.sin(tv * 1.5 - u * 3.4)) * (1 - clamp(lv * 3));   // idle breathing
        const g1 = Math.exp(-Math.pow((s - sw1) / .1, 2)), g2 = Math.exp(-Math.pow((s - sw2) / .1, 2)) * .55;
        const swell = m.swell * (g1 + g2) * (reduced ? .3 : 1);
        const tgt = raw * m.amp + swell * .42;
        bars[i] += (tgt - bars[i]) * (1 - Math.exp(-dt * (tgt > bars[i] ? 26 : 9)));
      }

      // fade-out after Done / Finished
      const ends = state === 'done' || state === 'finished';
      const fadeTo = ends && tState > 1.6 ? 0 : 1;
      fade += (fadeTo - fade) * (1 - Math.exp(-dt * (fadeTo === 0 ? 3.2 : 14)));
      pill.style.opacity = fade.toFixed(3);
      pill.style.transform = `scale(${(1 - (1 - fade) * .05).toFixed(4)})`;

      // ---------- draw ----------
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const col = mixC(color, GREY, m.grey);
      const light = mixC(col, [255, 255, 255], .5);
      const energy = clamp(level * m.amp * m.bars * 1.1 + m.swell * .5);

      // soft aura behind the bars, breathing with the voice
      if (energy > .01) {
        const ax = m.swell > .05 ? (clamp(sw1 + .125, 0, 1) * (X1 - X0) + X0) : W / 2;
        const g = ctx.createRadialGradient(ax, cy, 0, ax, cy, 96);
        g.addColorStop(0, rgba(col, .2 * energy)); g.addColorStop(1, rgba(col, 0));
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      }

      if (m.bars > .01) {
        const g = ctx.createLinearGradient(0, cy - maxHalf, 0, cy + maxHalf);
        g.addColorStop(0, rgba(light, m.bars)); g.addColorStop(.5, rgba(col, m.bars)); g.addColorStop(1, rgba(mixC(col, light, .35), m.bars));
        ctx.fillStyle = g;
        ctx.shadowColor = rgba(col, (.18 + .3 * energy) * m.bars); ctx.shadowBlur = 5 + 6 * energy;
        const pitch = (X1 - X0) / (N - 1);
        ctx.beginPath();
        for (let i = 0; i < N; i++) {
          const h = Math.min(BW / 2 + bars[i] * maxHalf * 2.1, maxHalf);
          ctx.roundRect(X0 + i * pitch - BW / 2, cy - h, BW, h * 2, BW / 2);
        }
        ctx.fill();
        ctx.shadowBlur = 0;
      }

      // check mark with a soft ripple
      if (m.check > .01) {
        const p = state === 'done' ? easeOut(clamp((tState - .12) / .55)) : 0;
        const pts = [[W / 2 - 13, cy + 1], [W / 2 - 4, cy + 10], [W / 2 + 14, cy - 10]];
        const l1 = Math.hypot(9, 9), l2 = Math.hypot(18, 20), d = (reduced ? 1 : p) * (l1 + l2);
        ctx.lineWidth = 3.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.strokeStyle = rgba(col, m.check); ctx.shadowColor = rgba(col, .6); ctx.shadowBlur = 10;
        ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
        if (d <= l1) { const f = d / l1; ctx.lineTo(pts[0][0] + 9 * f, pts[0][1] + 9 * f); }
        else { const f = (d - l1) / l2; ctx.lineTo(pts[1][0], pts[1][1]); ctx.lineTo(pts[1][0] + 18 * f, pts[1][1] - 20 * f); }
        ctx.stroke(); ctx.shadowBlur = 0;
        if (!reduced && state === 'done') {
          const r = easeOut(clamp((tState - .3) / .9));
          if (r > 0 && r < 1) { ctx.lineWidth = 1.2; ctx.strokeStyle = rgba(col, .35 * (1 - r)); ctx.beginPath(); ctx.arc(W / 2, cy, 12 + 34 * r, 0, 6.2832); ctx.stroke(); }
        }
      }

      // pause icon
      if (m.pause > .01) {
        ctx.fillStyle = rgba([14, 16, 22], .55 * m.pause);
        ctx.beginPath(); ctx.arc(W / 2, cy, 15 * (.85 + .15 * m.pause), 0, 6.2832); ctx.fill();
        ctx.strokeStyle = rgba([255, 255, 255], .18 * m.pause); ctx.lineWidth = 1; ctx.stroke();
        ctx.fillStyle = rgba([235, 238, 245], m.pause);
        ctx.beginPath(); ctx.roundRect(W / 2 - 6, cy - 7, 4, 14, 1.6); ctx.roundRect(W / 2 + 2, cy - 7, 4, 14, 1.6); ctx.fill();
      }

      // text-remaining progress bar (TTS)
      if (tts) {
        const y = 51, h = 3.4, x0 = X0, w = X1 - X0;
        ctx.fillStyle = 'rgba(255,255,255,.14)';
        ctx.beginPath(); ctx.roundRect(x0, y, w, h, h / 2); ctx.fill();
        const fw = Math.max(h, w * shownProg);
        const g = ctx.createLinearGradient(x0, 0, x0 + w, 0);
        g.addColorStop(0, rgba(mixC(col, [255, 255, 255], .25), 1)); g.addColorStop(1, rgba(col, 1));
        ctx.fillStyle = g; ctx.shadowColor = rgba(col, .5); ctx.shadowBlur = 6;
        ctx.beginPath(); ctx.roundRect(x0, y, fw, h, h / 2); ctx.fill(); ctx.shadowBlur = 0;
        if (state === 'finished' && !reduced) {           // one soft shimmer along the full bar
          const sp = clamp(tState / 1.0);
          if (sp < 1) {
            const sxp = x0 + w * easeOut(sp), gg = ctx.createRadialGradient(sxp, y + h / 2, 0, sxp, y + h / 2, 26);
            gg.addColorStop(0, rgba([255, 255, 255], .6 * (1 - sp))); gg.addColorStop(1, rgba([255, 255, 255], 0));
            ctx.fillStyle = gg; ctx.fillRect(sxp - 26, y - 10, 52, 24);
          }
        }
      }
      if (onFrame) onFrame(prog, state);
    }
    requestAnimationFrame(frame);
    setState(initial);
    return { setState };
  }

  Overlay({
    pill: document.getElementById('pill-stt'), stage: document.getElementById('stage-stt'), canvas: document.getElementById('cv-stt'),
    kind: 'stt', accent: '--accent-stt', buttons: [...document.querySelectorAll('#ctl-stt button')], initial: 'listening',
  });

  const TOTAL_WORDS = 240, ro = document.getElementById('ro-tts');
  let lastTxt = '';
  Overlay({
    pill: document.getElementById('pill-tts'), stage: document.getElementById('stage-tts'), canvas: document.getElementById('cv-tts'),
    kind: 'tts', accent: '--accent-tts', buttons: [...document.querySelectorAll('#ctl-tts button')], initial: 'speaking',
    onFrame: (p) => {
      const left = Math.round(TOTAL_WORDS * (1 - p));
      const txt = left ? `${left} of ${TOTAL_WORDS} words left` : 'all text read';
      if (txt !== lastTxt) { ro.textContent = txt; lastTxt = txt; }
    },
  });
})();
