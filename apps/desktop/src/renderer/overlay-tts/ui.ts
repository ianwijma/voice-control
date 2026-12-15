// Lane A: TTS overlay UI. Boot (P1) calls this; do not import window.vc here.
import type { TtsControl } from '../../shared/contracts'
import type { MountTtsOverlay } from '../boot/types'
import { createPill } from '../ui/pill'

export const mountTtsOverlay: MountTtsOverlay = (root) => {
  const pill = createPill(root, 'tts')
  let control: ((c: TtsControl) => void) | null = null
  // The pill only reacts to dragging (decision 29). Pause / resume is the shortcut,
  // Esc (handled by main) stops; nothing is sent to main from a click.
  return {
    setState: (s) => {
      pill.setState(s.state, s.message)
    },
    setLevel: (level) => pill.setLevel(level),
    setProgress: (progress) => pill.setProgress(progress),
    setAccent: (accent) => pill.wave.setAccent(accent),
    onScale: (cb) => pill.onScale(cb),
    onControl: (cb) => {
      control = cb
    },
  }
}
