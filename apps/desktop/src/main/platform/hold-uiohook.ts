// V6: hold-to-talk on X11 + macOS. Key down: Electron globalShortcut (consumes the key).
// Key up: uiohook-napi keyup events (listen only). Unverified here (no Xorg/mac session).
// Never used on Wayland: XWayland only sees input while an X11 window has focus.
import { createRequire } from 'node:module'
import { globalShortcut } from 'electron'
import type { Accelerator } from '../../shared/contracts'
import type { HoldShortcut } from './hold'

type KeyEvent = { keycode: number }
interface Uiohook {
  on(ev: 'keydown' | 'keyup', cb: (e: KeyEvent) => void): unknown
  off(ev: 'keydown' | 'keyup', cb: (e: KeyEvent) => void): unknown
  start(): void
  stop(): void
}
interface UiohookModule {
  uIOhook: Uiohook
  UiohookKey: Record<string, number>
}

const nodeRequire = createRequire(import.meta.url)

function loadUiohook(): UiohookModule {
  try {
    const mod = nodeRequire('uiohook-napi') as UiohookModule
    if (!mod?.uIOhook || !mod.UiohookKey) throw new Error('unexpected module shape')
    return mod
  } catch (e) {
    throw new Error(`hold: uiohook-napi failed to load: ${e instanceof Error ? e.message : String(e)}`)
  }
}

const NAMED: Record<string, string> = {
  esc: 'Escape',
  escape: 'Escape',
  space: 'Space',
  enter: 'Enter',
  return: 'Enter',
  tab: 'Tab',
  backspace: 'Backspace',
  delete: 'Delete',
  insert: 'Insert',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  up: 'ArrowUp',
  down: 'ArrowDown',
  left: 'ArrowLeft',
  right: 'ArrowRight',
  '-': 'Minus',
  '=': 'Equal',
  ',': 'Comma',
  '.': 'Period',
  '/': 'Slash',
  ';': 'Semicolon',
  "'": 'Quote',
  '[': 'BracketLeft',
  ']': 'BracketRight',
  '\\': 'Backslash',
  '`': 'Backquote',
}

/** Modifier name -> UiohookKey names of its left and right variants. */
function modifierKeys(name: string): string[] | undefined {
  switch (name.toLowerCase()) {
    case 'ctrl':
    case 'control':
      return ['Ctrl', 'CtrlRight']
    case 'commandorcontrol':
    case 'cmdorctrl':
      return process.platform === 'darwin' ? ['Meta', 'MetaRight'] : ['Ctrl', 'CtrlRight']
    case 'alt':
    case 'option':
    case 'altgr':
      return ['Alt', 'AltRight']
    case 'shift':
      return ['Shift', 'ShiftRight']
    case 'super':
    case 'meta':
    case 'cmd':
    case 'command':
      return ['Meta', 'MetaRight']
    default:
      return undefined
  }
}

/** Keycodes whose release ends the hold: the main key and every modifier (left or right). */
export function releaseKeycodes(accel: Accelerator, keys: Record<string, number>): Set<number> {
  const parts = accel.split('+').map((p) => p.trim())
  if (accel.endsWith('++')) parts.splice(parts.length - 2, 2, 'Plus')
  const key = parts.pop()
  if (!key) throw new Error(`Invalid accelerator: ${accel}`)
  const out = new Set<number>()
  for (const m of parts) {
    const names = modifierKeys(m)
    if (!names) throw new Error(`Unknown modifier "${m}" in accelerator: ${accel}`)
    for (const n of names) {
      const code = keys[n]
      if (code !== undefined) out.add(code)
    }
  }
  let name = NAMED[key.toLowerCase()]
  if (!name) {
    if (/^f([1-9]|1\d|2[0-4])$/i.test(key)) name = key.toUpperCase()
    else if (/^[a-z]$/i.test(key)) name = key.toUpperCase()
    else if (/^[0-9]$/.test(key)) name = key
  }
  const code = name === undefined ? undefined : keys[name]
  if (code === undefined) throw new Error(`hold: no key-up mapping for "${key}" in accelerator: ${accel}`)
  out.add(code)
  return out
}

export function createUiohookHold(log: (msg: string) => void): HoldShortcut {
  let mod: UiohookModule | undefined
  let want: { accel: Accelerator; onDown: () => void; onUp: () => void } | undefined
  let active = false // globalShortcut registered + hook started
  let held = false
  let paused = false
  let release = new Set<number>()
  let currentAccel: Accelerator | undefined

  // The uiohook keyup comes from its own thread and can reach main before the globalShortcut
  // callback on a quick tap. Remember such an early release so the callback can end the hold at once.
  let earlyUpAt = 0
  const EARLY_UP_MS = 300

  const onKeyDown = (e: KeyEvent): void => {
    if (release.has(e.keycode)) earlyUpAt = 0
  }

  const onKeyUp = (e: KeyEvent): void => {
    if (!release.has(e.keycode)) return
    if (held) fireUp()
    else earlyUpAt = Date.now()
  }

  function fireUp(): void {
    if (!held) return
    held = false
    want?.onUp()
  }

  function deactivate(): void {
    if (!active) return
    active = false
    if (currentAccel) {
      try {
        globalShortcut.unregister(currentAccel)
      } catch (e) {
        log(`hold: unregister failed: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    currentAccel = undefined
    try {
      mod?.uIOhook.off('keydown', onKeyDown)
      mod?.uIOhook.off('keyup', onKeyUp)
      mod?.uIOhook.stop()
    } catch (e) {
      log(`hold: uiohook stop failed: ${e instanceof Error ? e.message : String(e)}`)
    }
    fireUp() // onUp first when the binding is lost while held
  }

  function activate(): void {
    if (!want) return
    const { accel, onDown } = want
    mod ??= loadUiohook() // lazy: never loaded on Wayland
    release = releaseKeycodes(accel, mod.UiohookKey)
    const ok = globalShortcut.register(accel, () => {
      if (held) return // key repeat
      held = true
      onDown()
      if (earlyUpAt !== 0 && Date.now() - earlyUpAt < EARLY_UP_MS) {
        earlyUpAt = 0
        setImmediate(fireUp) // released before this callback ran (quick tap)
      }
    })
    if (!ok) throw new Error(`hold: globalShortcut could not register ${accel} (already taken?)`)
    try {
      earlyUpAt = 0
      mod.uIOhook.on('keydown', onKeyDown)
      mod.uIOhook.on('keyup', onKeyUp)
      mod.uIOhook.start()
    } catch (e) {
      globalShortcut.unregister(accel)
      mod.uIOhook.off('keydown', onKeyDown)
      mod.uIOhook.off('keyup', onKeyUp)
      const hint = process.platform === 'darwin' ? ' (grant Accessibility permission to the app)' : ''
      throw new Error(`hold: uiohook start failed: ${e instanceof Error ? e.message : String(e)}${hint}`)
    }
    currentAccel = accel
    active = true
    log(`hold: bound ${accel} (globalShortcut + uiohook)`)
  }

  return {
    async register(accel, onDown, onUp) {
      deactivate()
      want = { accel, onDown, onUp }
      if (paused) return
      try {
        activate()
      } catch (e) {
        want = undefined
        throw e
      }
    },
    async unregister() {
      deactivate() // fires onUp if held, so `want` must still be set
      want = undefined
    },
    async pause(p) {
      if (p === paused) return
      paused = p
      if (p) deactivate()
      else activate()
    },
    async dispose() {
      deactivate()
      want = undefined
    },
  }
}
