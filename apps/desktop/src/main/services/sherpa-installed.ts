// V3: is the local model for the saved setting on disk? (Used by the orchestrator before it starts a local session.)
import * as SherpaStt from '@pva/stt-sherpa'
import * as SherpaTts from '@pva/tts-sherpa'
import { localModelDir } from './downloads'

export const NOT_DOWNLOADED = 'local model not downloaded'

export function sherpaSttInstalled(model: string): boolean {
  const name = SherpaStt.resolvePresetName(model)
  return name !== undefined && SherpaStt.isInstalled(name, localModelDir('stt'))
}

export function sherpaTtsInstalled(voice: string): boolean {
  return SherpaTts.isInstalled(voice || SherpaTts.DEFAULT_PRESET, localModelDir('tts'))
}
