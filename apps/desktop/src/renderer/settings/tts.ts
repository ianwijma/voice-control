// Page: Text-to-speech.
import { DEFAULT_SETTINGS, type TtsProviderId } from '../../shared/contracts'
import { createColour, TTS_PRESETS } from './colour'
import { el, label, note, selectBox } from './dom'
import { keysSection, onKeys } from './keys'
import { createPicker, type PickerConfig, type Row } from './picker'
import { catalog, groupByProvider, missingKeyNotice, providerBadge, providerName, railOrder } from './providers'
import { createRecorder } from './recorder'
import { onSync, settings, update } from './state'

/** Models per provider (from `tts-model`), the model being browsed per provider, voice names seen. */
let models: Record<string, Row[]> = {}
let modelsLoaded = false
const browse: Record<string, string> = {}
const voiceNames = new Map<string, string>()

const onMac = (): boolean => /Mac/.test(navigator.userAgent)
/** A saved 'macos' provider (settings from a Mac) shows as the default provider elsewhere. */
const shownProvider = (p: string): string => (p === 'macos' && !onMac() ? 'cartesia' : p)

const voiceKey = (provider: string, model: string, id: string): string => `${provider}|${model}|${id}`

/** Model dropdown: save provider + model now; keep the voice only if the new model offers it. */
async function commitModel(provider: string, model: string, reload: () => void): Promise<void> {
  browse[provider] = model
  const s = settings()
  let keepVoice = false
  if (s.tts.voice !== '' && s.tts.provider === provider) {
    try {
      const voices = await catalog({ kind: 'tts-voice', provider, model }, false)
      keepVoice = voices.some((v) => v.id === settings().tts.voice)
    } catch (e) {
      console.error('tts-voice lookup failed', e)
    }
  }
  update((st) => {
    st.tts.provider = provider as TtsProviderId
    st.tts.model = model
    if (!keepVoice) st.tts.voice = ''
  })
  reload()
}

function ttsPickerConfig(): PickerConfig {
  return {
    searchLabel: 'Search voices...',
    badge: providerBadge,
    name: providerName,
    currentProvider: (s) => shownProvider(s.tts.provider),
    // The macOS system voice is offered on a Mac only (decision 10).
    providers: () => railOrder(['sherpa', ...(onMac() ? ['macos'] : []), 'cartesia', 'elevenlabs'], Object.keys(models)),
    local: 'tts',
    async load(provider, refresh) {
      if (refresh || !modelsLoaded) {
        models = groupByProvider(await catalog({ kind: 'tts-model' }, refresh))
        modelsLoaded = true
      }
      const list = models[provider] ?? []
      const s = settings()
      let model = browse[provider] ?? (provider === s.tts.provider ? s.tts.model : undefined)
      if ((!model || !list.some((m) => m.id === model)) && list.length > 0) model = list[0]?.id
      if (model) browse[provider] = model
      const voices = await catalog(
        { kind: 'tts-voice', provider, ...(model ? { model } : {}) },
        refresh,
      )
      const m = model ?? ''
      for (const v of voices) voiceNames.set(voiceKey(provider, m, v.id), v.name)
      // Local voices have no provider default: every voice is a model to download.
      if (provider === 'sherpa') return voices
      return [{ provider, id: '', name: 'Provider default', meta: 'voice chosen by the provider' }, ...voices]
    },
    notice: (provider) => missingKeyNotice(provider, 'tts-keys'),
    side(provider, reload) {
      if (missingKeyNotice(provider, 'tts-keys')) return null
      const list = models[provider] ?? []
      if (list.length === 0) return null
      const select = el('select', { class: 'select sm', id: 'tts-model', 'aria-label': 'Speech model' })
      for (const m of list) {
        const opt = el('option', { value: m.id, text: m.name })
        opt.selected = m.id === browse[provider]
        select.append(opt)
      }
      select.addEventListener('change', () => void commitModel(provider, select.value, reload))
      return el(
        'div',
        { class: 'side-inner' },
        el('h4', { text: 'Speech model' }),
        selectBox(select, 'block'),
        el('p', { text: 'The voices below belong to this model. Pick a voice to use it.' }),
      )
    },
    trigger(s) {
      const voice =
        s.tts.voice === ''
          ? 'Default voice'
          : (voiceNames.get(voiceKey(s.tts.provider, s.tts.model, s.tts.voice)) ?? s.tts.voice)
      return { title: providerName(shownProvider(s.tts.provider)), parts: [s.tts.model, voice].filter((p) => p !== '') }
    },
    isCurrent: (s, row) =>
      row.provider === s.tts.provider && (browse[row.provider] ?? '') === s.tts.model && row.id === s.tts.voice,
    select(row) {
      update((s) => {
        // A model belongs to one provider: use the browsed / first catalog model, never another provider's.
        const model = browse[row.provider] ?? models[row.provider]?.[0]?.id ?? ''
        s.tts.provider = row.provider as TtsProviderId
        s.tts.model = model
        s.tts.voice = row.id
      })
    },
    hint: (row) => (row.downloaded === false ? 'not downloaded yet' : null),
    emptyText: () => 'No voices found',
    watch: (reload) =>
      onKeys(() => {
        modelsLoaded = false
        reload()
      }),
  }
}

export function buildTtsPage(): HTMLElement {
  const picker = createPicker(ttsPickerConfig(), false)

  const speed = el('input', {
    type: 'range',
    id: 'speed',
    min: 0.6,
    max: 1.5,
    step: 0.1,
    value: 1,
    'aria-label': 'Speed',
  })
  const speedOut = el('output', { for: 'speed' })
  const paintSpeed = (saved: number): void => {
    // A saved value outside the slider range (older builds allowed up to 2.0) shows clamped.
    const v = Math.min(1.5, Math.max(0.6, Number.isFinite(saved) ? saved : 1))
    speed.value = String(v)
    speedOut.textContent = `${v.toFixed(1)}x`
    speed.style.setProperty('--p', `${((v - 0.6) / 0.9) * 100}%`)
  }
  speed.addEventListener('input', () => {
    const v = Math.round(Number(speed.value) * 10) / 10
    update((s) => {
      s.tts.speed = v
    }, 'debounced')
  })

  const recorder = createRecorder('Text-to-speech shortcut', DEFAULT_SETTINGS.tts.shortcut, (accel) =>
    update((s) => {
      s.tts.shortcut = accel
    }),
  )
  const colour = createColour('Text-to-speech overlay', TTS_PRESETS, (accent) =>
    update((s) => {
      s.tts.accent = accent
    }),
  )

  onSync((s) => {
    paintSpeed(s.tts.speed)
    recorder.set(s.tts.shortcut)
    colour.set(s.tts.accent)
  })

  return el(
    'div',
    { class: 'page', id: 'page-tts' },
    el('h3', { text: 'Text-to-speech' }),
    label('Voice'),
    picker.root,
    ...keysSection('tts-keys', ['cartesia', 'elevenlabs'], 'Piper / Kokoro and macOS voice need no key.'),
    label('Speed'),
    el('div', { class: 'range' }, speed, speedOut),
    note('0.6x to 1.5x'),
    label('Global shortcut'),
    recorder.root,
    el(
      'p',
      { class: 'note' },
      'Click Record, then press the key combination (with Ctrl, Alt or Super). Works in any app.',
      el('br'),
      'While speaking: shortcut again = pause / resume. Esc = stop.',
    ),
    label('Overlay colour'),
    colour.root,
    note('Accent of the text-to-speech pill. Changes the pill live.'),
  )
}
