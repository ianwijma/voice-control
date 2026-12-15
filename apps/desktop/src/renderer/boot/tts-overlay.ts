// P1: TTS overlay boot. Wires IPC + player to the lane A view (data flow: see ./types.ts).
import '../ui/glass.css'
import { createPlayer } from '../audio/player'
import { mountTtsOverlay } from '../overlay-tts/ui'

const view = mountTtsOverlay(document.body)
const vc = window.vc

void vc.invoke('settings:get').then((s) => view.setAccent(s.tts.accent))
vc.on('settings:changed', (s) => view.setAccent(s.tts.accent))

const player = createPlayer({
  onState: (ev) => {
    vc.send('tts:playback', ev)
    view.setProgress(ev.progress)
  },
  onLevel: (level) => view.setLevel(level),
})

vc.on('tts:pcm', (chunk) => player.push(chunk))
vc.on('tts:control', (c) => player.control(c))
vc.on('tts:state', (s) => view.setState(s))
view.onControl((c) => vc.send('tts:control', c))
view.onScale((scale) => vc.send('pill:scale', scale))
