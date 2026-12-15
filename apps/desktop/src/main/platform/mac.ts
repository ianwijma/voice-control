// Lane C: macOS shortcuts, selection, insert (built, partly verified on macOS 26: S3 scripted probe, see spikes/macos/RESULT.md).
// Needs Accessibility permission (System Events keystrokes).
// registerShortcut: globalShortcut that calls onPress (main passes
// `() => emitCommand(cmd)`); do not touch ../commands yourself.
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { clipboard } from 'electron'
import type { Platform } from '../../shared/contracts'
import { withClipboard } from './clipboard-swap'
import { createGlobalShortcuts } from './global-shortcuts'
import { copySelection, WAIT_MODIFIERS_JXA } from './mac-selection'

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

function runModifierWait(): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('osascript', ['-l', 'JavaScript', '-e', WAIT_MODIFIERS_JXA], { timeout: 3000 }, (err, out, stderr) => {
      if (err) reject(new Error(String(stderr || err.message).trim()))
      else resolve(String(out))
    })
  })
}

export function createMacPlatform(): Platform {
  const shortcuts = createGlobalShortcuts()
  // Key presses need the manual checks in spikes/macos/MANUAL-CHECKS.md
  const pasteKey = (): Promise<void> => keystrokeCmd('v')
  return {
    init: async () => {},
    dispose: async () => shortcuts.dispose(),
    registerShortcut: async (id, accel, onPress) => shortcuts.register(id, accel, onPress),
    unregisterShortcut: async (id) => shortcuts.unregister(id),
    pauseShortcuts: async (paused) => shortcuts.pause(paused),
    readSelection: () =>
      withClipboard(() =>
        copySelection({
          runModifierWait,
          writeClipboard: (t) => clipboard.writeText(t),
          readClipboard: () => clipboard.readText(),
          sendCopy: () => keystrokeCmd('c'),
          sleep,
          newSentinel: () => `vc-sentinel-${randomUUID()}`,
          log: (m) => console.log(`[vc] ${m}`),
        }),
      ),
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
