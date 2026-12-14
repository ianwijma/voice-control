// Lane C: macOS shortcuts, selection, insert (built, unverified).
// Needs Accessibility permission (System Events keystrokes).
// registerShortcut: globalShortcut that calls onPress (main passes
// `() => emitCommand(cmd)`); do not touch ../commands yourself.
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { clipboard } from 'electron'
import type { Platform } from '../../shared/contracts'
import { withClipboard } from './clipboard-swap'
import { createGlobalShortcuts } from './global-shortcuts'

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

function osascript(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile('osascript', args, (err, _out, stderr) => {
      if (err) reject(new Error(`osascript failed: ${String(stderr || err.message).trim()}`))
      else resolve()
    })
  })
}

const keystrokeCmd = (key: string) =>
  osascript(['-e', `tell application "System Events" to keystroke "${key}" using command down`])

export function createMacPlatform(): Platform {
  const shortcuts = createGlobalShortcuts()
  // unverified: S3 not run
  const pasteKey = (): Promise<void> => keystrokeCmd('v')
  return {
    init: async () => {},
    dispose: async () => shortcuts.dispose(),
    registerShortcut: async (id, accel, onPress) => shortcuts.register(id, accel, onPress),
    unregisterShortcut: async (id) => shortcuts.unregister(id),
    pauseShortcuts: async (paused) => shortcuts.pause(paused),
    readSelection: () =>
      withClipboard(async () => {
        const sentinel = `vc-sentinel-${randomUUID()}`
        await clipboard.writeText(sentinel)
        await keystrokeCmd('c')
        const end = Date.now() + 500
        while (Date.now() < end) {
          const now = await clipboard.readText()
          if (now !== sentinel) return now
          await sleep(25)
        }
        return ''
      }),
    pasteText: async (text) => {
      await withClipboard(async () => {
        await clipboard.writeText(text)
        await sleep(50)
        await pasteKey()
        await sleep(300)
      })
    },
    pasteKey,
    typeText: async (text) => {
      await osascript([
        '-e',
        'on run argv',
        '-e',
        'tell application "System Events" to keystroke (item 1 of argv)',
        '-e',
        'end run',
        '--',
        text,
      ])
    },
  }
}
