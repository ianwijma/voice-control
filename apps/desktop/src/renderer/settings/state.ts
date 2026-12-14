// Settings store for the settings window: load, local edits, debounced saves, refresh on
// `settings:changed`. Writes always send the WHOLE Settings object.
import { DEFAULT_SETTINGS, type Settings } from '../../shared/contracts'
import { errMsg } from './dom'

const SAVE_DELAY_MS = 400

let current: Settings = structuredClone(DEFAULT_SETTINGS)
let timer: number | undefined
let inflight = 0
let chain: Promise<void> = Promise.resolve()

const syncs = new Set<(s: Settings) => void>()
const statusSubs = new Set<(msg: string) => void>()

/** Fill gaps (older or partial files) from the defaults. */
function normalise(s: Settings): Settings {
  return {
    stt: { ...DEFAULT_SETTINGS.stt, ...s.stt },
    cleanup: { ...DEFAULT_SETTINGS.cleanup, ...s.cleanup },
    tts: { ...DEFAULT_SETTINGS.tts, ...s.tts },
    ai: {
      ...DEFAULT_SETTINGS.ai,
      ...s.ai,
      configDir: { ...DEFAULT_SETTINGS.ai.configDir, ...s.ai?.configDir },
    },
  }
}

export function settings(): Settings {
  return current
}

/** Run `fn` now and after every change (local or from another window). */
export function onSync(fn: (s: Settings) => void): void {
  syncs.add(fn)
  fn(current)
}

export function onStatus(fn: (msg: string) => void): void {
  statusSubs.add(fn)
}

function setStatus(msg: string): void {
  for (const fn of statusSubs) fn(msg)
}

function emit(): void {
  for (const fn of syncs) {
    try {
      fn(current)
    } catch (e) {
      console.error('settings sync failed', e)
    }
  }
}

function save(): Promise<void> {
  window.clearTimeout(timer)
  timer = undefined
  inflight++
  chain = chain.then(async () => {
    try {
      await window.vc.invoke('settings:set', current)
      setStatus('')
    } catch (e) {
      setStatus(`Could not save settings: ${errMsg(e)}`)
    } finally {
      inflight--
    }
  })
  return chain
}

/** Apply a change to a copy, show it at once and save (now, or after a short pause for typing). */
export function update(mutate: (s: Settings) => void, mode: 'now' | 'debounced' = 'now'): void {
  const next = structuredClone(current)
  mutate(next)
  current = next
  emit()
  if (mode === 'now') void save()
  else {
    window.clearTimeout(timer)
    timer = window.setTimeout(() => void save(), SAVE_DELAY_MS)
  }
}

/** Resolves once every pending edit is saved (used before "Run test", which reads saved settings). */
export function flush(): Promise<void> {
  return timer !== undefined ? save() : chain
}

/** Load settings and start listening for changes. Rejects if the first load fails. */
export async function initState(): Promise<void> {
  current = normalise(await window.vc.invoke('settings:get'))
  window.vc.on('settings:changed', (s) => {
    if (timer !== undefined || inflight > 0) return // our own edit is on its way; keep it
    current = normalise(s)
    emit()
  })
  emit()
}
