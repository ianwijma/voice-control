// Lane F: catalog dev task. Run: pnpm task catalog
// Prints each picker list (count + a few items). Keys come from DEEPGRAM_API_KEY / CARTESIA_API_KEY in the
// environment, else from .env / .env.local in the reuse project (read-only). Uses a temp settings dir, so the
// real settings file is never touched. Keys are never printed.
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CatalogItem, CatalogQuery, KeyProvider } from '../../shared/contracts'
import { createCatalogService } from '../services/catalog'
import { createSettingsStore } from '../services/settings'
import type { DevTask } from './types'

const REUSE_DIR = '/home/ian/.t3/projects/personal-voice-assistance'
const KEY_VARS: Record<KeyProvider, string> = {
  deepgram: 'DEEPGRAM_API_KEY',
  cartesia: 'CARTESIA_API_KEY',
  elevenlabs: 'ELEVENLABS_API_KEY',
}

async function readEnvFile(file: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  let text = ''
  try {
    text = await readFile(file, 'utf8')
  } catch {
    return out
  }
  for (const line of text.split('\n')) {
    const m = /^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line)
    if (!m) continue
    out[m[1] as string] = (m[2] as string).replace(/^(['"])(.*)\1$/, '$2')
  }
  return out
}

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export default (async (ctx) => {
  const dir = await mkdtemp(join(tmpdir(), 'vc-catalog-'))
  try {
    const files = await Promise.all(['.env', '.env.local'].map((f) => readEnvFile(join(REUSE_DIR, f))))
    const fileVars = Object.assign({}, ...files) as Record<string, string>
    const settings = createSettingsStore({ dir })
    for (const p of Object.keys(KEY_VARS) as KeyProvider[]) {
      const v = process.env[KEY_VARS[p]] || fileVars[KEY_VARS[p]]
      if (v) await settings.setKey(p, v)
    }
    const status = await settings.keyStatus()
    ctx.log(`keys present: deepgram=${status.deepgram} cartesia=${status.cartesia} elevenlabs=${status.elevenlabs}`)

    const catalog = createCatalogService({ settings, engines: ctx.services.engines })
    const show = async (label: string, q: CatalogQuery): Promise<void> => {
      try {
        const items: CatalogItem[] = await catalog.list(q)
        const sample = items
          .slice(0, 4)
          .map((i) => `${i.id} (${i.name})`)
          .join(', ')
        ctx.log(`LIST ${label}: ${items.length} items${sample ? ` e.g. ${sample}` : ''}`)
      } catch (e) {
        ctx.log(`LIST ${label}: FAILED ${errMsg(e)}`)
      }
    }
    await show('stt-model deepgram', { kind: 'stt-model', provider: 'deepgram' })
    await show('tts-model cartesia', { kind: 'tts-model', provider: 'cartesia' })
    await show('tts-voice cartesia', { kind: 'tts-voice', provider: 'cartesia' })
    await show('tts-model elevenlabs', { kind: 'tts-model', provider: 'elevenlabs' })
    await show('tts-voice elevenlabs', { kind: 'tts-voice', provider: 'elevenlabs' })
    await show('ai-model claude', { kind: 'ai-model', provider: 'claude' })
    await show('ai-model codex', { kind: 'ai-model', provider: 'codex' })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}) satisfies DevTask
