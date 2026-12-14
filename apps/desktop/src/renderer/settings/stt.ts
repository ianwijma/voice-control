// Page: Speech-to-text.
import { DEFAULT_SETTINGS, type HoldStatus, type InsertMode, type SttMode, type SttProviderId } from '../../shared/contracts'
import { createColour, STT_PRESETS } from './colour'
import { el, label, note, radioGroup } from './dom'
import { keysSection, onKeys } from './keys'
import { createPicker, type PickerConfig, type Row } from './picker'
import { catalog, groupByProvider, missingKeyNotice, providerBadge, providerName, railOrder } from './providers'
import { createRecorder } from './recorder'
import { onSync, update } from './state'

let byProvider: Record<string, Row[]> = {}

function sttPickerConfig(): PickerConfig {
  return {
    searchLabel: 'Search models...',
    badge: providerBadge,
    name: providerName,
    currentProvider: (s) => s.stt.provider,
    providers: () => railOrder(['sherpa', 'deepgram'], Object.keys(byProvider)),
    local: 'stt',
    async load(provider, refresh) {
      byProvider = groupByProvider(await catalog({ kind: 'stt-model' }, refresh))
      return byProvider[provider] ?? []
    },
    notice: (provider) => missingKeyNotice(provider, 'stt-keys'),
    head: (provider) =>
      provider === 'deepgram'
        ? el('div', { class: 'hint', text: 'Models are read from the provider.' })
        : el('div', { class: 'hint', text: 'Local model: no API key needed. Runs on this machine.' }),
    trigger(s) {
      const item = byProvider[s.stt.provider]?.find((r) => r.id === s.stt.model)
      return { title: providerName(s.stt.provider), parts: [item?.name ?? s.stt.model] }
    },
    isCurrent: (s, row) => row.provider === s.stt.provider && row.id === s.stt.model,
    select(row) {
      update((s) => {
        s.stt.provider = row.provider as SttProviderId
        s.stt.model = row.id
      })
    },
    hint: (row) => (row.downloaded === false ? 'not downloaded yet' : null),
    emptyText: () => 'No models found',
    watch: (reload) => onKeys(reload),
  }
}

export function buildSttPage(): HTMLElement {
  const picker = createPicker(sttPickerConfig(), false)

  const recorder = createRecorder('Speech-to-text shortcut', DEFAULT_SETTINGS.stt.shortcut, (accel) =>
    update((s) => {
      s.stt.shortcut = accel
    }),
  )
  const mode = radioGroup<SttMode>(
    'stt-mode',
    [
      { value: 'toggle', label: 'Press to toggle (default)' },
      { value: 'hold', label: 'Hold to talk' },
    ],
    (v) =>
      update((s) => {
        s.stt.mode = v
      }),
  )
  const insert = radioGroup<InsertMode>(
    'stt-insert',
    [
      { value: 'paste', label: 'Paste when done (default)' },
      { value: 'type', label: 'Type as you go', hint: 'each sentence as you speak' },
    ],
    (v) =>
      update((s) => {
        s.stt.insertMode = v
      }),
  )
  const colour = createColour('Speech-to-text overlay', STT_PRESETS, (accent) =>
    update((s) => {
      s.stt.accent = accent
    }),
  )

  // D41: shown only when hold mode is chosen but fell back to toggle.
  const holdNote = note('')
  holdNote.id = 'stt-hold-note'
  holdNote.classList.add('warn')
  holdNote.hidden = true
  let holdMode = false
  let holdReason: string | null = null
  let toggleFailed = false
  const showHoldNote = (): void => {
    holdNote.hidden = !(holdMode && holdReason !== null)
    if (holdReason !== null) {
      holdNote.textContent = toggleFailed
        ? `Hold to talk is not active: ${holdReason}. Press to toggle could not be registered either, so the shortcut does nothing.`
        : `Hold to talk is not active: ${holdReason}. Press to toggle is used instead.`
    }
  }
  const setHoldStatus = (st: HoldStatus): void => {
    holdReason = st.reason
    toggleFailed = st.toggleFailed === true
    showHoldNote()
  }
  void window.vc.invoke('hold:status').then(setHoldStatus, () => {})
  window.vc.on('hold:status', setHoldStatus)

  onSync((s) => {
    recorder.set(s.stt.shortcut)
    mode.set(s.stt.mode)
    holdMode = s.stt.mode === 'hold'
    showHoldNote()
    insert.set(s.stt.insertMode)
    colour.set(s.stt.accent)
  })

  return el(
    'div',
    { class: 'page', id: 'page-stt' },
    el('h3', { text: 'Speech-to-text' }),
    label('Speech recognition'),
    picker.root,
    ...keysSection('stt-keys', ['deepgram'], 'Parakeet v2 (local) needs no key.'),
    label('Global shortcut'),
    recorder.root,
    note('Click Record, then press the key combination (with Ctrl, Alt or Super). Works in any app.'),
    label('Dictation mode'),
    mode.root,
    holdNote,
    note('Toggle: press once to start, again to stop. Hold: speak while the keys are down.'),
    label('Insert mode'),
    insert.root,
    note('Paste puts the finished text into the focused app in one go.'),
    label('Overlay colour'),
    colour.root,
    note('Accent of the speech-to-text pill. Changes the pill live.'),
  )
}
