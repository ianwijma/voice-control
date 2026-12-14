// Generic model/voice picker: trigger button, provider rail, search + list, side panel.
// The three pickers (stt, tts, ai) differ only in their PickerConfig.
import type { CatalogItem, ModelKind, Settings } from '../../shared/contracts'
import { el, errMsg, gotoBlock, icon } from './dom'
import { actionButton, downloadBar, localState, onModelProgress, patchBars, seedModels } from './picker-models'
import { favKey, favProviders, favSet, toggleFav, type PickerKind } from './picker-favourites'
import { onSync, settings, update } from './state'

export type Row = CatalogItem

/** Rail id of the Favourites group (not a provider). */
const FAV = 'fav'
const SVG_NS = 'http://www.w3.org/2000/svg'

/** The design's star outline; `.star.fav` fills it. */
function starIcon(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS(SVG_NS, 'path')
  path.setAttribute('d', 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z')
  path.setAttribute('stroke-linejoin', 'round')
  svg.append(path)
  return svg
}

function setStarState(btn: HTMLElement, on: boolean): void {
  btn.classList.toggle('fav', on)
  btn.setAttribute('aria-pressed', String(on))
  btn.setAttribute('aria-label', on ? 'Remove from favourites' : 'Add to favourites')
}

/** Replaces the list when a provider cannot be used (no key, CLI missing). */
export interface Notice {
  title: string
  body: string
  link?: string
  /** id of the block the link scrolls to. */
  go?: string
}

export interface PickerConfig {
  /** Namespace of this picker's favourites. Absent: guessed (wide = ai, "voices" = tts, else stt). */
  kind?: PickerKind
  wide?: boolean
  searchLabel: string
  /** Rail button text and long name. */
  badge(provider: string): string
  name(provider: string): string
  /** Provider the saved settings point at. */
  currentProvider(s: Settings): string
  /** Rail order. */
  providers(): string[]
  /** Rows of one provider. May throw; the picker shows the message. */
  load(provider: string, refresh: boolean): Promise<Row[]>
  notice(provider: string): Notice | null
  /** Element above the rows (e.g. a note). */
  head?(provider: string): HTMLElement | null
  /** Side panel contents; null/absent = no side panel. `reload` re-runs `load`. */
  side?(provider: string, reload: () => void): HTMLElement | null
  trigger(s: Settings): { title: string; parts: string[] }
  isCurrent(s: Settings, row: Row): boolean
  select(row: Row): void
  /** Dimmed-row note (e.g. "not downloaded yet"); the row stays selectable. */
  hint?(row: Row): string | null
  emptyText(provider: string): string
  /** Rows may be local models (Get / Cancel, live download bar). */
  local?: ModelKind
  /** Config calls the given function when outside state changes (keys, CLI detection). */
  watch(reload: () => void): void
}

export interface Picker {
  root: HTMLElement
  setOpen(open: boolean): void
}

export function createPicker(cfg: PickerConfig, startOpen: boolean): Picker {
  let open = startOpen
  let rail = cfg.currentProvider(settings())
  let lastCurrent = rail
  let query = ''
  let rows: Row[] = []
  let status: 'loading' | 'ready' | 'error' = 'loading'
  let error = ''
  let requestId = 0
  let lastSig = ''
  let scrollToCurrent = false
  const kind: PickerKind = cfg.kind ?? (cfg.wide ? 'ai' : /voice/i.test(cfg.searchLabel) ? 'tts' : 'stt')
  /** This picker's starred keys; a Set so toggling and row rendering are O(1). */
  let favs = favSet(settings().favourites, kind)
  /** Rows per provider seen so far (the Favourites group lists rows of several providers). */
  const cache = new Map<string, Row[]>()
  let favFailed = ''

  const badge = el('span', { class: 'badge' })
  const grow = el('span', { class: 'grow' })
  const trigger = el(
    'button',
    { class: cfg.wide ? 'trigger wide' : 'trigger', type: 'button', 'aria-expanded': String(open) },
    badge,
    grow,
    icon('chev'),
  )
  const railEl = el('div', { class: 'rail', role: 'tablist', 'aria-label': 'Providers' })
  const search = el('input', {
    class: 'field',
    type: 'search',
    placeholder: cfg.searchLabel,
    'aria-label': cfg.searchLabel,
  })
  const refreshBtn = el('button', { class: 'btn', type: 'button', text: 'Refresh' })
  const body = el('div', { class: 'listbody', role: 'listbox' })
  const side = el('div', { class: 'side-panel' })
  const panel = el(
    'div',
    { class: 'picker', hidden: !open },
    railEl,
    el('div', { class: 'list' }, el('div', { class: 'search' }, search, refreshBtn), body),
    side,
  )
  const root = el('div', { class: 'pk' }, trigger, panel)

  const railIds = (): string[] => {
    const ids = [...cfg.providers()]
    const cur = cfg.currentProvider(settings())
    if (!ids.includes(cur)) ids.push(cur)
    return ids
  }

  function renderTrigger(): void {
    const t = cfg.trigger(settings())
    badge.textContent = cfg.badge(cfg.currentProvider(settings()))
    grow.replaceChildren(el('b', { text: t.title }), ...t.parts.map((p) => el('span', { text: p })))
  }

  function renderRail(): void {
    const favBtn = el(
      'button',
      {
        type: 'button',
        role: 'tab',
        'data-r': FAV,
        title: 'Favourites',
        'aria-label': 'Favourites',
        'aria-selected': String(rail === FAV),
      },
      starIcon(),
    )
    favBtn.addEventListener('click', () => {
      rail = FAV
      query = ''
      search.value = ''
      rows = []
      void reload(false)
    })
    railEl.replaceChildren(
      favBtn,
      ...railIds().map((id) => {
        const bad = cfg.notice(id) !== null
        const b = el(
          'button',
          {
            type: 'button',
            role: 'tab',
            'data-r': id,
            title: cfg.name(id),
            'aria-label': `${cfg.name(id)}${bad ? ' (problem)' : ''}`,
            'aria-selected': String(rail === id),
          },
          cfg.badge(id),
          bad ? el('span', { class: 'dot' }) : null,
        )
        b.addEventListener('click', () => {
          rail = id
          query = ''
          search.value = ''
          rows = [] // the old provider's rows must not stay clickable while the new ones load
          void reload(false)
        })
        return b
      }),
    )
  }

  function rowEl(row: Row): HTMLElement {
    const s = settings()
    const cur = cfg.isCurrent(s, row)
    const why = cfg.hint?.(row) ?? null
    const local = cfg.local ? localState(cfg.local, row) : null
    const text = el('div', { class: 't' }, el('b', { text: row.name }))
    const sub = [row.meta, why].filter((x): x is string => !!x).join(' / ')
    if (sub) text.append(el('small', { text: sub }))
    if (cfg.local && local) {
      const bar = downloadBar(cfg.local, row, local)
      if (bar) text.append(bar)
      if (local.error && !local.running) text.append(el('small', { class: 'err', role: 'alert', text: local.error }))
    }
    const item = el(
      'div',
      {
        class: `item${cur ? ' cur' : ''}${why || (local?.local && !local.installed) ? ' dim' : ''}`,
        role: 'option',
        'data-key': `${row.provider}|${row.id}`,
        tabindex: 0,
        'aria-selected': String(cur),
      },
      text,
      cur ? icon('tick', 'tick') : null,
      cfg.local && local ? actionButton(cfg.local, row, local, renderList) : null,
    )
    const key = favKey(kind, row.provider, row.id)
    const star = el('button', { class: 'star', type: 'button' }, starIcon())
    setStarState(star, favs.has(key))
    star.addEventListener('click', (e) => {
      e.stopPropagation() // a star click must not also select the row
      toggle(key)
    })
    item.dataset['fav'] = key
    item.append(star)
    const choose = (): void => cfg.select(row)
    item.addEventListener('click', choose)
    item.addEventListener('keydown', (e) => {
      if (e.target === item && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault()
        choose()
      }
    })
    return item
  }

  /** Starred rows of every provider loaded so far, in rail order. */
  function favRows(): Row[] {
    const out: Row[] = []
    for (const p of railIds()) {
      if (cfg.notice(p) !== null) continue // no key / CLI missing: cannot be used now
      for (const r of cache.get(p) ?? []) if (favs.has(favKey(kind, r.provider, r.id))) out.push(r)
    }
    return out
  }

  function toggle(key: string): void {
    update((s) => {
      s.favourites = toggleFav(s.favourites, key)
    })
  }

  /** Follow `Settings.favourites` (own toggle or another window). Patches stars in place; no list rebuild. */
  function syncFavs(list: readonly string[]): void {
    const next = favSet(list, kind)
    if (next.size === favs.size && [...next].every((k) => favs.has(k))) return
    favs = next
    if (rail === FAV) {
      rows = favRows()
      renderList()
    } else {
      for (const star of body.querySelectorAll<HTMLElement>('.item > .star')) {
        const key = (star.parentElement as HTMLElement).dataset['fav'] ?? ''
        if (favs.has(key) !== star.classList.contains('fav')) setStarState(star, favs.has(key))
      }
    }
  }

  function renderFavList(): void {
    const q = query.trim().toLowerCase()
    const shown = rows.filter((r) => !q || `${r.name} ${r.meta ?? ''}`.toLowerCase().includes(q))
    const kids: HTMLElement[] = [el('div', { class: 'hint', text: 'Your favourites' })]
    if (shown.length > 0) kids.push(...shown.map(rowEl))
    else if (status === 'loading') kids.push(el('div', { class: 'hint', text: 'Loading...' }))
    else if (rows.length === 0)
      kids.push(
        el('div', {
          class: 'hint',
          style: 'margin-top:18px',
          text: 'No favourites yet. Star an item to pin it here.',
        }),
      )
    else kids.push(el('div', { class: 'hint', text: `Nothing matches "${query}".` }))
    if (favFailed) kids.push(el('div', { class: 'hint err', role: 'alert', text: favFailed }))
    const focused = document.activeElement
    const focusKey = focused instanceof HTMLElement && body.contains(focused) ? focused.dataset['key'] : undefined
    body.replaceChildren(...kids)
    if (focusKey !== undefined) {
      const again = [...body.querySelectorAll<HTMLElement>('.item')].find((i) => i.dataset['key'] === focusKey)
      again?.focus({ preventScroll: true })
    }
    scrollCurrent()
  }

  function renderList(): void {
    if (rail === FAV) {
      renderFavList()
      return
    }
    const notice = cfg.notice(rail)
    if (notice) {
      const kids: (HTMLElement | null)[] = [
        el('b', { text: notice.title }),
        el('p', { text: notice.body }),
      ]
      if (notice.link && notice.go) {
        const go = notice.go
        const link = el('button', { type: 'button', text: notice.link })
        link.addEventListener('click', () => {
          setOpen(false)
          gotoBlock(go)
        })
        kids.push(link)
      }
      body.replaceChildren(el('div', { class: 'empty' }, ...kids))
      return
    }
    if (status === 'loading' && rows.length === 0) {
      body.replaceChildren(el('div', { class: 'hint', text: 'Loading...' }))
      return
    }
    if (status === 'error') {
      body.replaceChildren(
        el('div', { class: 'hint err', role: 'alert', text: `Could not load the list: ${error}` }),
        el('div', { class: 'hint', text: 'Press Refresh to try again.' }),
      )
      return
    }
    const q = query.trim().toLowerCase()
    const shown = rows.filter((r) => !q || `${r.name} ${r.meta ?? ''}`.toLowerCase().includes(q))
    const kids: (HTMLElement | null)[] = [cfg.head?.(rail) ?? null]
    if (shown.length > 0) kids.push(...shown.map(rowEl))
    else if (rows.length === 0) kids.push(el('div', { class: 'empty soft' }, el('b', { text: cfg.emptyText(rail) })))
    else kids.push(el('div', { class: 'hint', text: `Nothing matches "${query}".` }))
    // Keep keyboard focus on the same row across the rebuild (e.g. after choosing with Enter).
    const focused = document.activeElement
    const focusKey = focused instanceof HTMLElement && body.contains(focused) ? focused.dataset['key'] : undefined
    body.replaceChildren(...kids.filter((k): k is HTMLElement => k !== null))
    if (focusKey !== undefined) {
      const again = [...body.querySelectorAll<HTMLElement>('.item')].find((i) => i.dataset['key'] === focusKey)
      again?.focus({ preventScroll: true })
    }
    scrollCurrent()
  }

  /** Bring the selected row into view; waits (flag stays set) while the list is not visible. */
  function scrollCurrent(): void {
    if (!scrollToCurrent || rows.length === 0 || body.clientHeight === 0) return
    scrollToCurrent = false
    body.querySelector('.item.cur')?.scrollIntoView({ block: 'nearest' })
  }

  function renderSide(): void {
    // Favourites has no provider of its own: the side panel follows the selected provider (as in the design).
    const provider = rail === FAV ? cfg.currentProvider(settings()) : rail
    const content = cfg.side?.(provider, () => void reload(false)) ?? null
    side.hidden = content === null
    side.replaceChildren(...(content ? [content] : []))
  }

  function sigOf(s: Settings): string {
    return JSON.stringify([cfg.currentProvider(s), cfg.trigger(s), rows.map((r) => cfg.isCurrent(s, r))])
  }

  function render(): void {
    lastSig = sigOf(settings())
    renderTrigger()
    renderRail()
    renderList()
    renderSide()
  }

  async function reload(refresh: boolean): Promise<void> {
    const id = ++requestId
    status = 'loading'
    refreshBtn.disabled = true
    refreshBtn.textContent = 'Loading...'
    render()
    try {
      if (rail === FAV) {
        // Only providers that hold a favourite are loaded; the others stay untouched.
        favFailed = ''
        const want = [...favProviders(favs, kind)].filter((p) => cfg.notice(p) === null && (refresh || !cache.has(p)))
        const results = await Promise.allSettled(want.map((p) => cfg.load(p, refresh)))
        if (id !== requestId) return
        const failed: string[] = []
        results.forEach((r, i) => {
          if (r.status === 'fulfilled') cache.set(want[i] as string, r.value)
          else failed.push(`${cfg.name(want[i] as string)}: ${errMsg(r.reason)}`)
        })
        if (failed.length > 0) favFailed = `Could not load: ${failed.join('; ')}`
        rows = favRows()
        status = 'ready'
        refreshBtn.disabled = false
        refreshBtn.textContent = 'Refresh'
        render()
        return
      }
      const next = await cfg.load(rail, refresh)
      if (id !== requestId) return
      if (cfg.local) seedModels(cfg.local, next)
      cache.set(rail, next)
      rows = next
      status = 'ready'
      scrollToCurrent = true
    } catch (e) {
      if (id !== requestId) return
      rows = []
      status = 'error'
      error = errMsg(e)
    }
    refreshBtn.disabled = false
    refreshBtn.textContent = 'Refresh'
    render()
  }

  function setOpen(next: boolean): void {
    open = next
    panel.hidden = !open
    trigger.setAttribute('aria-expanded', String(open))
    if (open) {
      scrollToCurrent = true
      scrollCurrent()
    }
  }
  // The list gets a size when the picker opens or its section is shown: scroll then.
  let wasVisible = false
  new ResizeObserver(() => {
    const visible = body.clientHeight > 0
    if (visible && !wasVisible) scrollToCurrent = true
    wasVisible = visible
    scrollCurrent()
  }).observe(body)

  trigger.addEventListener('click', () => setOpen(!open))
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && open) {
      setOpen(false)
      trigger.focus()
    }
  })
  search.addEventListener('input', () => {
    query = search.value
    renderList()
  })
  refreshBtn.addEventListener('click', () => void reload(true))
  if (cfg.local) {
    const kindLocal = cfg.local
    onModelProgress((p, structural) => {
      if (p.kind !== kindLocal) return
      if (!structural) {
        patchBars(body, p)
        return
      }
      if (p.state === 'installed') {
        for (const r of [...rows, ...[...cache.values()].flat()]) if (r.archive === p.archive) r.downloaded = true
      }
      if (rail === FAV) rows = favRows()
      lastSig = ''
      renderList()
    })
  }
  cfg.watch(() => void reload(false))

  onSync((s) => {
    const cur = cfg.currentProvider(s)
    syncFavs(s.favourites)
    if (cur !== lastCurrent) {
      // Provider changed from outside (another window), or by choosing a row in Favourites: follow it,
      // except that the Favourites group stays open.
      lastCurrent = cur
      if (rail !== cur && rail !== FAV) {
        rail = cur
        rows = []
        void reload(false)
        return
      }
    }
    // Unrelated settings changes (shortcut, colour, ...) must not rebuild the list.
    if (sigOf(s) === lastSig) return
    render()
  })
  void reload(false)

  return { root, setOpen }
}
