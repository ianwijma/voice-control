// Lane A: STT overlay UI. Boot (P1) calls this; do not import window.vc here.
import type { MountSttOverlay } from '../boot/types'
import { createPill } from '../ui/pill'

export const mountSttOverlay: MountSttOverlay = (root) => {
  const pill = createPill(root, 'stt')
  // Esc on a long dictation: a caption under the pill asks for a second Esc.
  const hint = document.createElement('div')
  hint.className = 'pill-hint'
  hint.setAttribute('role', 'alert')
  hint.textContent = 'Press Esc again to stop dictating'
  hint.hidden = true
  root.append(hint)
  return {
    setState: (s) => {
      pill.setState(s.state, s.message)
      hint.hidden = !(s.state === 'listening' && s.confirmStop === true)
    },
    setLevel: (level) => pill.setLevel(level),
    setAccent: (accent) => pill.wave.setAccent(accent),
    onScale: (cb) => pill.onScale(cb),
  }
}
