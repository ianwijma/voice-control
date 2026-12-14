// Type as you go: insert each final STT turn into the focused app as it arrives.
// Key typing drops non-ASCII on GNOME Wayland (spikes/selection-insert/RESULT.md), so each turn goes
// through the clipboard + the paste key instead. The user's clipboard (text only: images and rich
// formats are lost) is saved at the first turn and put back when the session ends, unless the user
// copied something meanwhile: then their newer copy is kept.
import { clipboard } from 'electron'
import { restoreClipboardText, withClipboardLock } from './clipboard-swap'

export interface TurnTyper {
  /** Queue a final turn, inserted in order. */
  push(rawTurn: string): void
  /** Wait for the queue, then end the clipboard session. */
  finish(): Promise<{ inserted: number; error: Error | null }>
  /** Drop queued turns (the one in progress completes), end the clipboard session. */
  cancel(): Promise<void>
}

export interface TurnTyperDeps {
  pasteKey: () => Promise<void>
  clean: (raw: string) => Promise<{ text: string; failed: string | null }>
  onCleanupFailed?: (reason: string) => void
  log: (msg: string) => void
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const logText = process.env['VC_LOG_TEXT'] === '1'
const toError = (e: unknown): Error => (e instanceof Error ? e : new Error(String(e)))

// The clipboard restore of the newest ended typer. A typer started right after (dictation failed and
// the user restarted at once) waits for it before saving "the user's clipboard", so it never saves
// the previous run's dictated text.
let lastEnd: Promise<void> = Promise.resolve()

export function startTurnTyper(deps: TurnTyperDeps): TurnTyper {
  const { pasteKey, clean, onCleanupFailed, log } = deps
  const prior = lastEnd
  let chain: Promise<void> = Promise.resolve()
  let cancelled = false
  let error: Error | null = null
  let inserted = 0
  let endPromise: Promise<void> | null = null
  let insertP: Promise<void> | null = null
  // After the first clean-up failure the rest of the session is inserted raw (no more waiting on a
  // clean-up that is probably hanging).
  let cleanupBroken = false
  // Clipboard session state: set by the first pasted turn.
  let started = false
  let saved = ''
  let lastWritten = ''

  async function insert(text: string): Promise<void> {
    if (!started) await prior
    await withClipboardLock(async () => {
      if (!started) {
        saved = await clipboard.readText()
        started = true
      } else {
        const cur = await clipboard.readText()
        if (cur !== lastWritten) {
          // The user copied something mid-dictation: restore their NEW copy at the end.
          saved = cur
          log('type clipboard changed by user; will restore their copy')
        }
      }
      await clipboard.writeText(text)
      lastWritten = text
      await sleep(50)
      if ((await clipboard.readText()) !== text) await clipboard.writeText(text)
      await pasteKey()
      await sleep(300)
    })
  }

  async function turn(raw: string): Promise<void> {
    if (cancelled || error) return
    const t0 = performance.now()
    let text = raw
    let failed: string | null = null
    let mode: 'ok' | 'failed' | 'off' = 'off'
    if (cleanupBroken) {
      mode = 'failed'
    } else {
      try {
        const r = await clean(raw)
        text = r.text
        failed = r.failed
        // 'off' also when clean-up returned the text unchanged (log label only).
        mode = failed === null ? (r.text === raw ? 'off' : 'ok') : 'failed'
      } catch (e) {
        failed = toError(e).message
        mode = 'failed'
      }
    }
    text = text.trim()
    if (failed !== null) {
      cleanupBroken = true
      if (text === '') text = raw.trim()
      try {
        onCleanupFailed?.(failed)
      } catch (e) {
        log(`type cleanup-failed callback threw: ${toError(e).message}`)
      }
    }
    if (cleanupBroken && text === '') text = raw.trim()
    if (text === '') return
    if (cancelled) return
    const out = inserted === 0 ? text : ` ${text}`
    try {
      insertP = insert(out)
      await insertP
      inserted++
      log(
        `type turn ${inserted} chars=${out.length} clean=${mode} ms=${Math.round(performance.now() - t0)}${logText ? ` text=${JSON.stringify(out)}` : ''}`,
      )
    } catch (e) {
      error = toError(e)
      log(`type turn failed: ${error.message}`)
    }
  }

  // Idempotent: finish() and cancel() (quit during a finish) share one restore.
  function endSession(): Promise<void> {
    if (!endPromise) {
      endPromise = doEnd()
      lastEnd = endPromise
    }
    return endPromise
  }

  async function doEnd(): Promise<void> {
    if (!started) return
    try {
      await withClipboardLock(async () => {
        const cur = await clipboard.readText()
        if (cur === lastWritten) {
          await restoreClipboardText(saved)
          log('type clipboard restored')
        } else {
          log('type clipboard kept-user-copy')
        }
      })
    } catch (e) {
      log(`type clipboard restore failed: ${toError(e).message}`)
    }
  }

  return {
    push(rawTurn) {
      if (cancelled || endPromise) return
      // Never rejects: a throw in one turn must not stop the restore or leave the caller waiting.
      chain = chain.then(() => turn(rawTurn)).catch((e) => log(`type turn crashed: ${toError(e).message}`))
    },
    async finish() {
      await chain
      await endSession()
      return { inserted, error }
    },
    cancel() {
      cancelled = true
      // Registered synchronously so a typer started right after waits for this restore.
      // Waits only for an insert in progress, not for a (maybe hanging) clean-up: that turn
      // returns without inserting once it sees `cancelled`.
      const end = (insertP ?? Promise.resolve()).catch(() => undefined).then(() => endSession())
      lastEnd = end
      return end
    },
  }
}
