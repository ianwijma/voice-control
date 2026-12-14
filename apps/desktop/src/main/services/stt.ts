// Lane D: streaming speech-to-text service. Stub from P1.
import type { SttService } from '../../shared/contracts'

export function createSttService(): SttService {
  return {
    start: () => ({
      push: () => {},
      onTurn: () => {},
      onError: () => {},
      finish: async () => '',
      cancel: () => {},
    }),
  }
}
