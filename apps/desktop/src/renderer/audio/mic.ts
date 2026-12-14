// Lane D: microphone capture (16 kHz s16le mono). Stub from P1.
import type { Pcm } from '../../shared/contracts'

export interface MicHandle {
  stop(): Promise<void>
}

export async function startMic(
  onChunk: (pcm: Pcm) => void,
  onLevel: (level: number) => void,
): Promise<MicHandle> {
  void onChunk
  void onLevel
  return { stop: async () => {} }
}
