// Lane P1: builds every main-process service once. P3 wires them together.
import { createPlatform } from '../platform'
import { createCatalogService } from './catalog'
import { createClaudeCleanup } from './cleanup-claude'
import { createCodexCleanup } from './cleanup-codex'
import { createSettingsStore } from './settings'
import { createSttService } from './stt'
import { createTtsService } from './tts'

export function createServices() {
  // VC_SETTINGS_DIR: dev/test override of the settings dir (default: Electron userData).
  const settingsDir = process.env['VC_SETTINGS_DIR']
  const settings = createSettingsStore(settingsDir ? { dir: settingsDir } : {})
  const engines = { claude: createClaudeCleanup(), codex: createCodexCleanup() }
  return {
    platform: createPlatform(),
    stt: createSttService(),
    engines,
    tts: createTtsService(),
    settings,
    catalog: createCatalogService({ settings, engines }),
  }
}

export type Services = ReturnType<typeof createServices>
