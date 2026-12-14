// Lane F: settings JSON + API keys in Electron safeStorage (encrypted, never in settings.json).
//
// Files in the settings dir (default: Electron userData):
// - settings.json: the Settings object, merged over DEFAULT_SETTINGS on load.
// - keys.json: provider -> base64 of the safeStorage ciphertext.
// When safeStorage has no backend (no keyring), keys live in memory for this run only; they are
// never written as plain text.
import { app, safeStorage } from 'electron'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  DEFAULT_SETTINGS,
  type KeyProvider,
  type KeyStatus,
  type Settings,
  type SettingsStore,
} from '../../shared/contracts'

const PROVIDERS: readonly KeyProvider[] = ['deepgram', 'cartesia', 'elevenlabs']

export interface SettingsStoreOptions {
  /** Folder for settings.json and keys.json. Default: Electron userData. Tests and dev tasks pass a temp dir. */
  dir?: string
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** Merge `saved` over `base`: a value is taken only when it has the same type as the default; unknown keys are dropped. */
function mergeOver<T>(base: T, saved: unknown): T {
  if (!isRecord(base)) return typeof saved === typeof base && saved !== null ? (saved as T) : base
  if (!isRecord(saved)) return structuredClone(base)
  const out: Record<string, unknown> = {}
  for (const [k, def] of Object.entries(base)) out[k] = mergeOver(def, saved[k])
  return out as T
}

async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as unknown
  } catch {
    return undefined // missing or corrupt
  }
}

async function writeJsonAtomic(dir: string, name: string, data: unknown): Promise<void> {
  await mkdir(dir, { recursive: true })
  const tmp = join(dir, `${name}.tmp`)
  await writeFile(tmp, JSON.stringify(data, null, 2), { mode: 0o600 })
  await rename(tmp, join(dir, name))
}

export function createSettingsStore(opts: SettingsStoreOptions = {}): SettingsStore {
  const dir = (): string => opts.dir ?? app.getPath('userData')
  let current: Settings | null = null
  /** Decrypted keys, loaded lazily; also holds keys that could not be encrypted (memory only). */
  let keys: Partial<Record<KeyProvider, string>> | null = null
  let queue: Promise<unknown> = Promise.resolve()
  // Serialise all writes and key loads so concurrent calls never interleave file writes.
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.then(fn, fn)
    queue = run.catch(() => undefined)
    return run
  }

  async function load(): Promise<Settings> {
    if (current) return current
    current = mergeOver(DEFAULT_SETTINGS, await readJson(join(dir(), 'settings.json')))
    return current
  }

  async function loadKeys(): Promise<Partial<Record<KeyProvider, string>>> {
    if (keys) return keys
    const out: Partial<Record<KeyProvider, string>> = {}
    const raw = await readJson(join(dir(), 'keys.json'))
    if (isRecord(raw) && safeStorage.isEncryptionAvailable()) {
      for (const p of PROVIDERS) {
        const enc = raw[p]
        if (typeof enc !== 'string' || enc === '') continue
        try {
          out[p] = safeStorage.decryptString(Buffer.from(enc, 'base64'))
        } catch {
          // undecryptable (other machine / keyring reset): treat as not stored
        }
      }
    }
    keys = out
    return out
  }

  const status = (k: Partial<Record<KeyProvider, string>>): KeyStatus => ({
    deepgram: !!k.deepgram,
    cartesia: !!k.cartesia,
    elevenlabs: !!k.elevenlabs,
  })

  return {
    get: async () => structuredClone(await load()),
    set: (settings) =>
      serial(async () => {
        const merged = mergeOver(DEFAULT_SETTINGS, settings)
        await writeJsonAtomic(dir(), 'settings.json', merged)
        current = merged
        return structuredClone(merged)
      }),
    setKey: (provider, key) =>
      serial(async () => {
        const k = await loadKeys()
        if (key === null || key === '') delete k[provider]
        else k[provider] = key
        if (safeStorage.isEncryptionAvailable()) {
          const enc: Record<string, string> = {}
          for (const p of PROVIDERS) {
            const v = k[p]
            if (v) enc[p] = safeStorage.encryptString(v).toString('base64')
          }
          await writeJsonAtomic(dir(), 'keys.json', enc)
        }
        return status(k)
      }),
    getKey: (provider) => serial(async () => (await loadKeys())[provider] ?? ''),
    keyStatus: () => serial(async () => status(await loadKeys())),
  }
}
