// V3: catalog entries of the local sherpa models (Parakeet v2 for STT, the Piper and Kokoro presets for TTS).
import { presets as ttsPresets, type Preset } from '@pva/tts-sherpa'
import { presets as sttPresets, sizeMb as sttSizeMb } from '@pva/stt-sherpa'
import type { CatalogItem, CatalogKind, ModelStatus } from '../../shared/contracts'
import { archiveOf, type DownloadsService } from './downloads'

const STT_ID = 'parakeet-v2'

function state(s: ModelStatus): Pick<CatalogItem, 'downloaded' | 'downloading'> {
  if (typeof s === 'object') return { downloaded: false, downloading: s.pct }
  return { downloaded: s === 'installed' }
}

function ttsSub(p: Preset): string {
  const engine = p.engine === 'kokoro' ? 'Kokoro' : 'Piper'
  return [engine, p.voice.language, `${p.sizeMb} MB`].join(' · ')
}

/** Items for `stt-model` / `tts-voice` with provider sherpa; `tts-model` has no entries (the voice carries the model). */
export function sherpaCatalog(kind: CatalogKind, downloads: DownloadsService): CatalogItem[] {
  if (kind === 'stt-model') {
    const preset = sttPresets[STT_ID]
    if (!preset) return []
    return [
      {
        provider: 'sherpa',
        id: STT_ID,
        name: 'Parakeet v2',
        meta: 'streaming · English · local',
        ...state(downloads.status('stt', STT_ID)),
        archive: archiveOf('stt', STT_ID),
        sizeMb: sttSizeMb(preset),
      },
    ]
  }
  if (kind === 'tts-voice') {
    return Object.values(ttsPresets).map((p) => ({
      provider: 'sherpa',
      id: p.name,
      name: p.voice.name,
      meta: ttsSub(p),
      ...state(downloads.status('tts', p.name)),
      archive: archiveOf('tts', p.name),
      sizeMb: p.sizeMb,
    }))
  }
  return []
}
