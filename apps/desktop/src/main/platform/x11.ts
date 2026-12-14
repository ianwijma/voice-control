// Lane C: X11 shortcuts, selection, insert. Stub from P1.
import type { Platform } from '../../shared/contracts'

export function createX11Platform(): Platform {
  return {
    init: async () => {},
    dispose: async () => {},
    registerShortcut: async () => {},
    unregisterShortcut: async () => {},
    readSelection: async () => '',
    pasteText: async () => {},
    typeText: async () => {},
  }
}
