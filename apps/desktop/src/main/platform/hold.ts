// V6: hold-to-talk key source. Wayland: portal GlobalShortcuts Activated/Deactivated.
// X11 + mac: Electron globalShortcut (key down) + uiohook-napi (key up).
import type { Accelerator } from '../../shared/contracts'
import { createPortalHold } from './hold-portal'
import { createUiohookHold } from './hold-uiohook'

export interface HoldShortcut {
  /** Bind accel. onDown fires once per hold (key repeat ignored), onUp once on release. Replaces any earlier binding. Rejects if the backend cannot work (then the caller falls back to toggle). */
  register(accel: Accelerator, onDown: () => void, onUp: () => void, onLost?: () => void): Promise<void>
  unregister(): Promise<void>
  /** Shortcut recorder: release the binding while true, restore it on false. */
  pause(paused: boolean): Promise<void>
  dispose(): Promise<void>
}

export function createHoldShortcut(log: (msg: string) => void): HoldShortcut {
  if (process.platform === 'linux' && process.env['XDG_SESSION_TYPE'] === 'wayland') {
    return createPortalHold(log)
  }
  return createUiohookHold(log)
}
