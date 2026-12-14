// Lane C: Wayland shortcuts, selection, insert.
// On Wayland a GNOME custom shortcut runs `voice-control --<cmd>`; the 2nd instance
// forwards the flag and main's second-instance handler emits it on the command bus.
// registerShortcut ONLY writes that GNOME binding: never call onPress and never
// subscribe to ../commands (main already handles the bus; it would fire twice).
// Shortcut id -> command: 'toggle-stt' -> --toggle-stt, 'toggle-tts' -> --toggle-tts,
// 'esc' and 'stop' -> --stop.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app, clipboard } from 'electron'
import { COMMAND_FLAGS, type Accelerator, type Platform, type ShortcutId } from '../../shared/contracts'
import { withClipboard } from './clipboard-swap'
import { addEntry, removeAllOwn, removeEntry, setBinding, toGnomeAccel } from './gnome-keys'
import { sendChord } from './mutter'

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

const FLAG_FOR: Record<ShortcutId, string> = {
  'toggle-stt': COMMAND_FLAGS['toggle-stt'],
  'toggle-tts': COMMAND_FLAGS['toggle-tts'],
  esc: COMMAND_FLAGS.stop,
  stop: COMMAND_FLAGS.stop,
}

function launcher(): string {
  const env = process.env['VC_LAUNCHER']
  if (env) return env
  const bundled = join(app.getAppPath(), 'bin', 'voice-control')
  return existsSync(bundled) ? bundled : 'voice-control'
}

const shellQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

export function createWaylandPlatform(): Platform {
  const bindings = new Map<ShortcutId, string>()
  let paused = false

  return {
    init: async () => {
      await removeAllOwn()
    },
    dispose: async () => {
      bindings.clear()
      await removeAllOwn()
    },
    registerShortcut: async (id, accel: Accelerator) => {
      const binding = toGnomeAccel(accel)
      bindings.set(id, binding)
      await addEntry(id, `voice-control ${id}`, `${shellQuote(launcher())} ${FLAG_FOR[id]}`, paused ? '' : binding)
    },
    unregisterShortcut: async (id) => {
      bindings.delete(id)
      await removeEntry(id)
    },
    pauseShortcuts: async (value) => {
      paused = value
      for (const [id, binding] of bindings) await setBinding(id, value ? '' : binding)
    },
    readSelection: async () => clipboard.selection?.readText() ?? '',
    pasteText: async (text) => {
      await withClipboard(async () => {
        await clipboard.writeText(text)
        await sleep(50)
        await sendChord(['shift', 'insert'])
        await sleep(300)
      })
    },
    typeText: async () => {
      throw new Error(
        'typeText is not supported on GNOME Wayland: Mutter keysym typing drops non-ASCII (S2). Use pasteText. Type mode is planned for V0.',
      )
    },
  }
}
