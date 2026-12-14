// Lane F: picker lists (rows 13, 14, 16, 18).
// - stt-model: Deepgram, static list.
// - tts-model / tts-voice: Cartesia API with the stored key.
// - ai-model: each engine's listModels(configDir) through the contract; a failing engine gives [].
import type {
  AiCli,
  CatalogItem,
  CatalogQuery,
  CatalogService,
  CleanupEngine,
  SettingsStore,
} from '../../shared/contracts'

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

export function createCatalogService(deps: {
  settings: SettingsStore
  engines: Record<AiCli, CleanupEngine>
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
          return wants('deepgram') ? DEEPGRAM_MODELS.map((i) => ({ ...i })) : []
        case 'tts-model': {
          if (!wants('cartesia')) return []
          const apiKey = await deps.settings.getKey('cartesia')
          const fallback = CARTESIA_FALLBACK_MODELS.map((i) => ({ ...i, ...(apiKey ? {} : { needsKey: true }) }))
          if (!apiKey) return fallback
          try {
            const items = await cached('cartesia:models', apiKey, refresh, async () => {
              const live = await fetchCartesiaModels(apiKey)
              if (live.length === 0) throw new Error('no TTS models')
              return live
            })
            return items
          } catch {
            return hitFor('cartesia:models', apiKey) ?? fallback
          }
        }
        case 'tts-voice': {
          if (!wants('cartesia')) return []
          const apiKey = await deps.settings.getKey('cartesia')
          if (!apiKey) return []
          try {
            return await cached('cartesia:voices', apiKey, refresh, () => fetchCartesiaVoices(apiKey))
          } catch {
            return hitFor('cartesia:voices', apiKey) ?? []
          }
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
