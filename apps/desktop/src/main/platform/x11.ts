// Lane C: X11 shortcuts, selection, insert. Stub from P1.
// registerShortcut: globalShortcut grab that calls onPress (main passes
// `() => emitCommand(cmd)`); do not touch ../commands yourself.
import type { Platform } from '../../shared/contracts'

export function createX11Platform(): Platform {
  return {
    init: async () => {},
    dispose: async () => {},
    registerShortcut: async () => {},
    unregisterShortcut: async () => {},
    pauseShortcuts: async () => {},
    readSelection: async () => '',
    pasteText: async () => {},
    typeText: async () => {},
  }
}
