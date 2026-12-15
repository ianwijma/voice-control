// P1: STT overlay boot. Wires IPC + mic to the lane A view (data flow: see ./types.ts).
import '../ui/glass.css'
import { startMic } from '../audio/mic'
import { mountSttOverlay } from '../overlay-stt/ui'
import type { MicHandle } from './types'

const view = mountSttOverlay(document.body)
const vc = window.vc

void vc.invoke('settings:get').then((s) => view.setAccent(s.stt.accent))
vc.on('settings:changed', (s) => view.setAccent(s.stt.accent))
view.onScale((scale) => vc.send('pill:scale', scale))

let mic: MicHandle | null = null
// Serialises start/stop so they never overlap.
let chain: Promise<void> = Promise.resolve()

const errMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e))

async function start(): Promise<void> {
  if (mic) return
  try {
    mic = await startMic({
      onChunk: (pcm) => vc.send('stt:pcm', pcm),
      onLevel: (level) => view.setLevel(level),
      onError: (e) => vc.send('stt:mic', { state: 'error', message: e.message }),
    })
    vc.send('stt:mic', { state: 'started' })
  } catch (e) {
    vc.send('stt:mic', { state: 'error', message: errMessage(e) })
  }
}

async function stop(): Promise<void> {
  if (!mic) return
  const handle = mic
  mic = null
  try {
    await handle.stop()
  } catch (e) {
    vc.send('stt:mic', { state: 'error', message: errMessage(e) })
  }
  view.setLevel(0)
  vc.send('stt:mic', { state: 'stopped' })
}

vc.on('stt:state', (s) => {
  view.setState(s)
  chain = chain.then(() => (s.state === 'listening' ? start() : stop()))
})
