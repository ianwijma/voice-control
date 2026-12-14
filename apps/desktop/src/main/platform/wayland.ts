// Lane C: Wayland shortcuts, selection, insert. Stub from P1.
// On Wayland a GNOME custom shortcut runs `voice-control --<cmd>`; the 2nd instance
// forwards the flag and main's second-instance handler emits it on the command bus.
// registerShortcut ONLY writes that GNOME binding: never call onPress and never
// subscribe to ../commands (main already handles the bus; it would fire twice).
// Shortcut id -> command: 'toggle-stt' -> --toggle-stt, 'toggle-tts' -> --toggle-tts,
// 'esc' and 'stop' -> --stop.
// pauseShortcuts(true): clear the binding values (keep entries); false: restore them.
// init: remove a stale bare-Escape binding left by a crash (S1 RESULT "Esc cleanup paths").
// dispose: remove every binding this app added.
import type { Platform } from '../../shared/contracts'

export function createWaylandPlatform(): Platform {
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
