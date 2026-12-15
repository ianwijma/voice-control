// Lane C (macOS): read the selection with a synthetic Cmd+C, but only once the user's shortcut keys are up.
// The read-aloud shortcut fires on key down, so Ctrl/Alt/Shift/Cmd are usually still held; System Events merges
// held keys into the synthetic press (Cmd+Ctrl+Alt+C). If the keys stay down, or the state cannot be read,
// no Cmd+C is sent and the read fails with a clear message (the orchestrator shows it as a TTS error).
// No electron import here, so this file is unit-tested (mac-selection.test.ts).

/** NSEvent modifier flag bits: Shift (17), Control (18), Option (19), Command (20). */
export const MODIFIER_MASK = (1 << 17) | (1 << 18) | (1 << 19) | (1 << 20)
export const MODIFIER_WAIT_MS = 1000

/** JXA for `osascript -l JavaScript`: polls the physical modifier state (no Apple Events, no permission).
 * Prints `clear` once Shift/Ctrl/Alt/Cmd are all up, or `held` after MODIFIER_WAIT_MS. */
export const WAIT_MODIFIERS_JXA = `ObjC.import('AppKit');
const mask = ${MODIFIER_MASK};
const end = Date.now() + ${MODIFIER_WAIT_MS};
while (($.NSEvent.modifierFlags & mask) !== 0 && Date.now() < end) delay(0.02);
($.NSEvent.modifierFlags & mask) === 0 ? 'clear' : 'held'`

export interface SelectionDeps {
  /** Runs WAIT_MODIFIERS_JXA and resolves with its stdout. May reject (osascript missing, timeout, ...). */
  runModifierWait: () => Promise<string>
  writeClipboard: (text: string) => Promise<void>
  readClipboard: () => Promise<string>
  /** Sends Cmd+C to the focused app. */
  sendCopy: () => Promise<void>
  sleep: (ms: number) => Promise<void>
  newSentinel: () => string
  now?: () => number
  log?: (msg: string) => void
}

export async function waitForModifierRelease(deps: Pick<SelectionDeps, 'runModifierWait' | 'log'>): Promise<void> {
  let out: string
  try {
    out = (await deps.runModifierWait()).trim()
  } catch (e) {
    const msg = `cannot check the shortcut keys (${e instanceof Error ? e.message : String(e)}); no copy sent`
    deps.log?.(`mac readSelection: ${msg}`)
    throw new Error(msg)
  }
  if (out === 'clear') return
  const msg =
    out === 'held'
      ? `shortcut keys still held after ${MODIFIER_WAIT_MS / 1000} s; release them and try again`
      : `unexpected key check result ${JSON.stringify(out)}; no copy sent`
  deps.log?.(`mac readSelection: ${msg}`)
  throw new Error(msg)
}

/** Waits for the modifiers, then sets a sentinel, sends Cmd+C and returns the copied text ('' if nothing came).
 * Call inside the clipboard mutex + restore (withClipboard). */
export async function copySelection(deps: SelectionDeps): Promise<string> {
  await waitForModifierRelease(deps)
  // Sentinel only now: a user copy during the wait must not be mistaken for the selection.
  const sentinel = deps.newSentinel()
  await deps.writeClipboard(sentinel)
  await deps.sendCopy()
  const now = deps.now ?? Date.now
  const end = now() + 500
  while (now() < end) {
    const text = await deps.readClipboard()
    if (text !== sentinel) return text
    await deps.sleep(25)
  }
  return ''
}
