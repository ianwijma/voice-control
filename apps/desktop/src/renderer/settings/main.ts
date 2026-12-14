// Lane B: settings window. Sidebar with four pages; every control saves on change.
import '../ui/glass.css'
import './settings.css'
import { buildAiPage } from './ai'
import { buildCleanupPage } from './cleanup'
import { el, errMsg, icon } from './dom'
import { buildGeneralPage } from './general'
import { loadKeys } from './keys'
import { stopAllRecorders } from './recorder'
import { initState, onStatus } from './state'
import { buildSttPage } from './stt'
import { buildTtsPage } from './tts'

type PageId = 'stt' | 'cleanup' | 'tts' | 'ai' | 'general'

const PAGES: { id: PageId; title: string; build: () => HTMLElement }[] = [
  { id: 'stt', title: 'Speech-to-text', build: buildSttPage },
  { id: 'cleanup', title: 'Text clean-up', build: buildCleanupPage },
  { id: 'tts', title: 'Text-to-speech', build: buildTtsPage },
  { id: 'ai', title: 'AI model', build: buildAiPage },
  { id: 'general', title: 'General', build: buildGeneralPage },
]

function mount(root: HTMLElement): void {
  const nav = el('nav', { class: 'side', 'aria-label': 'Settings sections' })
  const main = el('div', { class: 'main', id: 'main' })
  const status = el('div', { class: 'status', role: 'status', hidden: true })
  const navButtons = new Map<PageId, HTMLButtonElement>()
  const pages = new Map<PageId, HTMLElement>()

  function show(id: PageId): void {
    stopAllRecorders()
    for (const [pid, b] of navButtons) b.setAttribute('aria-current', pid === id ? 'page' : 'false')
    for (const [pid, p] of pages) p.hidden = pid !== id
    main.scrollTop = 0
  }

  for (const page of PAGES) {
    const button = el('button', { class: 'nav', type: 'button', 'aria-current': 'false' }, page.title, icon('chev'))
    button.addEventListener('click', () => show(page.id))
    button.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
      const i = PAGES.findIndex((p) => p.id === page.id) + (e.key === 'ArrowDown' ? 1 : -1)
      const target = PAGES[(i + PAGES.length) % PAGES.length]
      if (!target) return
      e.preventDefault()
      navButtons.get(target.id)?.focus()
      show(target.id)
    })
    navButtons.set(page.id, button)
    nav.append(button)

    const built = page.build()
    built.hidden = true
    pages.set(page.id, built)
    main.append(built)
  }

  onStatus((msg) => {
    status.textContent = msg
    status.hidden = msg === ''
  })

  root.replaceChildren(el('div', { class: 'app' }, nav, main), status)
  show('stt')
}

async function boot(): Promise<void> {
  const root = document.getElementById('root')
  if (!root) return
  root.replaceChildren(el('div', { class: 'boot', text: 'Loading settings...' }))
  try {
    await Promise.all([initState(), loadKeys()])
    mount(root)
  } catch (e) {
    const retry = el('button', { class: 'btn', type: 'button', text: 'Try again' })
    retry.addEventListener('click', () => void boot())
    root.replaceChildren(
      el(
        'div',
        { class: 'boot' },
        el('p', { role: 'alert', text: `Could not load settings: ${errMsg(e)}` }),
        retry,
      ),
    )
  }
}

void boot()
