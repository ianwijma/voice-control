// Lane F: picker lists (rows 13, 14, 16, 18).
// - stt-model: Deepgram, static list.
// - tts-model / tts-voice: hosted providers (Cartesia, ElevenLabs) with each one's stored key.
// - ai-model: each engine's listModels(configDir) through the contract; a failing engine gives [].
import type {
  AiCli,
  CatalogItem,
  CatalogQuery,
  CatalogService,
  CleanupEngine,
  KeyProvider,
  SettingsStore,
} from '../../shared/contracts'

import { sherpaCatalog } from './catalog-sherpa'
import type { DownloadsService } from './downloads'
import { listMacVoices } from './tts-macos'

const CARTESIA_URL = 'https://api.cartesia.ai'
const CARTESIA_VERSION = '2026-08-14'
const VOICE_PAGE = 100
const MAX_VOICE_PAGES = 30

const DEEPGRAM_MODELS: CatalogItem[] = [
  { provider: 'deepgram', id: 'flux-general-en', name: 'flux-general-en', meta: 'streaming / English' },
]

/** Default model, shown when the live list is unavailable so the picker is never empty. */
const CARTESIA_FALLBACK_MODELS: CatalogItem[] = [{ provider: 'cartesia', id: 'sonic-3.6', name: 'sonic-3.6' }]

const AI_CLIS: readonly AiCli[] = ['claude', 'codex']

const ELEVENLABS_URL = 'https://api.elevenlabs.io'

const ELEVENLABS_DEFAULT_MODEL = 'eleven_flash_v2_5'
const ELEVENLABS_FALLBACK_MODELS: CatalogItem[] = [
  { provider: 'elevenlabs', id: ELEVENLABS_DEFAULT_MODEL, name: ELEVENLABS_DEFAULT_MODEL },
]
/**
 * Models the multi-context WebSocket refuses (live check 2026-12-14: eleven_v3, eleven_v3_conversational,
 * eleven_v4, eleven_v4_turbo give no audio). Hidden so the picker never offers a model that cannot read aloud.
 */
const ELEVENLABS_NO_STREAM: ReadonlySet<string> = new Set([
  'eleven_v3',
  'eleven_v3_conversational',
  'eleven_v4',
  'eleven_v4_turbo',
])

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

async function cartesiaGet(path: string, apiKey: string): Promise<Record<string, unknown>> {
  const res = await fetch(`${CARTESIA_URL}${path}`, {
    headers: { Authorization: `Bearer ${apiKey}`, 'Cartesia-Version': CARTESIA_VERSION },
    signal: AbortSignal.timeout(15_000),
  })
  // Never include the key or request headers in the error.
  if (!res.ok) throw new Error(`Cartesia ${path.split('?')[0]} failed: HTTP ${res.status}`)
  const body: unknown = await res.json()
  if (!isRecord(body)) throw new Error('Cartesia: unexpected response')
  return body
}

async function fetchCartesiaModels(apiKey: string): Promise<CatalogItem[]> {
  const body = await cartesiaGet('/models', apiKey)
  const data = Array.isArray(body['data']) ? body['data'] : []
  const out: CatalogItem[] = []
  for (const m of data) {
    if (!isRecord(m) || typeof m['id'] !== 'string' || m['capability'] !== 'tts') continue
    const langs = Array.isArray(m['supported_languages']) ? m['supported_languages'].length : 0
    out.push({
      provider: 'cartesia',
      id: m['id'],
      name: m['id'],
      ...(langs > 0 ? { meta: `${langs} languages` } : {}),
    })
  }
  return out
}

async function fetchCartesiaVoices(apiKey: string): Promise<CatalogItem[]> {
  const out: CatalogItem[] = []
  let after = ''
  for (let page = 0; page < MAX_VOICE_PAGES; page++) {
    const q = `limit=${VOICE_PAGE}${after ? `&starting_after=${encodeURIComponent(after)}` : ''}`
    const body = await cartesiaGet(`/voices?${q}`, apiKey)
    const data = Array.isArray(body['data']) ? body['data'] : []
    for (const v of data) {
      if (!isRecord(v) || typeof v['id'] !== 'string') continue
      const name = typeof v['name'] === 'string' && v['name'] !== '' ? v['name'] : v['id']
      const meta = [v['language'], v['gender']].filter((x): x is string => typeof x === 'string' && x !== '')
      out.push({ provider: 'cartesia', id: v['id'], name, ...(meta.length > 0 ? { meta: meta.join(' / ') } : {}) })
    }
    const next = body['next_page']
    if (body['has_more'] !== true || typeof next !== 'string' || next === '') break
    after = next
  }
  return out
}

async function elevenLabsGet(path: string, apiKey: string): Promise<unknown> {
  const res = await fetch(`${ELEVENLABS_URL}${path}`, {
    headers: { 'xi-api-key': apiKey },
    signal: AbortSignal.timeout(15_000),
  })
  // Never include the key or request headers in the error.
  if (!res.ok) throw new Error(`ElevenLabs ${path.split('?')[0]} failed: HTTP ${res.status}`)
  return res.json()
}

async function fetchElevenLabsModels(apiKey: string): Promise<CatalogItem[]> {
  const body = await elevenLabsGet('/v1/models', apiKey)
  if (!Array.isArray(body)) throw new Error('ElevenLabs: unexpected response')
  const out: CatalogItem[] = []
  for (const m of body) {
    if (!isRecord(m) || typeof m['model_id'] !== 'string' || m['can_do_text_to_speech'] !== true) continue
    if (ELEVENLABS_NO_STREAM.has(m['model_id'])) continue
    const name = typeof m['name'] === 'string' && m['name'] !== '' ? m['name'] : m['model_id']
    const langs = Array.isArray(m['languages']) ? m['languages'].length : 0
    out.push({
      provider: 'elevenlabs',
      id: m['model_id'],
      name,
      ...(langs > 0 ? { meta: `${langs} languages` } : {}),
    })
  }
  // The picker preselects the first model: put the fast default first.
  const d = out.findIndex((i) => i.id === ELEVENLABS_DEFAULT_MODEL)
  if (d > 0) out.unshift(...out.splice(d, 1))
  return out
}

async function fetchElevenLabsVoices(apiKey: string): Promise<CatalogItem[]> {
  const out: CatalogItem[] = []
  let token = ''
  for (let page = 0; page < MAX_VOICE_PAGES; page++) {
    const q = `page_size=${VOICE_PAGE}${token ? `&next_page_token=${encodeURIComponent(token)}` : ''}`
    const body = await elevenLabsGet(`/v2/voices?${q}`, apiKey)
    if (!isRecord(body)) throw new Error('ElevenLabs: unexpected response')
    const voices = Array.isArray(body['voices']) ? body['voices'] : []
    for (const v of voices) {
      if (!isRecord(v) || typeof v['voice_id'] !== 'string') continue
      const name = typeof v['name'] === 'string' && v['name'] !== '' ? v['name'] : v['voice_id']
      const labels = isRecord(v['labels']) ? v['labels'] : {}
      const meta = [labels['accent'], labels['gender'], v['category']].filter(
        (x): x is string => typeof x === 'string' && x !== '',
      )
      out.push({
        provider: 'elevenlabs',
        id: v['voice_id'],
        name,
        ...(meta.length > 0 ? { meta: meta.join(' / ') } : {}),
      })
    }
    const next = body['next_page_token']
    if (body['has_more'] !== true || typeof next !== 'string' || next === '') break
    token = next
  }
  return out
}

/** Hosted TTS providers (need an API key). A new hosted provider is one row. */
const TTS_PROVIDERS: Partial<
  Record<
    KeyProvider,
    {
      models: (apiKey: string) => Promise<CatalogItem[]>
      voices: (apiKey: string) => Promise<CatalogItem[]>
      fallbackModels: CatalogItem[]
    }
  >
> = {
  cartesia: {
    models: fetchCartesiaModels,
    voices: fetchCartesiaVoices,
    fallbackModels: CARTESIA_FALLBACK_MODELS,
  },
  elevenlabs: {
    models: fetchElevenLabsModels,
    voices: fetchElevenLabsVoices,
    fallbackModels: ELEVENLABS_FALLBACK_MODELS,
  },
}

const TTS_PROVIDER_IDS = (Object.keys(TTS_PROVIDERS) as KeyProvider[])

export function createCatalogService(deps: {
  settings: SettingsStore
  engines: Record<AiCli, CleanupEngine>
  downloads?: DownloadsService
}): CatalogService {
  // Cartesia entries remember which key they were loaded with; a changed key is a miss.
  const cache = new Map<string, CatalogItem[]>()
  const cacheKey = new Map<string, string>()

  const hitFor = (key: string, apiKey: string): CatalogItem[] | undefined =>
    cacheKey.get(key) === apiKey ? cache.get(key) : undefined

  async function cached(
    key: string,
    apiKey: string,
    refresh: boolean,
    load: () => Promise<CatalogItem[]>,
  ): Promise<CatalogItem[]> {
    const hit = hitFor(key, apiKey)
    if (hit && !refresh) return hit
    const items = await load()
    cache.set(key, items)
    cacheKey.set(key, apiKey)
    return items
  }

  async function ttsModels(provider: KeyProvider, refresh: boolean): Promise<CatalogItem[]> {
    const entry = TTS_PROVIDERS[provider]
    if (!entry) return []
    const apiKey = await deps.settings.getKey(provider)
    const fallback = entry.fallbackModels.map((i) => ({ ...i, ...(apiKey ? {} : { needsKey: true }) }))
    if (!apiKey) return fallback
    const key = `${provider}:models`
    try {
      return await cached(key, apiKey, refresh, async () => {
        const live = await entry.models(apiKey)
        if (live.length === 0) throw new Error('no TTS models')
        return live
      })
    } catch {
      return hitFor(key, apiKey) ?? fallback
    }
  }

  async function ttsVoices(provider: KeyProvider, refresh: boolean): Promise<CatalogItem[]> {
    const entry = TTS_PROVIDERS[provider]
    if (!entry) return []
    const apiKey = await deps.settings.getKey(provider)
    if (!apiKey) return []
    const key = `${provider}:voices`
    try {
      return await cached(key, apiKey, refresh, () => entry.voices(apiKey))
    } catch {
      return hitFor(key, apiKey) ?? []
    }
  }

  async function aiModels(cli: AiCli, refresh: boolean): Promise<CatalogItem[]> {
    const settings = await deps.settings.get()
    const configDir = settings.ai.configDir[cli]
    // A failing or empty engine (Codex stub, CLI missing) must not break the other lists, and is not cached.
    try {
      const items = await deps.engines[cli].listModels(configDir)
      if (items.length > 0) cache.set(`ai:${cli}:${configDir}`, items)
      return items
    } catch {
      const hit = cache.get(`ai:${cli}:${configDir}`)
      return refresh || !hit ? [] : hit
    }
  }

  return {
    async list(query: CatalogQuery): Promise<CatalogItem[]> {
      const refresh = query.refresh === true
      const wants = (p: string): boolean => query.provider === undefined || query.provider === p
      switch (query.kind) {
        case 'stt-model':
          return [
            ...(wants('sherpa') && deps.downloads ? sherpaCatalog(query.kind, deps.downloads) : []),
            ...(wants('deepgram') ? DEEPGRAM_MODELS.map((i) => ({ ...i })) : []),
          ]
        case 'tts-model': {
          if (query.provider === 'sherpa' || query.provider === 'macos') return []
          const ids = TTS_PROVIDER_IDS.filter((p) => wants(p))
          const lists = await Promise.all(ids.map((p) => ttsModels(p, refresh)))
          return lists.flat()
        }
        case 'tts-voice': {
          if (query.provider === 'sherpa' && deps.downloads) return sherpaCatalog(query.kind, deps.downloads)
          if (query.provider === 'macos') return listMacVoices()
          const ids = TTS_PROVIDER_IDS.filter((p) => wants(p))
          const lists = await Promise.all(ids.map((p) => ttsVoices(p, refresh)))
          return lists.flat()
        }
        case 'ai-model': {
          const clis = AI_CLIS.filter((c) => wants(c))
          const lists = await Promise.all(clis.map((c) => aiModels(c, refresh)))
          return lists.flat()
        }
        default:
          return []
      }
    },
  }
}
