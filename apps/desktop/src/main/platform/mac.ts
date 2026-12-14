// Lane C: macOS shortcuts, selection, insert. Stub from P1.
import type { Platform } from '../../shared/contracts'

export function createMacPlatform(): Platform {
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
