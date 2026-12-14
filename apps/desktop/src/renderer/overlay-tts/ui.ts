// Lane A: TTS overlay UI. Boot (P1) calls this; do not import window.vc here.
import type { TtsControl } from '../../shared/contracts'
import type { MountTtsOverlay } from '../boot/types'
import { createPill } from '../ui/pill'

export const mountTtsOverlay: MountTtsOverlay = (root) => {
  const pill = createPill(root, 'tts')
  let control: ((c: TtsControl) => void) | null = null
  let state: string = 'hidden'
  // A click toggles pause / resume; Esc (shortcut, handled by main) stops.
  pill.onClick(() => {
    if (state === 'speaking') control?.('pause')
    else if (state === 'paused') control?.('resume')
  })
  return {
    setState: (s) => {
      state = s.state
      pill.setState(s.state, s.message)
    },
    setLevel: (level) => pill.setLevel(level),
    setProgress: (progress) => pill.setProgress(progress),
    setAccent: (accent) => pill.wave.setAccent(accent),
    onControl: (cb) => {
      control = cb
    },
  }
}
