// Lane C: Electron globalShortcut bookkeeping shared by the X11 and mac backends.
import { globalShortcut } from 'electron'
import type { Accelerator, ShortcutId } from '../../shared/contracts'

export function createGlobalShortcuts() {
  const map = new Map<ShortcutId, { accel: Accelerator; onPress: () => void }>()
  let paused = false

  function grab(accel: Accelerator, onPress: () => void): void {
    if (!globalShortcut.register(accel, onPress)) {
      throw new Error(`Could not register global shortcut ${accel} (already taken?)`)
    }
  }

  return {
    register(id: ShortcutId, accel: Accelerator, onPress: () => void): void {
      const prev = map.get(id)
      if (prev && !paused) globalShortcut.unregister(prev.accel)
      map.set(id, { accel, onPress })
      if (!paused) grab(accel, onPress)
    },
    unregister(id: ShortcutId): void {
      const cur = map.get(id)
      if (!cur) return
      if (!paused) globalShortcut.unregister(cur.accel)
      map.delete(id)
    },
    pause(value: boolean): void {
      if (value === paused) return
      paused = value
      for (const { accel, onPress } of map.values()) {
        if (value) globalShortcut.unregister(accel)
        else grab(accel, onPress)
      }
    },
    dispose(): void {
      for (const { accel } of map.values()) globalShortcut.unregister(accel)
      map.clear()
      paused = false
    },
  }
}
