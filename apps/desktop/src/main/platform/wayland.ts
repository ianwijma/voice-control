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
  const pasteKey = (): Promise<void> => sendChord(['shift', 'insert'])
  // TEST-ONLY (VC_TEST_NO_GNOME_BINDINGS=1, never set in normal use). GNOME shortcuts are one shared
  // dconf list per user, and init/dispose delete every voice-control entry in it. A test run would
  // therefore overwrite the shortcuts of another running instance, so tests skip all binding work.
  // Drive the test instance with second-instance flags (`voice-control --toggle-stt`) instead.
  const noBindings = process.env['VC_TEST_NO_GNOME_BINDINGS'] === '1'

  return {
    init: async () => {
      if (!noBindings) await removeAllOwn()
    },
    dispose: async () => {
      bindings.clear()
      if (!noBindings) await removeAllOwn()
    },
    registerShortcut: async (id, accel: Accelerator) => {
      if (noBindings) return
      const binding = toGnomeAccel(accel)
      bindings.set(id, binding)
      await addEntry(id, `voice-control ${id}`, `${shellQuote(launcher())} ${FLAG_FOR[id]}`, paused ? '' : binding)
    },
    unregisterShortcut: async (id) => {
      if (noBindings) return
      bindings.delete(id)
      await removeEntry(id)
    },
    pauseShortcuts: async (value) => {
      paused = value
      if (noBindings) return
      for (const [id, binding] of bindings) await setBinding(id, value ? '' : binding)
    },
    readSelection: async () => clipboard.selection?.readText() ?? '',
    pasteText: async (text) => {
      await withClipboard(async () => {
        await clipboard.writeText(text)
        await sleep(50)
        await pasteKey()
        await sleep(300)
      })
    },
    pasteKey,
    typeText: async () => {
      throw new Error(
        'typeText is not supported on GNOME Wayland: Mutter keysym typing drops non-ASCII (S2). Type mode uses per-turn paste (pasteKey) instead.',
      )
    },
  }
}
