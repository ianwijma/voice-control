// Lane E: text-to-speech service. Stub from P1.
import type { Pcm, TtsService } from '../../shared/contracts'

export function createTtsService(): TtsService {
  return {
    sampleRate: 24000,
    async *speak(): AsyncGenerator<Pcm> {},
    cancel: () => {},
  }
}
