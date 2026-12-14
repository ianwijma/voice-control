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
    general: { ...DEFAULT_SETTINGS.general, ...s.general },
    favourites: Array.isArray(s.favourites) ? s.favourites.filter((k) => typeof k === 'string') : [],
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

/** Edits not yet handed to `settings:set`. */
let dirty = false
/** Things with their own pending (throttled) edit register here; run before the exit flush. */
const flushHooks = new Set<() => void>()
export function onBeforeFlush(fn: () => void): void {
  flushHooks.add(fn)
}

/**
 * The window is going away (main destroys it on close): send every pending edit at once,
 * straight to IPC (not through the save chain, which resolves later). The message is queued
 * synchronously, so main still receives and saves it after the renderer is gone.
 */
function flushOnExit(): void {
  for (const fn of flushHooks) fn()
  if (!dirty) return
  window.clearTimeout(timer)
  timer = undefined
  dirty = false
  window.vc.invoke('settings:set', current).catch((e: unknown) => console.error('exit save failed', errMsg(e)))
}
window.addEventListener('pagehide', flushOnExit)
window.addEventListener('beforeunload', flushOnExit)
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushOnExit()
})

function save(): Promise<void> {
  window.clearTimeout(timer)
  timer = undefined
  inflight++
  chain = chain.then(async () => {
    try {
      dirty = false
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
  dirty = true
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
