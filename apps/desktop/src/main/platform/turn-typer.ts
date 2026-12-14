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

export function startTurnTyper(deps: TurnTyperDeps): TurnTyper {
  const { pasteKey, clean, onCleanupFailed, log } = deps
  let chain: Promise<void> = Promise.resolve()
  let cancelled = false
  let error: Error | null = null
  let inserted = 0
  let ended = false
  // Clipboard session state: set by the first pasted turn.
  let started = false
  let saved = ''
  let lastWritten = ''

  async function insert(text: string): Promise<void> {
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
    text = text.trim()
    if (failed !== null) {
      if (text === '') text = raw.trim()
      onCleanupFailed?.(failed)
    }
    if (text === '') return
    if (cancelled) return
    const out = inserted === 0 ? text : ` ${text}`
    try {
      await insert(out)
      inserted++
      log(
        `type turn ${inserted} chars=${out.length} clean=${mode} ms=${Math.round(performance.now() - t0)}${logText ? ` text=${JSON.stringify(out)}` : ''}`,
      )
    } catch (e) {
      error = toError(e)
      log(`type turn failed: ${error.message}`)
    }
  }

  async function endSession(): Promise<void> {
    if (ended) return
    ended = true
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
      if (cancelled || ended) return
      chain = chain.then(() => turn(rawTurn))
    },
    async finish() {
      await chain
      await endSession()
      return { inserted, error }
    },
    async cancel() {
      cancelled = true
      await chain
      await endSession()
    },
  }
}
