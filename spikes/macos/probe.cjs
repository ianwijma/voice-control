// S3 scripted probe: what can be checked on macOS without key presses or permission prompts.
// Run from the repo root:
//   apps/desktop/node_modules/.bin/electron spikes/macos/probe.cjs [--uiohook-start]
// Prints JSON and exits. --uiohook-start also starts the uiohook key hook (needs Accessibility;
// macOS may show a permission prompt).
const path = require('node:path')
const { app, globalShortcut, clipboard, systemPreferences, BrowserWindow } = require('electron')

const out = {
  platform: process.platform,
  arch: process.arch,
  electron: process.versions.electron,
  os: process.getSystemVersion(),
}
const step = (name, fn) => {
  try {
    out[name] = fn()
  } catch (e) {
    out[name] = { error: String((e && e.message) || e) }
  }
}

let uiohook
app.whenReady().then(async () => {
  step('accessibilityTrusted', () => systemPreferences.isTrustedAccessibilityClient(false))
  step('micAccess', () => systemPreferences.getMediaAccessStatus('microphone'))
  for (const accel of [
    'Control+Alt+Space',
    'CommandOrControl+Shift+Space',
    'Control+Alt+Shift+F12',
    'Escape',
  ]) {
    step(`globalShortcut ${accel}`, () => {
      const ok = globalShortcut.register(accel, () => {})
      const reg = globalShortcut.isRegistered(accel)
      globalShortcut.unregister(accel)
      return { ok, reg, afterUnregister: globalShortcut.isRegistered(accel) }
    })
  }
  // Electron 45: clipboard.readText() returns a Promise (the app code awaits it too).
  try {
    const old = await clipboard.readText()
    const probe = 'vc-probe-Héllo, wörld — ok'
    await clipboard.writeText(probe)
    const got = await clipboard.readText()
    await clipboard.writeText(old)
    out.clipboardRoundtrip = { ok: got === probe, restored: (await clipboard.readText()) === old }
  } catch (e) {
    out.clipboardRoundtrip = { error: String((e && e.message) || e) }
  }
  step('uiohookLoad', () => {
    const p = require.resolve('uiohook-napi', { paths: [path.join(__dirname, '../../apps/desktop')] })
    uiohook = require(p)
    const k = uiohook.UiohookKey
    return { ok: !!uiohook.uIOhook, keys: { Meta: k.Meta, MetaRight: k.MetaRight, Ctrl: k.Ctrl, Alt: k.Alt, Space: k.Space } }
  })
  if (process.argv.includes('--uiohook-start') && uiohook) {
    step('uiohookStart', () => {
      uiohook.uIOhook.start()
      uiohook.uIOhook.stop()
      return 'started+stopped'
    })
  }
  step('overlayWindow', () => {
    const w = new BrowserWindow({
      width: 200,
      height: 60,
      show: false,
      frame: false,
      transparent: true,
      focusable: false,
      alwaysOnTop: true,
      type: 'panel',
    })
    w.setAlwaysOnTop(true, 'screen-saver')
    w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
    w.showInactive()
    const r = {
      alwaysOnTop: w.isAlwaysOnTop(),
      allWorkspaces: w.isVisibleOnAllWorkspaces(),
      visible: w.isVisible(),
      focused: w.isFocused(),
    }
    w.destroy()
    return r
  })
  console.log(JSON.stringify(out, null, 2))
  app.quit()
})
