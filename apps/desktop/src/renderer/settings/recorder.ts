// Global shortcut recorder. Produces Electron accelerators ("Ctrl+Shift+A") and pauses the
// registered global shortcuts while recording, so an already-bound combo can be captured.
import type { Accelerator } from '../../shared/contracts'
import { el } from './dom'

/* shortcuts:pause calls run strictly in order so true/false never race */
let pauseChain: Promise<void> = Promise.resolve()
function setPaused(paused: boolean): void {
  pauseChain = pauseChain
    .then(() => window.vc.invoke('shortcuts:pause', paused))
    .catch((e: unknown) => console.error('shortcuts:pause failed', e))
}

const NAMED: Record<string, string> = {
  Space: 'Space',
  Enter: 'Return',
  NumpadEnter: 'Return',
  Tab: 'Tab',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Insert: 'Insert',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Minus: '-',
  Equal: '=',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  BracketLeft: '[',
  BracketRight: ']',
  Backquote: '`',
}

/** Numpad keys (except Enter) have no name the GNOME shortcut converter accepts. */
const isNumpad = (e: KeyboardEvent): boolean => e.code.startsWith('Numpad') && e.code !== 'NumpadEnter'

/**
 * Electron key name for a KeyboardEvent, or null for a pure modifier / unknown key.
 * Letters and digits follow the user's layout (`key`), so AZERTY Ctrl+Alt+A records A;
 * `code` is only the fallback for layouts whose letters are not ASCII (Cyrillic, ...).
 */
function keyName(e: KeyboardEvent): string | null {
  const c = e.code
  if (/^Key[A-Z]$/.test(c)) return /^[a-zA-Z]$/.test(e.key) ? e.key.toUpperCase() : c.slice(3)
  if (/^Digit\d$/.test(c)) return /^\d$/.test(e.key) ? e.key : c.slice(5)
  if (/^F\d{1,2}$/.test(c)) return c
  return NAMED[c] ?? null
}

/** Accelerator from a key event, or null while it is only modifiers. `needMod` = reason it is not valid. */
export function acceleratorFrom(e: KeyboardEvent): { accel: Accelerator | null; hint: string } {
  const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Super'].filter(
    (m): m is string => typeof m === 'string',
  )
  if (isNumpad(e)) return { accel: null, hint: 'Numpad keys are not supported. Use another key.' }
  const key = keyName(e)
  if (key === null) return { accel: null, hint: mods.length > 0 ? `${mods.join('+')}+...` : '' }
  const isFn = /^F\d{1,2}$/.test(key)
  if (mods.length === 0 && !isFn) return { accel: null, hint: 'Add Ctrl, Alt or Super' }
  if (!isFn && mods.length > 0 && !e.ctrlKey && !e.altKey && !e.metaKey) return { accel: null, hint: 'Shift alone is not enough: add Ctrl, Alt or Super' }
  return { accel: [...mods, key].join('+'), hint: '' }
}

function chips(accel: string): HTMLElement[] {
  return accel.split('+').map((k) => el('kbd', { class: 'kbd', text: k }))
}

export interface Recorder {
  root: HTMLElement
  /** Show this accelerator (from settings). */
  set(accel: Accelerator): void
}

const active = new Set<() => void>()
/** Stop every recorder (page switch). */
export function stopAllRecorders(): void {
  for (const stop of [...active]) stop()
}
window.addEventListener('blur', stopAllRecorders)
window.addEventListener('pagehide', stopAllRecorders)

/** `defaultAccel`: what "Reset" puts back (the shortcut must never be empty). */
export function createRecorder(
  label: string,
  defaultAccel: Accelerator,
  onChange: (accel: Accelerator) => void,
): Recorder {
  const display = el('div', { class: 'field keyfield', role: 'textbox', 'aria-readonly': 'true', 'aria-label': label })
  const recBtn = el('button', { class: 'btn rec-btn', type: 'button', text: 'Record' })
  const clrBtn = el('button', { class: 'btn clr-btn', type: 'button', text: 'Reset' })
  const root = el('div', { class: 'row rec' }, display, recBtn, clrBtn)

  let value = ''
  let recording = false
  let hint = ''

  const paint = (): void => {
    display.replaceChildren()
    if (recording) {
      display.append(el('span', { class: 'ph', text: hint || 'Press the combination...' }))
    } else if (value) {
      display.append(...chips(value))
    } else {
      display.append(el('span', { class: 'ph', text: 'Not set' }))
    }
    recBtn.classList.toggle('rec-on', recording)
    recBtn.textContent = recording ? 'Recording...' : 'Record'
  }

  function onKey(e: KeyboardEvent): void {
    e.preventDefault()
    e.stopPropagation()
    if (e.repeat) return
    if (e.key === 'Escape') {
      stop()
      return
    }
    const { accel, hint: h } = acceleratorFrom(e)
    if (accel === null) {
      hint = h
      paint()
      return
    }
    stop()
    value = accel
    paint()
    onChange(accel)
  }

  function stop(): void {
    if (!recording) return
    recording = false
    hint = ''
    document.removeEventListener('keydown', onKey, true)
    active.delete(stop)
    setPaused(false)
    paint()
  }

  function start(): void {
    stopAllRecorders()
    recording = true
    hint = ''
    active.add(stop)
    setPaused(true)
    document.addEventListener('keydown', onKey, true)
    paint()
  }

  recBtn.addEventListener('click', () => (recording ? stop() : start()))
  clrBtn.addEventListener('click', () => {
    stop()
    value = defaultAccel
    paint()
    onChange(defaultAccel)
  })
  paint()

  return {
    root,
    set(accel) {
      if (accel === value) return
      value = accel
      paint()
    },
  }
}
