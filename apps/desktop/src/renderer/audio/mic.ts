// Lane D: microphone capture (16 kHz s16le mono). Stub from P1.
import type { StartMic } from '../boot/types'

export const startMic: StartMic = async (h) => {
  void h
  return { stop: async () => {} }
}
