// Lane E: text-to-speech service. Stub from P1.
import type { Pcm, TtsService, TtsStream } from '../../shared/contracts'

export function createTtsService(): TtsService {
  return {
    speak(): TtsStream {
      return {
        sampleRate: 24000,
        async *[Symbol.asyncIterator](): AsyncGenerator<Pcm> {},
      }
    },
    cancel: () => {},
  }
}
