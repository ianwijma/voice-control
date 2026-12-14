// Provider API keys: status chips and the "Manage keys" box. Key values are write-only here.
import type { KeyProvider, KeyStatus } from '../../shared/contracts'
import { el, errMsg } from './dom'

export const KEY_NAMES: Record<KeyProvider, string> = {
  deepgram: 'Deepgram',
  cartesia: 'Cartesia',
  elevenlabs: 'ElevenLabs',
}

let status: KeyStatus = { deepgram: false, cartesia: false, elevenlabs: false }
let loaded = false
let failed = false
let weak = false
const subs = new Set<() => void>()

export function keyStatus(): KeyStatus {
  return status
}

/** True once the status was read successfully (a failed read counts as unknown, not as "no key"). */
export function keysLoaded(): boolean {
  return loaded && !failed
}

export function isKeyProvider(id: string): id is KeyProvider {
  return id === 'deepgram' || id === 'cartesia' || id === 'elevenlabs'
}

export function onKeys(fn: () => void): void {
  subs.add(fn)
}

function publish(next: KeyStatus): void {
  status = next
  loaded = true
  failed = false
  for (const fn of subs) fn()
}

export async function loadKeys(): Promise<void> {
  // Weak protection (no system keyring) is a warning only; a failed read counts as "not weak".
  weak = await window.vc.invoke('keys:weak').catch(() => false)
  try {
    publish(await window.vc.invoke('keys:status'))
  } catch (e) {
    console.error('keys:status failed', e)
    loaded = true
    failed = true
    for (const fn of subs) fn()
  }
}

/** Chip "Name: key set / no key yet"; keeps itself current. */
export function keyChip(provider: KeyProvider): HTMLElement {
  const chip = el('span')
  const paint = (): void => {
    const ok = status[provider]
    chip.className = failed ? 'chip busy' : ok ? 'chip ok' : 'chip bad'
    chip.textContent = `${KEY_NAMES[provider]}: ${failed ? 'unknown (could not read)' : ok ? 'key set' : 'no key yet'}`
  }
  onKeys(paint)
  paint()
  return chip
}

function keyRow(provider: KeyProvider): HTMLElement {
  const input = el('input', {
    class: 'field',
    type: 'password',
    autocomplete: 'off',
    spellcheck: 'false',
    'aria-label': `${KEY_NAMES[provider]} API key`,
  })
  const save = el('button', { class: 'btn sm go', type: 'button', text: 'Save', disabled: true })
  const remove = el('button', { class: 'btn sm', type: 'button', text: 'Remove' })
  const msg = el('span', { class: 'kr-msg', role: 'status' })

  const paint = (): void => {
    const stored = status[provider]
    input.placeholder = failed
      ? 'Could not read key status; paste a key to set it'
      : stored
        ? '•••••••••••• (stored; paste a new key to replace)'
        : 'Paste API key'
    remove.hidden = !stored && !failed
  }
  const busy = (b: boolean): void => {
    save.disabled = b || input.value.trim() === ''
    remove.disabled = b
    input.disabled = b
  }
  const run = async (key: string | null): Promise<void> => {
    busy(true)
    msg.textContent = ''
    try {
      publish(await window.vc.invoke('keys:set', { provider, key }))
      input.value = ''
    } catch (e) {
      msg.textContent = `Failed: ${errMsg(e)}`
    } finally {
      busy(false)
    }
  }
  input.addEventListener('input', () => {
    save.disabled = input.value.trim() === ''
  })
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !save.disabled) void run(input.value.trim())
  })
  save.addEventListener('click', () => void run(input.value.trim()))
  remove.addEventListener('click', () => void run(null))
  onKeys(paint)
  paint()
  return el('div', { class: 'kr' }, el('span', { text: KEY_NAMES[provider] }), input, save, remove, msg)
}

/** Collapsible box with one row per provider. `id` is the anchor for "Open Provider keys". */
export function keysBox(id: string, providers: KeyProvider[]): HTMLElement {
  const box = el('div', { class: 'keys', id, 'data-keys': providers.join(','), hidden: true })
  for (const p of providers) box.append(keyRow(p))
  return box
}

/** "Provider keys" block: chips, a Manage keys toggle and the box. */
export function keysSection(id: string, providers: KeyProvider[], note: string): HTMLElement[] {
  const box = keysBox(id, providers)
  const toggle = el('button', { class: 'btn', type: 'button', text: 'Manage keys', 'aria-controls': id })
  toggle.addEventListener('click', () => {
    box.hidden = !box.hidden
  })
  const warning = el('div', {
    class: 'note warn',
    role: 'status',
    text: 'Keys are weakly protected on this machine (no system keyring).',
    hidden: !weak,
  })
  return [
    el('div', { class: 'label', text: 'Provider keys' }),
    el('div', { class: 'row' }, ...providers.map(keyChip)),
    warning,
    el('div', { class: 'row spaced' }, toggle, el('span', { class: 'note inline', text: note })),
    box,
  ]
}
