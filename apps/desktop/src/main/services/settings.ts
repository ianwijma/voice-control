// Lane F: settings JSON + safeStorage keys. Stub from P1 (in-memory, no key storage).
import { DEFAULT_SETTINGS, type KeyStatus, type Settings, type SettingsStore } from '../../shared/contracts'

const NO_KEYS: KeyStatus = { deepgram: false, cartesia: false, elevenlabs: false }

export function createSettingsStore(): SettingsStore {
  let current: Settings | null = null
  return {
    get: async () => structuredClone(current ?? DEFAULT_SETTINGS),
    set: async (settings) => {
      current = structuredClone(settings)
      return structuredClone(current)
    },
    setKey: async () => ({ ...NO_KEYS }),
    getKey: async () => '',
    keyStatus: async () => ({ ...NO_KEYS }),
  }
}
