// Local models in the pickers (V3): Get / Cancel buttons, download bar, live progress.
// State lives here (not in a picker) so it survives list rebuilds and is shared by every picker of a kind.
import type { CatalogItem, ModelKind, ModelProgress } from '../../shared/contracts'
import { el, errMsg } from './dom'

interface Active {
  pct: number
  error?: string
  running: boolean
}

const store = new Map<string, Active>()
const subs = new Set<(p: ModelProgress, structural: boolean) => void>()
let listening = false

const keyOf = (kind: ModelKind, archive: string): string => `${kind}:${archive}`

function listen(): void {
  if (listening) return
  listening = true
  window.vc.on('models:progress', (p) => {
    const key = keyOf(p.kind, p.archive)
    const before = store.get(key)
    let structural: boolean
    if (p.state === 'downloading') {
      structural = !before?.running
      store.set(key, { pct: p.pct, running: true })
    } else {
      structural = true
      if (p.state === 'error') store.set(key, { pct: 0, running: false, error: p.error ?? 'Download failed' })
      else store.delete(key)
    }
    for (const fn of subs) fn(p, structural)
  })
}

/** Subscribe to progress. `structural` = rows must be rebuilt (a download started or ended), else patch bars in place. */
export function onModelProgress(fn: (p: ModelProgress, structural: boolean) => void): void {
  listen()
  subs.add(fn)
}

/** Learn about downloads already running in main (settings window reopened mid-download). */
export function seedModels(kind: ModelKind, rows: readonly CatalogItem[]): void {
  for (const r of rows) {
    if (r.archive === undefined) continue
    const key = keyOf(kind, r.archive)
    if (r.downloading !== undefined) {
      if (!store.get(key)?.running) store.set(key, { pct: r.downloading, running: true })
    } else if (store.get(key)?.running) {
      store.delete(key) // finished while we were not listening
    }
  }
}

export interface LocalState {
  /** True for rows of a local provider (they carry `downloaded`). */
  local: boolean
  installed: boolean
  running: boolean
  pct: number
  error?: string
}

export function localState(kind: ModelKind, row: CatalogItem): LocalState {
  if (row.downloaded === undefined || row.archive === undefined) {
    return { local: false, installed: true, running: false, pct: 0 }
  }
  const a = store.get(keyOf(kind, row.archive))
  return {
    local: true,
    installed: row.downloaded,
    running: a?.running ?? false,
    pct: a?.pct ?? 0,
    ...(a?.error ? { error: a.error } : {}),
  }
}

/** Get / Cancel button of a local row (null when installed). Clicks never reach the row. */
export function actionButton(kind: ModelKind, row: CatalogItem, st: LocalState, rerender: () => void): HTMLElement | null {
  if (!st.local || st.installed) return null
  const btn = el('button', { class: 'btn sm', type: 'button', text: st.running ? 'Cancel' : 'Get' })
  btn.dataset['act'] = st.running ? 'cancel' : 'get'
  btn.setAttribute('aria-label', `${st.running ? 'Cancel download of' : 'Download'} ${row.name}`)
  btn.addEventListener('click', (e) => {
    e.stopPropagation()
    if (st.running) {
      void window.vc.invoke('models:cancel', { kind, id: row.id })
      return
    }
    store.set(keyOf(kind, row.archive as string), { pct: 0, running: true })
    rerender()
    window.vc.invoke('models:download', { kind, id: row.id }).catch((err: unknown) => {
      store.set(keyOf(kind, row.archive as string), { pct: 0, running: false, error: errMsg(err) })
      rerender()
    })
  })
  btn.addEventListener('keydown', (e) => e.stopPropagation()) // Enter/Space on the button is not "select row"
  return btn
}

/** The `.dl` bar of a downloading row. */
export function downloadBar(kind: ModelKind, row: CatalogItem, st: LocalState): HTMLElement | null {
  if (!st.running || row.archive === undefined) return null
  const key = keyOf(kind, row.archive)
  const bar = el('b', { 'data-dl': key })
  bar.style.setProperty('--w', `${st.pct}%`)
  return el(
    'div',
    { class: 'dl' },
    el('i', {}, bar),
    el('small', { 'data-dlt': key, text: `Downloading ${st.pct}%` }),
  )
}

/** Move the bars of one archive without rebuilding the list. */
export function patchBars(root: ParentNode, p: ModelProgress): void {
  const key = keyOf(p.kind, p.archive)
  for (const bar of root.querySelectorAll<HTMLElement>('[data-dl]')) {
    if (bar.dataset['dl'] === key) bar.style.setProperty('--w', `${p.pct}%`)
  }
  for (const t of root.querySelectorAll<HTMLElement>('[data-dlt]')) {
    if (t.dataset['dlt'] === key) t.textContent = `Downloading ${p.pct}%`
  }
}
