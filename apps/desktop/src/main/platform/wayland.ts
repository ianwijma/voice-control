// Lane C: Wayland shortcuts, selection, insert. Stub from P1.
// On Wayland a GNOME custom shortcut runs `voice-control --<id>`; the 2nd instance
// forwards it; implement registerShortcut by `onCommand(id, onPress)` from ../commands.
// Both the 'esc' and the 'stop' shortcut ids map to `voice-control --stop`.
// init: remove a stale bare-Escape binding left by a crash (S1 RESULT "Esc cleanup paths").
// dispose: remove every binding this app added.
import type { Platform } from '../../shared/contracts'

export function createWaylandPlatform(): Platform {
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
