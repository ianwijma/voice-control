// Lane A: TTS overlay. Stub from P1.
import '../ui/glass.css'

const pill = document.getElementById('pill')
let text = 'TTS overlay'

function render(): void {
  if (pill) pill.textContent = text
}

window.vc.on('tts:state', (s) => {
  text = 'TTS: ' + s.state
  render()
})
render()
