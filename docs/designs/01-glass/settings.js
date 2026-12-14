/* Glass settings window: sidebar pages, all-in-one pickers, keys, shortcut recorder, colour pickers. Sample data only. */
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const ico = (id, cls = '') => `<svg class="${cls}"><use href="#${id}"/></svg>`;

  /* ---------------- shared state ---------------- */
  const S = {
    keys: { dg: true, ca: true, el: false },
    fav: new Set(['stt:dg:flux', 'tts:ca:v1', 'ai:cl:haiku']),
    reason: 'none',
  };
  const KEYNAME = { dg: 'Deepgram', ca: 'Cartesia', el: 'ElevenLabs' };
  const REASON_TXT = { none: 'No reasoning', low: 'Low reasoning', medium: 'Medium reasoning', high: 'High reasoning' };

  /* ---------------- picker data ---------------- */
  const CFG = {
    stt: {
      search: 'Search models...', cur: { prov: 'dg', id: 'flux' },
      rail: [
        { id: 'pc', badge: 'PC', name: 'On this machine', tname: 'Parakeet', note: 'Local model: no API key needed. Runs on this machine.',
          items: [{ id: 'parakeet', name: 'Parakeet v2', sub: 'local / English', size: '640 MB', state: 'get', progress: 0 }] },
        { id: 'dg', badge: 'Dg', name: 'Deepgram', tname: 'Deepgram', needs: 'dg', note: 'Models are read from the provider.',
          items: [{ id: 'flux', name: 'flux-general-en', sub: 'streaming / English' }, { id: 'nova', name: 'nova-3', sub: 'streaming / multilingual' }] },
      ],
    },
    tts: {
      search: 'Search all voices...', cur: { prov: 'ca', id: 'v1' },
      rail: [
        { id: 'pc', badge: 'PC', name: 'On this machine (Piper / Kokoro)', tname: 'On this machine', note: 'Local voices: Play when installed, Get (download) when not.',
          items: [
            { id: 'a', name: 'Sample voice A', sub: 'US / female / Piper', state: 'installed' },
            { id: 'b', name: 'Sample voice B', sub: 'GB / male / Kokoro, 60 MB', state: 'get', progress: 0 },
            { id: 'c', name: 'Sample voice C', sub: 'NL / female / Piper', state: 'downloading', progress: .6 },
          ] },
        { id: 'mac', badge: 'Mac', name: 'macOS voice (Mac only)', tname: 'macOS voice', note: 'Built-in system voices. Mac only.',
          items: [{ id: 'm1', name: 'Samantha', sub: 'US / female / system', state: 'installed' }, { id: 'm2', name: 'Daniel', sub: 'GB / male / system', state: 'installed' }, { id: 'm3', name: 'Xander', sub: 'NL / male / system', state: 'installed' }] },
        { id: 'ca', badge: 'Ca', name: 'Cartesia', tname: 'Cartesia', needs: 'dg-ca', keyId: 'ca', models: ['sonic-3.6', 'sonic-3', 'sonic-turbo'],
          items: [{ id: 'v1', name: 'Sample voice 1', sub: 'English US / female / fast' }, { id: 'v2', name: 'Sample voice 2', sub: 'English GB / male / natural' }, { id: 'v3', name: 'Sample voice 3', sub: 'Dutch NL / female / fast' }] },
        { id: 'el', badge: 'EL', name: 'ElevenLabs', tname: 'ElevenLabs', keyId: 'el', models: ['eleven_flash_v2_5', 'eleven_multilingual_v2'],
          missing: { title: 'No ElevenLabs key yet', body: 'Add an ElevenLabs API key to use its voices. Replies are sent to ElevenLabs to be spoken.', link: 'Open Provider keys >', go: 'tts-keys' },
          items: [{ id: 'e1', name: 'Sample voice E1', sub: 'English US / male / warm' }, { id: 'e2', name: 'Sample voice E2', sub: 'English GB / female / calm' }] },
      ],
    },
    ai: {
      search: 'Search models...', cur: { prov: 'cl', id: 'haiku' },
      rail: [
        { id: 'cl', badge: 'Cl', name: 'Claude', tname: 'Claude', note: 'Models loaded from the Claude CLI',
          items: [{ id: 'haiku', name: 'Claude Haiku 5.5', short: 'Haiku 5.5', sub: 'fastest / default' }, { id: 'm2', name: 'Claude model 2', short: 'Model 2', sub: 'balanced' }, { id: 'm3', name: 'Claude model 3', short: 'Model 3', sub: 'most capable' }] },
        { id: 'cx', badge: 'Cx', name: 'Codex', tname: 'Codex', found: false,
          missing: { title: 'Codex CLI not found', body: 'Install it and sign in, then press Re-check. Models are loaded from the CLI.', link: 'Open Local CLIs >', go: 'clis' },
          items: [] },
      ],
    },
  };
  // the "key" a provider needs: Cartesia uses the ca key
  CFG.tts.rail[2].needs = 'ca'; CFG.stt.rail[1].needs = 'dg'; CFG.tts.rail[3].needs = 'el';

  const pickers = [];
  const STAR = () => ico('i-star');

  /* ---------------- picker component ---------------- */
  function Picker(host, kind) {
    const cfg = CFG[kind];
    const st = { open: host.dataset.open === 'true', rail: cfg.cur.prov, q: '', models: {}, playing: null, test: null };
    cfg.rail.forEach(p => { if (p.models) st.models[p.id] = p.models[0]; });
    const provOf = id => cfg.rail.find(p => p.id === id);
    const itemKey = (p, it) => `${kind}:${p.id}:${it.id}`;
    const wide = kind === 'ai';

    host.innerHTML = `
      <button class="trigger ${wide ? 'wide' : ''}" aria-expanded="${st.open}"><span class="badge"></span><span class="grow"></span>${ico('i-chev')}</button>
      <div class="picker" ${st.open ? '' : 'hidden'}>
        <div class="rail" role="tablist" aria-label="Providers"></div>
        <div class="list">
          <div class="search"><input class="field" type="search" placeholder="${cfg.search}" aria-label="${cfg.search}"><button class="btn refresh">Refresh</button></div>
          <div class="listbody" role="listbox"></div>
        </div>
        <div class="side-panel"></div>
      </div>`;
    const trigger = $('.trigger', host), picker = $('.picker', host), rail = $('.rail', host), body = $('.listbody', host), side = $('.side-panel', host), search = $('.search .field', host);

    /* trigger */
    function renderTrigger() {
      const p = provOf(cfg.cur.prov), it = p.items.find(i => i.id === cfg.cur.id);
      $('.badge', host).textContent = p.badge;
      const extra = kind === 'ai' ? `<span>${REASON_TXT[S.reason]}</span>` : '';
      $('.grow', host).innerHTML = `<b>${esc(p.tname)}</b><span>${esc(it.short || it.name)}</span>${extra}`;
    }
    /* rail */
    const keyMissing = p => p.needs && !S.keys[p.needs];
    function renderRail() {
      rail.innerHTML = `<button role="tab" data-r="fav" aria-label="Favourites" aria-selected="${st.rail === 'fav'}">${ico('i-star')}</button>` +
        cfg.rail.map(p => {
          const bad = keyMissing(p) || p.found === false;
          return `<button role="tab" data-r="${p.id}" aria-label="${esc(p.name)}${bad ? ' (problem)' : ''}" title="${esc(p.name)}" aria-selected="${st.rail === p.id}">${p.badge}${bad ? '<span class="dot"></span>' : ''}</button>`;
        }).join('');
    }
    /* list */
    function rowHTML(p, it) {
      const key = itemKey(p, it), fav = S.fav.has(key);
      const cur = cfg.cur.prov === p.id && cfg.cur.id === it.id;
      const installed = !it.state || it.state === 'installed';
      let act = '';
      if (it.state === 'get') act = `<button class="btn sm" data-act="get">Get</button>`;
      else if (it.state === 'downloading') act = `<button class="btn sm" data-act="cancel">Cancel</button>`;
      else if (kind === 'tts') act = `<button class="btn sm" data-act="play">${st.playing === key ? 'Stop' : 'Play'}</button>`;
      const dl = it.state === 'downloading' ? `<div class="dl"><i><b data-dl="${key}" style="--w:${Math.round(it.progress * 100)}%"></b></i><small data-dlt="${key}">Downloading ${Math.round(it.progress * 100)}%</small></div>` : '';
      const eq = st.playing === key ? '<span class="eq"><u></u><u></u><u></u></span>' : '';
      return `<div class="item ${cur ? 'cur' : ''} ${installed ? '' : 'dim'}" role="option" tabindex="0" aria-selected="${cur}" data-p="${p.id}" data-i="${it.id}">
        <div class="t"><b>${esc(it.name)}${eq}</b><small>${esc(it.sub)}</small>${dl}</div>
        ${cur ? ico('i-tick', 'tick') : ''}${act}
        <button class="star ${fav ? 'fav' : ''}" data-act="star" aria-label="${fav ? 'Remove from' : 'Add to'} favourites" aria-pressed="${fav}">${STAR()}</button></div>`;
    }
    function renderList() {
      const q = st.q.trim().toLowerCase();
      const match = it => !q || (it.name + ' ' + it.sub).toLowerCase().includes(q);
      if (st.rail === 'fav') {
        const rows = cfg.rail.flatMap(p => keyMissing(p) ? [] : p.items.filter(it => S.fav.has(itemKey(p, it)) && match(it)).map(it => rowHTML(p, it)));
        body.innerHTML = `<div class="hint">Your favourites</div>` + (rows.join('') || `<div class="hint" style="margin-top:18px">No favourites yet. Star an item to pin it here.</div>`);
        return;
      }
      const p = provOf(st.rail);
      if (keyMissing(p) || p.found === false) {
        const ms = p.missing || { title: `No ${KEYNAME[p.needs]} key yet`, body: 'Add an API key to use this provider.', link: 'Open Provider keys >', go: kind === 'stt' ? 'stt-keys' : 'tts-keys' };
        body.innerHTML = `<div class="empty"><b>${esc(ms.title)}</b><p>${esc(ms.body)}</p><button data-go="${ms.go}">${esc(ms.link)}</button></div>`;
        return;
      }
      let head = '';
      if (p.models) head += `<div class="mrow"><label for="mdl-${kind}">Speech model</label><select class="select sm" id="mdl-${kind}">${p.models.map(m => `<option ${m === st.models[p.id] ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select></div>`;
      else if (p.note) head += `<div class="hint">${esc(p.note)}</div>`;
      const rows = p.items.filter(match).map(it => rowHTML(p, it)).join('');
      body.innerHTML = head + (rows || `<div class="hint" style="margin-top:14px">Nothing matches "${esc(st.q)}".</div>`);
    }
    /* side panel */
    function renderSide() {
      clearInterval(st.test && st.test.timer); st.test = null;
      if (kind === 'ai') {
        side.innerHTML = `<h4>Reasoning level</h4><div>${['none', 'low', 'medium', 'high'].map(r =>
          `<label class="radio"><input type="radio" name="rl" value="${r}" ${S.reason === r ? 'checked' : ''}><i></i>${r === 'none' ? 'None (off)' : r[0].toUpperCase() + r.slice(1)}</label>`).join('')}</div>
          <p>None is fastest. Only for models that support it; otherwise the lowest level is used.</p><p>Levels depend on the model.</p>`;
      } else if (kind === 'tts') {
        side.innerHTML = `<div class="hd"><h4>Preview text</h4><button class="btn sm" data-reset>Reset</button></div>
          <textarea class="field" aria-label="Preview text"></textarea><p>Press Play on a voice to hear this text.</p>`;
        const ta = $('textarea', side); ta.value = PREVIEW; $('[data-reset]', side).onclick = () => { ta.value = PREVIEW; };
      } else {
        renderTestPanel();
      }
    }
    function testProv() { return st.rail === 'fav' ? provOf(cfg.cur.prov) : provOf(st.rail); }
    function renderTestPanel() {
      const p = testProv(), it = p.items[0];
      let status, can = true;
      if (p.id === 'pc') {
        if (it.state === 'downloading') { status = `${it.name} is downloading...`; can = false; }
        else if (it.state === 'get') { status = `${it.name} is not installed yet. Download it to test.`; can = false; }
        else status = 'Runs on this machine. Press Start test and speak.';
      } else if (keyMissing(p)) { status = `Add a ${KEYNAME[p.needs]} key to test.`; can = false; }
      else status = 'Press Start test and speak. Connected to Deepgram Flux.';
      side.innerHTML = `<h4>Test: say something</h4><button class="btn ${can ? 'go' : ''}" data-test ${can ? '' : 'disabled'}>Start test</button>
        <div class="tbox ph" aria-live="polite">${p.id === 'pc' ? 'Transcript appears here.' : 'um send it, no wait,\nFriday'}</div><p data-status>${esc(status)}</p>`;
      const tb = $('.tbox', side); tb.style.whiteSpace = 'pre-wrap';
      if (p.id !== 'pc' && can) { tb.classList.remove('ph'); }
      $('[data-test]', side).onclick = () => toggleTest(p);
    }
    function toggleTest(p) {
      const btn = $('[data-test]', side), tb = $('.tbox', side), stat = $('[data-status]', side);
      if (st.test) { clearInterval(st.test.timer); st.test = null; btn.textContent = 'Start test'; stat.textContent = 'Test stopped.'; return; }
      const words = ['um', 'send', 'it,', 'no', 'wait,', 'Friday'];
      let n = 0; tb.classList.remove('ph'); tb.textContent = '';
      btn.textContent = 'Stop test'; stat.innerHTML = `<span class="mic"></span>Listening${p.id === 'pc' ? '' : '... connected to Deepgram Flux'}.`;
      st.test = { timer: setInterval(() => {
        tb.textContent += (n ? ' ' : '') + words[n++];
        if (n >= words.length) { clearInterval(st.test.timer); st.test = null; btn.textContent = 'Start test'; stat.textContent = 'Done. Press Start test to try again.'; }
      }, 420) };
    }
    const PREVIEW = "Hi, I'm your assistant.\nIt's twelve degrees and cloudy, and you have two meetings this afternoon.";

    function renderAll() { renderTrigger(); renderRail(); renderList(); }
    function refresh() { renderAll(); if (kind === 'stt') renderSide(); }
    function select(provId, id) {
      const p = provOf(provId), it = p.items.find(i => i.id === id);
      if (!it || (it.state && it.state !== 'installed') || keyMissing(p) || p.found === false) return;
      cfg.cur = { prov: provId, id }; renderTrigger(); renderList();
    }
    function setOpen(v) {
      st.open = v; picker.hidden = !v; trigger.setAttribute('aria-expanded', String(v));
      if (!v && st.test) { clearInterval(st.test.timer); st.test = null; }
      if (v) { renderAll(); renderSide(); }
    }

    trigger.addEventListener('click', () => setOpen(!st.open));
    host.addEventListener('keydown', e => { if (e.key === 'Escape' && st.open) { setOpen(false); trigger.focus(); } });
    rail.addEventListener('click', e => {
      const b = e.target.closest('[data-r]'); if (!b) return;
      st.rail = b.dataset.r; renderRail(); renderList(); if (kind === 'stt') renderSide();
    });
    search.addEventListener('input', () => { st.q = search.value; renderList(); });
    $('.refresh', host).addEventListener('click', e => {
      const b = e.currentTarget; b.disabled = true; b.textContent = 'Loading...';
      setTimeout(() => { b.disabled = false; b.textContent = 'Refresh'; }, 700);
    });
    body.addEventListener('change', e => { if (e.target.matches('select')) st.models[st.rail] = e.target.value; });
    body.addEventListener('click', e => {
      const go = e.target.closest('[data-go]'); if (go) { gotoBlock(go.dataset.go, setOpen); return; }
      const rowEl = e.target.closest('.item'); if (!rowEl) return;
      const p = provOf(rowEl.dataset.p), it = p.items.find(i => i.id === rowEl.dataset.i), key = itemKey(p, it);
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'star') { S.fav.has(key) ? S.fav.delete(key) : S.fav.add(key); renderList(); return; }
      if (act === 'get') { it.state = 'downloading'; it.progress = 0; renderList(); if (kind === 'stt') renderSide(); return; }
      if (act === 'cancel') { it.state = 'get'; it.progress = 0; renderList(); if (kind === 'stt') renderSide(); return; }
      if (act === 'play') {
        st.playing = st.playing === key ? null : key; clearTimeout(st.pt);
        if (st.playing) st.pt = setTimeout(() => { st.playing = null; renderList(); }, 3200);
        renderList(); return;
      }
      select(p.id, it.id);
    });
    body.addEventListener('keydown', e => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('item')) { e.preventDefault(); select(e.target.dataset.p, e.target.dataset.i); }
    });
    side.addEventListener('change', e => {
      if (e.target.name === 'rl') { S.reason = e.target.value; renderTrigger(); }
    });

    // download progress ticks update the bars in place so clicks are never lost
    const ctl = {
      refresh, setOpen, tick(dt) {
        for (const p of cfg.rail) for (const it of p.items) {
          if (it.state !== 'downloading') continue;
          it.progress = Math.min(1, it.progress + dt * .06);
          const key = itemKey(p, it), bar = $(`[data-dl="${key}"]`, host);
          if (bar) { bar.style.setProperty('--w', Math.round(it.progress * 100) + '%'); $(`[data-dlt="${key}"]`, host).textContent = `Downloading ${Math.round(it.progress * 100)}%`; }
          if (it.progress >= 1) { it.state = 'installed'; renderList(); if (kind === 'stt') renderSide(); }
        }
      },
    };
    renderAll(); renderSide();
    pickers.push(ctl);
    return ctl;
  }
  const dlTimer = { last: performance.now() };
  setInterval(() => { const n = performance.now(), dt = (n - dlTimer.last) / 1000; dlTimer.last = n; pickers.forEach(p => p.tick(dt)); }, 150);

  const byKind = {};
  $$('[data-picker]').forEach(h => { byKind[h.dataset.picker] = Picker(h, h.dataset.picker); });

  /* ---------------- sidebar ---------------- */
  const navs = $$('.nav');
  function showPage(id) {
    navs.forEach(n => n.setAttribute('aria-current', String(n.dataset.page === id ? 'page' : 'false')));
    $$('.page').forEach(p => { p.hidden = p.id !== 'page-' + id; });
    $('#main').scrollTop = 0;
  }
  navs.forEach(n => n.addEventListener('click', () => showPage(n.dataset.page)));
  navs.forEach(n => n.addEventListener('keydown', e => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const i = navs.indexOf(n) + (e.key === 'ArrowDown' ? 1 : -1), t = navs[(i + navs.length) % navs.length];
    t.focus(); t.click(); e.preventDefault();
  }));
  window.__showPage = showPage;
  showPage('ai');

  function gotoBlock(id, closePicker) {
    if (closePicker) closePicker(false);
    const el = document.getElementById(id); if (!el) return;
    if (el.hasAttribute('data-keys')) el.hidden = false;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
  }

  /* ---------------- provider keys ---------------- */
  function renderKeys() {
    $$('[data-keychip]').forEach(c => {
      const k = c.dataset.keychip, ok = S.keys[k];
      c.className = 'chip ' + (ok ? 'ok' : 'bad'); c.textContent = `${KEYNAME[k]}: ${ok ? 'key set' : 'no key yet'}`;
    });
    $$('.keys').forEach(box => {
      if (box.contains(document.activeElement)) return;
      box.innerHTML = box.dataset.keys.split(',').map(k => `<div class="kr" data-k="${k}"><span>${KEYNAME[k]}</span>
        <input class="field" type="password" placeholder="Paste API key" value="${S.keys[k] ? '••••••••••••' : ''}" aria-label="${KEYNAME[k]} API key">
        <button class="btn sm go" data-save>Save</button>${S.keys[k] ? '<button class="btn sm" data-remove>Remove</button>' : ''}</div>`).join('');
    });
  }
  document.addEventListener('click', e => {
    const tg = e.target.closest('[data-keys-toggle]');
    if (tg) { const b = document.getElementById(tg.dataset.keysToggle); b.hidden = !b.hidden; return; }
    const row = e.target.closest('.kr'); if (!row) return;
    const k = row.dataset.k, v = $('input', row).value.trim();
    if (e.target.closest('[data-save]') && v) { S.keys[k] = true; }
    else if (e.target.closest('[data-remove]')) { S.keys[k] = false; }
    else return;
    renderKeys(); pickers.forEach(p => p.refresh());
  });
  renderKeys();

  /* ---------------- local CLIs ---------------- */
  $$('.recheck').forEach(b => b.addEventListener('click', () => {
    const chip = $('.chip', b.parentElement), before = chip.cloneNode(true);
    chip.className = 'chip busy'; chip.textContent = 'Checking...'; b.disabled = true;
    setTimeout(() => { chip.className = before.className; chip.textContent = before.textContent; b.disabled = false; }, 800);
  }));

  /* ---------------- shortcut recorders ---------------- */
  $$('.rec').forEach(r => {
    const f = $('input', r), rec = $('.rec-btn', r), clr = $('.clr-btn', r), def = r.dataset.def;
    let prev = '', on = false;
    f.value = def; f.placeholder = 'Not set';
    const mods = e => [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Super'].filter(Boolean);
    function stop(val) { on = false; rec.classList.remove('rec-on'); rec.textContent = 'Record'; f.placeholder = 'Not set'; if (val !== undefined) f.value = val; document.removeEventListener('keydown', onKey, true); }
    function onKey(e) {
      e.preventDefault(); e.stopPropagation();
      if (e.key === 'Escape') return stop(prev);
      if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) { f.value = mods(e).join(' + ') + ' + ...'; return; }
      const key = e.key.length === 1 ? e.key.toUpperCase() : e.key === ' ' ? 'Space' : e.key;
      stop([...mods(e), key].join(' + '));
    }
    rec.addEventListener('click', () => {
      if (on) return stop(prev);
      prev = f.value; on = true; f.value = ''; f.placeholder = 'Press the combination...';
      rec.classList.add('rec-on'); rec.textContent = 'Recording...'; document.addEventListener('keydown', onKey, true);
    });
    clr.addEventListener('click', () => { if (on) stop(''); else f.value = ''; });
  });

  /* ---------------- overlay colour pickers (live) ---------------- */
  const PRESETS = {
    '--accent-stt': [['Blue (default)', '#5ea8ff'], ['Teal', '#3fd6c4'], ['Violet', '#a78bfa'], ['Green', '#56d79a'], ['Pink', '#ff7ab8']],
    '--accent-tts': [['Amber (default)', '#ffb340'], ['Orange', '#ff8a4c'], ['Red', '#ff6b6b'], ['Lime', '#b7e04a'], ['Cyan', '#4fd1e8']],
  };
  $$('.colour').forEach(c => {
    const v = c.dataset.var, presets = PRESETS[v];
    c.innerHTML = `<div class="swatch" role="img" aria-label="Current colour"></div>
      <select class="select" aria-label="Overlay colour">${presets.map(p => `<option value="${p[1]}">${p[0]}</option>`).join('')}<option value="custom">Custom</option></select>
      <button class="btn">Pick</button><input type="color" tabindex="-1" aria-hidden="true">`;
    const sel = $('select', c), pick = $('input', c), sw = $('.swatch', c);
    function apply(hex, fromPick) {
      document.documentElement.style.setProperty(v, hex);
      c.style.setProperty('--c', hex); sw.style.setProperty('--c', hex); pick.value = hex;
      const hit = presets.find(p => p[1].toLowerCase() === hex.toLowerCase());
      sel.value = hit && !fromPick ? hit[1] : (hit ? hit[1] : 'custom');
    }
    sel.addEventListener('change', () => { if (sel.value === 'custom') pick.click(); else apply(sel.value); });
    $('.btn', c).addEventListener('click', () => pick.click());
    pick.addEventListener('input', () => apply(pick.value, true));
    apply(presets[0][1]);
  });

  /* ---------------- speed ---------------- */
  const speed = $('#speed'), speedO = $('#speed-o');
  const syncSpeed = () => { speedO.textContent = (+speed.value).toFixed(1) + 'x'; speed.style.setProperty('--p', ((speed.value - .5) / 1.5 * 100) + '%'); };
  speed.addEventListener('input', syncSpeed); syncSpeed();

  /* ---------------- text clean-up ---------------- */
  const master = $('#sw-master'), subs = $$('[data-sub]');
  $$('.sw').forEach(s => s.addEventListener('click', () => {
    s.setAttribute('aria-checked', String(s.getAttribute('aria-checked') !== 'true'));
    if (s === master) subs.forEach(x => { x.disabled = master.getAttribute('aria-checked') !== 'true'; });
  }));
  let cleanTimer;
  $('#cl-run').addEventListener('click', e => {
    const btn = e.currentTarget, out = $('#cl-out'), raw = $('#cl-raw').value;
    const on = master.getAttribute('aria-checked') === 'true';
    btn.disabled = true; btn.textContent = 'Running...'; out.className = 'boxout busy'; out.textContent = raw || '...';
    clearInterval(cleanTimer);
    setTimeout(() => {
      let res = raw;
      if (on) {
        res = raw.trim();
        if (subs[0].getAttribute('aria-checked') === 'true') res = res.replace(/\b(um+|uh+|er+),?\s*/gi, '');
        if (subs[1].getAttribute('aria-checked') === 'true') res = res.replace(/^send it, no wait, (\w+)/i, (_, d) => `send it on ${d}.`);
        res = res.charAt(0).toUpperCase() + res.slice(1); if (res && !/[.!?]$/.test(res)) res += '.';
      }
      out.className = 'boxout'; out.textContent = '';
      let i = 0;
      cleanTimer = setInterval(() => {
        out.textContent = res.slice(0, ++i);
        if (i >= res.length) { clearInterval(cleanTimer); btn.disabled = false; btn.textContent = 'Run test'; }
      }, 22);
    }, 900);
  });
})();
