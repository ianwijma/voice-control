// Lane D: Claude clean-up engine. Stub from P1.
import type { CleanupEngine } from '../../shared/contracts'

export function createClaudeCleanup(): CleanupEngine {
  return {
    clean: async (text) => text,
    listModels: async () => [],
    detect: async () => false,
  }
}
