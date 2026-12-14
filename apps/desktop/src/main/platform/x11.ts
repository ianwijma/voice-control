// Lane C: X11 shortcuts, selection, insert (built, unverified).
// registerShortcut: globalShortcut grab that calls onPress (main passes
// `() => emitCommand(cmd)`); do not touch ../commands yourself.
import { execFile } from 'node:child_process'
import { clipboard } from 'electron'
import type { Platform } from '../../shared/contracts'
import { withClipboard } from './clipboard-swap'
import { createGlobalShortcuts } from './global-shortcuts'

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

function xdotool(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile('xdotool', args, (err, _out, stderr) => {
      if (!err) return resolve()
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') reject(new Error('xdotool not found: install xdotool'))
      else reject(new Error(`xdotool failed: ${String(stderr || err.message).trim()}`))
    })
  })
}

export function createX11Platform(): Platform {
  const shortcuts = createGlobalShortcuts()
  return {
    init: async () => {},
    dispose: async () => shortcuts.dispose(),
    registerShortcut: async (id, accel, onPress) => shortcuts.register(id, accel, onPress),
    unregisterShortcut: async (id) => shortcuts.unregister(id),
    pauseShortcuts: async (paused) => shortcuts.pause(paused),
    readSelection: async () => clipboard.selection?.readText() ?? '',
    pasteText: async (text) => {
      await withClipboard(async () => {
        await clipboard.writeText(text)
        await sleep(50)
        await xdotool(['key', '--clearmodifiers', 'shift+Insert'])
        await sleep(300)
      })
    },
    typeText: async (text) => {
      await xdotool(['type', '--clearmodifiers', '--delay', '5', '--', text])
    },
  }
}
