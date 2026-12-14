// Page: AI model (local CLIs + model picker).
import type { AiCli, ReasoningLevel } from '../../shared/contracts'
import { el, errMsg, label, note, radioGroup } from './dom'
import { createPicker, type PickerConfig, type Row } from './picker'
import { capitalise, catalog, groupByProvider, providerBadge, providerName, railOrder } from './providers'
import { flush, onSync, settings, update } from './state'

const CLIS: AiCli[] = ['claude', 'codex']
const DEFAULT_LEVELS: ReasoningLevel[] = ['none', 'low', 'medium', 'high']

/** null = not checked yet or the check failed. */
const detected: Record<AiCli, boolean | null> = { claude: null, codex: null }
const watchers = new Set<() => void>()
let byProvider: Record<string, Row[]> = {}

const reasoningText = (r: ReasoningLevel): string => (r === 'none' ? 'No reasoning' : `${capitalise(r)} reasoning`)

function currentItem(): Row | undefined {
  const s = settings()
  return byProvider[s.ai.cli]?.find((r) => r.id === s.ai.model)
}

function aiPickerConfig(): PickerConfig {
  return {
    wide: true,
    searchLabel: 'Search models...',
    badge: providerBadge,
    name: providerName,
    currentProvider: (s) => s.ai.cli,
    providers: () => railOrder(CLIS, Object.keys(byProvider)),
    async load(provider, refresh) {
      byProvider = groupByProvider(await catalog({ kind: 'ai-model' }, refresh))
      return byProvider[provider] ?? []
    },
    notice(provider) {
      if (detected[provider as AiCli] !== false) return null
      return {
        title: `${providerName(provider)} CLI not found`,
        body: 'Install it and sign in, then press Re-check. Models are loaded from the CLI.',
        link: 'Open Local CLIs >',
        go: 'clis',
      }
    },
    head: (provider) => el('div', { class: 'hint', text: `Models loaded from the ${providerName(provider)} CLI` }),
    side() {
      const s = settings()
      const levels = currentItem()?.reasoningLevels ?? DEFAULT_LEVELS
      const group = radioGroup<ReasoningLevel>(
        'reasoning',
        levels.map((value) => ({ value, label: value === 'none' ? 'None (off)' : capitalise(value) })),
        (value) =>
          update((st) => {
            st.ai.reasoning = value
          }),
      )
      group.set(s.ai.reasoning)
      return el(
        'div',
        { class: 'side-inner' },
        el('h4', { text: 'Reasoning level' }),
        levels.length > 0 ? group.root : el('p', { text: 'This model has no reasoning levels.' }),
        el('p', { text: 'None is fastest. Only for models that support it; otherwise the lowest level is used.' }),
        el('p', { text: 'Levels depend on the model.' }),
      )
    },
    trigger(s) {
      const item = byProvider[s.ai.cli]?.find((r) => r.id === s.ai.model)
      return { title: providerName(s.ai.cli), parts: [item?.name ?? s.ai.model, reasoningText(s.ai.reasoning)] }
    },
    isCurrent: (s, row) => row.provider === s.ai.cli && row.id === s.ai.model,
    select(row) {
      if (row.provider !== 'claude' && row.provider !== 'codex') return
      const cli: AiCli = row.provider
      update((s) => {
        s.ai.cli = cli
        s.ai.model = row.id
        const levels = row.reasoningLevels
        const first = levels?.[0]
        if (levels && first !== undefined && !levels.includes(s.ai.reasoning)) s.ai.reasoning = first
      })
    },
    emptyText: () => 'No models yet',
    watch: (reload) => {
      watchers.add(reload)
    },
  }
}

function cliRow(cli: AiCli): HTMLElement {
  const name = providerName(cli)
  const input = el('input', {
    class: 'field',
    type: 'text',
    spellcheck: 'false',
    placeholder: 'Default folder',
    'aria-label': `${name} config folder`,
  })
  const browse = el('button', { class: 'btn', type: 'button', text: 'Browse' })
  const chip = el('span', { class: 'chip busy', text: 'Checking...' })
  const recheck = el('button', { class: 'btn recheck', type: 'button', text: 'Re-check' })

  const paintChip = (): void => {
    const d = detected[cli]
    chip.className = d === null ? 'chip busy' : d ? 'chip ok' : 'chip bad'
    chip.textContent = d === null ? 'Not checked' : d ? 'Detected' : 'Not found'
  }

  let checkId = 0
  async function detect(): Promise<void> {
    const id = ++checkId
    chip.className = 'chip busy'
    chip.textContent = 'Checking...'
    recheck.disabled = true
    await flush()
    if (id !== checkId) return
    let result: boolean | null
    try {
      result = await window.vc.invoke('ai:detect', { cli, configDir: settings().ai.configDir[cli] })
    } catch (e) {
      console.error('ai:detect failed', errMsg(e))
      result = null
    }
    if (id !== checkId) return // a newer check is running; ignore this stale answer
    detected[cli] = result
    recheck.disabled = false
    paintChip()
    for (const w of watchers) w()
  }

  input.addEventListener('input', () =>
    update((s) => {
      s.ai.configDir[cli] = input.value.trim()
    }, 'debounced'),
  )
  input.addEventListener('change', () => void detect()) // Enter or blur after an edit
  input.addEventListener('blur', () => void flush())
  browse.addEventListener('click', () => {
    void (async () => {
      try {
        const dir = await window.vc.invoke('dialog:pick-folder', {
          title: `Choose the ${name} config folder`,
          defaultPath: settings().ai.configDir[cli],
        })
        if (dir === null) return
        update((s) => {
          s.ai.configDir[cli] = dir
        })
        void detect()
      } catch (e) {
        console.error('dialog:pick-folder failed', errMsg(e))
      }
    })()
  })
  recheck.addEventListener('click', () => void detect())

  onSync((s) => {
    if (document.activeElement !== input) input.value = s.ai.configDir[cli]
  })
  paintChip()
  void detect()

  return el('div', { class: 'cli', 'data-cli': cli }, el('span', { class: 'name', text: name }), input, browse, chip, recheck)
}

export function buildAiPage(): HTMLElement {
  const picker = createPicker(aiPickerConfig(), true)
  return el(
    'div',
    { class: 'page', id: 'page-ai' },
    el('h3', { text: 'AI model' }),
    el('p', {
      class: 'sub',
      text: 'Local CLIs used for text clean-up. No API key needed here: each CLI is already signed in.',
    }),
    label('Local CLIs'),
    el('div', { id: 'clis' }, ...CLIS.map(cliRow)),
    note('The model list is loaded from each CLI using this folder. Folder is optional.'),
    label('Model'),
    picker.root,
  )
}
