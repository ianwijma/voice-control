// S1 spike: transparent non-focusable pill + global shortcuts. Throwaway.
// Roles:
//   (default)       overlay app: pill + globalShortcut + single-instance CLI flags
//   --role=editor   fake "editor" window that holds focus and logs focus/blur/keys
// Own flags (not Chromium):
//   --tag=<name>             log file name (logs/<tag>.log)
//   --toggle-stt | --toggle-tts | --stop   action (startup or forwarded to the running instance)
//   --role=shortcuts         option C helper: windowless native-Wayland process owning the portal shortcuts
//   --no-shortcuts           do not register globalShortcut (option B: GNOME custom shortcut only)
//   --shortcut-helper        option C: spawn the --role=shortcuts helper instead of registering here
//   --pill-strategy=show|mapped   show: showInactive()/hide() per toggle.
//                                 mapped: window mapped once at start, content faded in/out.
//   --pill-type=<type>       BrowserWindow type experiment (toolbar, notification, splash, dock)
//   --focusable=true|false   default false
//   --stt-key / --tts-key / --stop-key   accelerators
//   --gnome-esc              option B: while reading, add a GNOME custom binding Escape -> this app --stop;
//                            remove it when reading ends, on quit, SIGINT/SIGTERM, uncaught error, and
//                            (stale, after a hard crash) at startup
//   --reassert-top           call setAlwaysOnTop again 100 ms after each show (on-top experiment)
//   --exit-after=<ms>        quit automatically (test safety)
//   editor only: --x --y --w --h
const { app, BrowserWindow, globalShortcut, screen } = require('electron');
const fs = require('fs');
const path = require('path');

const argv = process.argv.slice(1);
const flag = (n) => argv.includes(n);
const opt = (n, d) => {
  const a = argv.find((x) => x.startsWith(n + '='));
  return a ? a.slice(n.length + 1) : d;
};
const role = opt('--role', 'overlay');
const tag = opt('--tag', role);
const logDir = path.join(__dirname, 'logs');
fs.mkdirSync(logDir, { recursive: true });
const logFile = path.join(logDir, `${tag}.log`);
function log(...a) {
  const line = `${new Date().toISOString()} [${role}] ${a.join(' ')}`;
  console.log(line);
  try { fs.appendFileSync(logFile, line + '\n'); } catch {}
}

const exitAfter = Number(opt('--exit-after', '0'));
if (exitAfter > 0) setTimeout(() => { log('exit-after reached, quitting'); app.quit(); }, exitAfter).unref();

const STT_KEY = opt('--stt-key', 'Control+Alt+J');
const TTS_KEY = opt('--tts-key', 'Control+Alt+K');
const STOP_KEY = opt('--stop-key', 'Control+Alt+L'); // fallback stop shortcut if Esc cannot be grabbed

function ozone() { return app.commandLine.getSwitchValue('ozone-platform') || '(auto)'; }

if (role === 'editor') {
  app.setPath('userData', path.join(app.getPath('temp'), `voice-control-spike-${tag}`));
  app.whenReady().then(() => {
    const w = new BrowserWindow({
      x: Number(opt('--x', '600')), y: Number(opt('--y', '20')),
      width: Number(opt('--w', '700')), height: Number(opt('--h', '300')),
      title: `S1 spike editor (${tag})`,
    });
    w.loadFile('editor.html');
    w.on('focus', () => log('editor window FOCUS'));
    w.on('blur', () => log('editor window BLUR'));
    w.webContents.on('console-message', (e) => log('renderer:', e.message));
    log(`editor ready ozone=${ozone()} session=${process.env.XDG_SESSION_TYPE}`);
  });
  app.on('window-all-closed', () => app.quit());
} else if (role === 'shortcuts') {
  // Option C helper: windowless native-Wayland process that owns the portal shortcuts.
  // Talks to the overlay over stdio: prints "FIRE <action>", reads "esc on" / "esc off".
  app.setDesktopName(opt('--desktop-name', 'com.voicecontrol.OverlaySpike.desktop'));
  // Keep the default userData: Chromium derives the portal shortcut ids from it, so a different
  // path means new ids and a new GNOME consent dialog.
  const fire = (a) => { log(`SHORTCUT fired: ${a} (helper)`); process.stdout.write(`FIRE ${a}\n`); };
  app.whenReady().then(() => {
    log(`helper ready ozone=${ozone()} features=${app.commandLine.getSwitchValue('enable-features')}`);
    for (const [k, a] of [[STT_KEY, 'toggle-stt'], [TTS_KEY, 'toggle-tts'], [STOP_KEY, 'stop']]) {
      log(`register ${k} -> ${globalShortcut.register(k, () => fire(a))}`);
    }
    let buf = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const cmd = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (cmd === 'esc on') log(`register Escape -> ${globalShortcut.register('Escape', () => fire('escape'))}`);
        if (cmd === 'esc off') { globalShortcut.unregister('Escape'); log('unregister Escape'); }
      }
    });
    process.stdin.on('end', () => { log('stdin closed, quitting'); app.quit(); });
  });
  app.on('will-quit', () => globalShortcut.unregisterAll());
} else {
  // Portal needs an app id; desktopName must match an installed .desktop file.
  app.setDesktopName(opt('--desktop-name', 'com.voicecontrol.OverlaySpike.desktop'));

  const strategy = opt('--pill-strategy', 'show');
  let pill = null;
  let mode = 'idle'; // idle | listening | reading
  let escRegistered = false;

  function state() {
    return `mode=${mode} pillVisible=${!!(pill && pill.isVisible())} pillFocused=${!!(pill && pill.isFocused())} alwaysOnTop=${!!(pill && pill.isAlwaysOnTop())}`;
  }

  function setMode(next, why) {
    log(`mode ${mode} -> ${next} (${why})`);
    mode = next;
    if (next === 'idle') hidePill();
    else showPill(next);
    syncEsc();
    log(`state: ${state()}`);
    setTimeout(() => log(`state+300ms: ${state()}`), 300);
  }

  // Option C: native-Wayland helper child owns the portal shortcuts; this process (XWayland) owns the pill.
  let helper = null;
  function startHelper() {
    const { spawn } = require('child_process');
    const args = [app.getAppPath(), '--ozone-platform=wayland', '--enable-features=GlobalShortcutsPortal',
      '--role=shortcuts', `--tag=${tag}-helper`, `--stt-key=${STT_KEY}`, `--tts-key=${TTS_KEY}`, `--stop-key=${STOP_KEY}`];
    helper = spawn(process.execPath, args, { stdio: ['pipe', 'pipe', 'ignore'] });
    log(`helper spawned pid=${helper.pid}`);
    let buf = '';
    helper.stdout.setEncoding('utf8');
    helper.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        const m = /^FIRE (\S+)/.exec(line);
        if (!m) continue;
        if (m[1] === 'toggle-stt') toggleStt('helper');
        else if (m[1] === 'toggle-tts') toggleTts('helper');
        else if (m[1] === 'stop') stop('helper');
        else if (m[1] === 'escape' && mode === 'reading') { log('SHORTCUT fired: Escape (reading, helper)'); setMode('idle', 'Escape'); }
      }
    });
    helper.on('exit', (c) => log(`helper exited code=${c}`));
    app.on('will-quit', () => { try { helper.stdin.end(); helper.kill(); } catch {} });
  }

  // Option B Esc: a GNOME custom binding that exists only while reading.
  const gnomeEsc = flag('--gnome-esc');
  const gk = gnomeEsc ? require('./gnome-keys') : null;
  const escCommand = `${process.execPath} ${app.getAppPath()} --ozone-platform=x11 --no-sandbox --stop`;
  function gnomeEscSet(on, why) {
    const t0 = Date.now();
    try {
      if (on) gk.addEntry('esc', 'S1 spike Esc (reading only)', escCommand, 'Escape');
      else gk.removeEntry('esc');
      log(`esc binding ${on ? 'added' : 'removed'} (${why}) in ${Date.now() - t0} ms`);
    } catch (e) { log(`esc binding ${on ? 'add' : 'remove'} FAILED (${why}): ${e.message}`); }
  }

  // Esc is grabbed only while reading, released otherwise.
  function syncEsc() {
    const want = mode === 'reading';
    if (gnomeEsc) {
      if (want !== escRegistered) { gnomeEscSet(want, `mode=${mode}`); escRegistered = want; }
      return;
    }
    if (helper) {
      if (want !== escRegistered) { helper.stdin.write(want ? 'esc on\n' : 'esc off\n'); escRegistered = want; log(`helper esc ${want ? 'on' : 'off'}`); }
      return;
    }
    if (want && !escRegistered) {
      const ok = globalShortcut.register('Escape', () => {
        log('SHORTCUT fired: Escape (reading)');
        setMode('idle', 'Escape');
      });
      escRegistered = ok;
      log(`register Escape -> ${ok}`);
    } else if (!want && escRegistered) {
      globalShortcut.unregister('Escape');
      escRegistered = false;
      log('unregister Escape');
    }
  }

  function createPill() {
    const { width } = screen.getPrimaryDisplay().workAreaSize;
    const type = opt('--pill-type', undefined);
    pill = new BrowserWindow({
      width: 280,
      height: 64,
      x: Math.round(width / 2 - 140),
      y: 40,
      show: false,
      frame: false,
      transparent: true,
      hasShadow: false,
      resizable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      focusable: opt('--focusable', 'false') === 'true',
      ...(type ? { type } : {}),
      backgroundColor: '#00000000',
      webPreferences: { backgroundThrottling: false },
    });
    pill.setAlwaysOnTop(true, 'screen-saver');
    pill.setVisibleOnAllWorkspaces(true);
    pill.on('focus', () => log('pill FOCUS'));
    pill.on('blur', () => log('pill BLUR'));
    pill.on('show', () => log('pill SHOW'));
    pill.on('hide', () => log('pill HIDE'));
    pill.loadFile('pill.html');
    log(`pill created strategy=${strategy} type=${type || '(default)'} focusable=${pill.isFocusable()}`);
    if (strategy === 'mapped') {
      pill.setIgnoreMouseEvents(true);
      pill.webContents.once('did-finish-load', () => { pill.showInactive(); log(`pill mapped at start, ${state()}`); });
    }
  }

  function showPill(m) {
    pill.webContents.executeJavaScript(`document.body.dataset.mode=${JSON.stringify(m)}`);
    if (strategy === 'mapped') { log('pill CONTENT ON'); }
    else if (!pill.isVisible()) pill.showInactive();
    log(`pill bounds=${JSON.stringify(pill.getBounds())}`);
    if (flag('--reassert-top')) setTimeout(() => { pill.setAlwaysOnTop(true, 'screen-saver'); log(`reassert top -> ${pill.isAlwaysOnTop()}`); }, 100);
  }
  function hidePill() {
    if (!pill) return;
    if (strategy === 'mapped') { pill.webContents.executeJavaScript(`document.body.dataset.mode='idle'`); log('pill CONTENT OFF'); }
    else if (pill.isVisible()) pill.hide();
  }

  function toggleStt(src) { log(`SHORTCUT fired: toggle-stt via ${src}`); setMode(mode === 'listening' ? 'idle' : 'listening', 'toggle-stt'); }
  function toggleTts(src) { log(`SHORTCUT fired: toggle-tts via ${src}`); setMode(mode === 'reading' ? 'idle' : 'reading', 'toggle-tts'); }
  function stop(src) { log(`SHORTCUT fired: stop via ${src}`); setMode('idle', 'stop'); }

  function handleFlags(args, src) {
    if (args.includes('--toggle-stt')) toggleStt(src);
    else if (args.includes('--toggle-tts')) toggleTts(src);
    else if (args.includes('--stop')) stop(src);
  }

  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    // Forwards argv to the running instance (second-instance event), then exits.
    log('second instance, forwarding flags to primary and exiting');
    app.quit();
  } else {
    app.on('second-instance', (_e, args) => handleFlags(args, 'cli'));
    if (gnomeEsc) {
      // Primary instance only: clear a binding left by a hard crash, and clear ours on every exit path we can catch.
      if (gk.ownIds().includes('esc')) gnomeEscSet(false, 'stale at startup');
      const clear = (why) => { if (escRegistered) { gnomeEscSet(false, why); escRegistered = false; } };
      app.on('will-quit', () => clear('will-quit'));
      for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { clear(sig); app.quit(); });
      process.on('uncaughtException', (e) => { log(`uncaught: ${e.stack}`); clear('uncaughtException'); app.exit(1); });
    }
    app.whenReady().then(() => {
      log(`ready electron=${process.versions.electron} session=${process.env.XDG_SESSION_TYPE} ozone=${ozone()} features=${app.commandLine.getSwitchValue('enable-features')}`);
      createPill();
      if (flag('--shortcut-helper')) startHelper();
      else if (!flag('--no-shortcuts')) {
        for (const [k, fn] of [[STT_KEY, toggleStt], [TTS_KEY, toggleTts], [STOP_KEY, stop]]) {
          log(`register ${k} -> ${globalShortcut.register(k, () => fn('globalShortcut'))}`);
        }
      }
      handleFlags(argv, 'startup');
    });
    app.on('will-quit', () => globalShortcut.unregisterAll());
    app.on('window-all-closed', (e) => e.preventDefault());
  }
}
