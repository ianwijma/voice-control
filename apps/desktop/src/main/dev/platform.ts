// Lane C: platform dev task. Run: pnpm task platform --dev-lock step=shortcut wait=20
// Args (key=value, anything else ignored): step=read|paste|type|shortcut (repeatable,
// default read paste type), accel=<Electron accel> (Ctrl+Alt+Shift+J), wait=<s> (20),
// delay=<s> before read/paste/type (3), text=<text> (hello).
// Note: platform.init/dispose are not run by main for tasks; this task runs them itself.
// On Wayland the shortcut step needs --dev-lock: quit the real app first, so the 2nd
// instance's `voice-control --toggle-stt` reaches this process and the command bus.
import { emitCommand, onCommand } from '../commands'
import { createPlatform } from '../platform'
import type { DevTask } from './types'

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))

export default (async (ctx) => {
  const steps: string[] = []
  const opts: Record<string, string> = {}
  for (const a of ctx.args) {
    const i = a.indexOf('=')
    if (i <= 0) continue
    const k = a.slice(0, i)
    const v = a.slice(i + 1)
    if (k === 'step') steps.push(v)
    else opts[k] = v
  }
  if (steps.length === 0) steps.push('read', 'paste', 'type')
  const accel = opts['accel'] ?? 'Ctrl+Alt+Shift+J'
  const wait = Number(opts['wait'] ?? '20')
  const delay = Number(opts['delay'] ?? '3')
  const text = opts['text'] ?? 'hello'
  const platform = createPlatform()

  await platform.init()
  try {
    for (const step of steps) {
      if (step === 'shortcut') {
        ctx.log('note: on Wayland, quit the real app and run with --dev-lock to receive GNOME shortcuts')
        const off = onCommand('toggle-stt', () => ctx.log('SHORTCUT toggle-stt'))
        try {
          await platform.registerShortcut('toggle-stt', accel, () => emitCommand('toggle-stt'))
          ctx.log(`READY shortcut ${accel}`)
          await sleep(wait * 1000)
        } finally {
          off()
          await platform.unregisterShortcut('toggle-stt')
        }
      } else if (step === 'read') {
        await sleep(delay * 1000)
        ctx.log('READY read')
        try {
          ctx.log(`SELECTION ${JSON.stringify(await platform.readSelection())}`)
        } catch (e) {
          ctx.log(`READ ERROR ${msg(e)}`)
        }
      } else if (step === 'paste') {
        await sleep(delay * 1000)
        ctx.log('READY paste')
        try {
          await platform.pasteText(text)
          ctx.log('PASTED ok')
        } catch (e) {
          ctx.log(`PASTE ERROR ${msg(e)}`)
        }
      } else if (step === 'type') {
        await sleep(delay * 1000)
        ctx.log('READY type')
        try {
          await platform.typeText(text)
          ctx.log('TYPED ok')
        } catch (e) {
          ctx.log(`TYPE ERROR ${msg(e)}`)
        }
      } else {
        ctx.log(`unknown step: ${step}`)
      }
    }
  } finally {
    await platform.dispose()
  }
}) satisfies DevTask
