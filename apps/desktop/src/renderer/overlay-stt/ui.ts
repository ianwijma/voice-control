// Lane A: STT overlay UI. Boot (P1) calls this; do not import window.vc here.
import type { MountSttOverlay } from '../boot/types'
import { createPill } from '../ui/pill'

export const mountSttOverlay: MountSttOverlay = (root) => {
  const pill = createPill(root, 'stt')
  return {
    setState: (s) => pill.setState(s.state, s.message),
    setLevel: (level) => pill.setLevel(level),
    setAccent: (accent) => pill.wave.setAccent(accent),
    onScale: (cb) => pill.onScale(cb),
  }
}
