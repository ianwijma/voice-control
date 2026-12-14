// Lane A: TTS overlay UI. Stub from P1. Boot (P1) calls this; do not import window.vc here.
import type { TtsControl } from '../../shared/contracts'
import type { MountTtsOverlay } from '../boot/types'

export const mountTtsOverlay: MountTtsOverlay = (root) => {
  const pill = document.createElement('div')
  pill.id = 'pill'
  pill.textContent = 'TTS overlay'
  root.append(pill)
  let control: ((c: TtsControl) => void) | null = null
  void control
  return {
    setState: (s) => {
      pill.textContent = 'TTS: ' + s.state
    },
    setLevel: () => {},
    setProgress: () => {},
    setAccent: (accent) => {
      pill.style.borderColor = accent
    },
    onControl: (cb) => {
      control = cb
    },
  }
}
