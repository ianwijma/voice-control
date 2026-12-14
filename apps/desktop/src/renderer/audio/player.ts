// Lane E: streaming PCM playback. Stub from P1.
import type { TtsControl, TtsPcmChunk } from '../../shared/contracts'

export interface Player {
  push(chunk: TtsPcmChunk): void
  control(c: TtsControl): void
  onLevel(cb: (l: number) => void): void
  onProgress(cb: (p: number) => void): void
}

export function createPlayer(): Player {
  return {
    push: () => {},
    control: () => {},
    onLevel: () => {},
    onProgress: () => {},
  }
}
