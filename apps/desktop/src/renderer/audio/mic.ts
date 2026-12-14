// Lane D: microphone capture (16 kHz s16le mono). Stub from P1.
// CSP (overlay index.html: default-src 'self') blocks blob:/data: worklets. Ship the
// AudioWorklet as its own file in renderer/audio/ and load it with a Vite URL import,
// e.g. `import workletUrl from './mic-worklet.ts?worker&url'` then
// `ctx.audioWorklet.addModule(workletUrl)`. Do not relax the CSP.
import type { StartMic } from '../boot/types'

export const startMic: StartMic = async (h) => {
  void h
  return { stop: async () => {} }
}
