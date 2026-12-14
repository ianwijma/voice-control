// Lane A: STT overlay UI. Stub from P1. Boot (P1) calls this; do not import window.vc here.
import type { MountSttOverlay } from '../boot/types'

export const mountSttOverlay: MountSttOverlay = (root) => {
  const pill = document.createElement('div')
  pill.id = 'pill'
  pill.textContent = 'STT overlay'
  root.append(pill)
  return {
    setState: (s) => {
      pill.textContent = 'STT: ' + s.state
    },
    setLevel: () => {},
    setAccent: (accent) => {
      pill.style.borderColor = accent
    },
  }
}
