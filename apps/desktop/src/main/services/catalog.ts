// Lane F: picker lists (models, voices). Stub from P1.
import type {
  AiCli,
  CatalogService,
  CleanupEngine,
  SettingsStore,
} from '../../shared/contracts'

export function createCatalogService(deps: {
  settings: SettingsStore
  engines: Record<AiCli, CleanupEngine>
}): CatalogService {
  void deps
  return {
    list: async () => [],
  }
}
