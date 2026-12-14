// Lane C: platform dev task. Run: pnpm task platform --dev-lock step=shortcut wait=20
// Args (key=value, anything else ignored): step=read|paste|type|shortcut|turns (repeatable,
// default read paste type), accel=<Electron accel> (Ctrl+Alt+Shift+J), wait=<s> (20),
// delay=<s> before read/paste/type/turns (3), text=<text> (hello).
// step=turns: text="a|b|c" is pushed as final turns through the type-as-you-go typer,
// gap=<s> apart (2); copy=<n>:<TEXT> writes TEXT to the clipboard right after turn n is pasted.
// Note: platform.init/dispose are not run by main for tasks; this task runs them itself.
// On Wayland the shortcut step needs --dev-lock: quit the real app first, so the 2nd
// instance's `voice-control --toggle-stt` reaches this process and the command bus.
import { clipboard } from 'electron'
import { emitCommand, onCommand } from '../commands'
import { createPlatform } from '../platform'
import { startTurnTyper } from '../platform/turn-typer'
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
      } else if (step === 'turns') {
        // Type-as-you-go: push each `|` part as a final turn, `gap` seconds apart.
        await sleep(delay * 1000)
        ctx.log('READY turns')
        const parts = (opts['text'] ?? 'a|b|c').split('|')
        const gap = Number(opts['gap'] ?? '2')
        const copyAt = opts['copy'] ? Number(opts['copy'].split(':')[0]) : 0
        const copyText = opts['copy'] ? opts['copy'].slice(opts['copy'].indexOf(':') + 1) : ''
        const before = await clipboard.readText()
        const t0 = performance.now()
        let pasted = 0
        const typer = startTurnTyper({
          pasteKey: async () => {
            await platform.pasteKey()
            pasted++
            ctx.log(`TURN ${pasted} pasted t=${Math.round(performance.now() - t0)}`)
            if (pasted === copyAt) {
              // Outside the clipboard lock (not awaited), like a real copy in another app. 150 ms is
              // after the paste (the target app reads the clipboard at once) and before the lock's
              // 300 ms hold ends, so the next insert or the final restore always sees it, for any
              // gap and for the last turn too.
              void sleep(150).then(() => {
                clipboard.writeText(copyText)
                ctx.log(`COPY simulated user copy after turn ${pasted}`)
              })
            }
          },
          clean: async (t) => ({ text: t, failed: null }),
          log: (m) => ctx.log(m),
        })
        for (let i = 0; i < parts.length; i++) {
          if (i > 0) await sleep(gap * 1000)
          typer.push(parts[i] as string)
        }
        const r = await typer.finish()
        ctx.log(`TURNS done inserted=${r.inserted}${r.error ? ` error=${r.error.message}` : ''}`)
        const after = await clipboard.readText()
        const verdict =
          copyAt > 0
            ? after === copyText
              ? 'kept user copy'
              : 'UNEXPECTED (user copy lost)'
            : after === before
              ? 'restored'
              : 'CHANGED (not restored)'
        ctx.log(`CLIPBOARD ${verdict}`)
      } else {
        ctx.log(`unknown step: ${step}`)
      }
    }
  } finally {
    await platform.dispose()
  }
}) satisfies DevTask
