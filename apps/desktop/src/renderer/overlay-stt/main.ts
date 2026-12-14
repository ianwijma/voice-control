// Lane A: STT overlay. Stub from P1.
import '../ui/glass.css'

const pill = document.getElementById('pill')
let text = 'STT overlay'

function render(): void {
  if (pill) pill.textContent = text
}

window.vc.on('stt:state', (s) => {
  text = 'STT: ' + s.state
  render()
})
render()
