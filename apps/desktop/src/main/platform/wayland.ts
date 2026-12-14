// Lane C: Wayland shortcuts, selection, insert. Stub from P1.
// On Wayland a GNOME custom shortcut runs `voice-control --<id>`; the 2nd instance
// forwards it; implement registerShortcut by `onCommand(id, onPress)` from ../commands.
import type { Platform } from '../../shared/contracts'

export function createWaylandPlatform(): Platform {
  return {
    registerShortcut: async () => {},
    unregisterShortcut: async () => {},
    readSelection: async () => '',
    pasteText: async () => {},
    typeText: async () => {},
  }
}
