// Lane G: Codex clean-up engine. Stub from P1.
import type { CleanupEngine } from '../../shared/contracts'

export function createCodexCleanup(): CleanupEngine {
  return {
    clean: async (text) => text,
    listModels: async () => [],
    detect: async () => false,
  }
}
