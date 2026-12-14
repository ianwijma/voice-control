// Lane P1: builds every main-process service once. P3 wires them together.
import { cleanPartials } from '@pva/stt-sherpa'
import { createPlatform } from '../platform'
import { createCatalogService } from './catalog'
import { createClaudeCleanup } from './cleanup-claude'
import { createCodexCleanup } from './cleanup-codex'
import type { ModelProgress } from '../../shared/contracts'
import { createDownloadsService, localModelsRoot } from './downloads'
import { createSettingsStore } from './settings'
import { createSttService } from './stt'
import { createTtsService } from './tts'

export function createServices(opts: { onModelProgress?: (p: ModelProgress) => void } = {}) {
  // VC_SETTINGS_DIR: dev/test override of the settings dir (default: Electron userData).
  const settingsDir = process.env['VC_SETTINGS_DIR']
  const settings = createSettingsStore(settingsDir ? { dir: settingsDir } : {})
  const engines = { claude: createClaudeCleanup(), codex: createCodexCleanup() }
  const downloads = createDownloadsService({
    modelsRoot: localModelsRoot,
    emit: (p) => opts.onModelProgress?.(p),
  })
  // Startup only (nothing is downloading yet): drop `.downloads/*.part` and `.unpack-*` leftovers.
  for (const kind of ['stt', 'tts'] as const) {
    void cleanPartials(downloads.modelDir(kind)).catch(() => {})
  }
  return {
    downloads,
    platform: createPlatform(),
    stt: createSttService(),
    engines,
    tts: createTtsService(),
    settings,
    catalog: createCatalogService({ settings, engines, downloads }),
  }
}

export type Services = ReturnType<typeof createServices>
