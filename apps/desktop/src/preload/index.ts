// Lane P1: preload bridge exposing window.vc. Channel allow-lists derive from the contract.
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type {
  InvokeChannels,
  MainToRenderer,
  RendererToMain,
  VcApi,
} from '../shared/contracts'

const ON: (keyof MainToRenderer)[] = ['stt:state', 'tts:state', 'tts:pcm', 'tts:control']
const SEND: (keyof RendererToMain)[] = ['stt:pcm', 'tts:control']
const INVOKE: (keyof InvokeChannels)[] = [
  'settings:get',
  'settings:set',
  'catalog:list',
  'keys:set',
  'keys:status',
]

function assertAllowed(allowed: readonly string[], channel: string): void {
  if (!allowed.includes(channel)) throw new Error(`[vc] channel not allowed: ${channel}`)
}

const api: VcApi = {
  on(channel, cb) {
    assertAllowed(ON, channel)
    const wrapper = (_e: IpcRendererEvent, payload: unknown) => {
      cb(payload as Parameters<typeof cb>[0])
    }
    ipcRenderer.on(channel, wrapper)
    return () => {
      ipcRenderer.removeListener(channel, wrapper)
    }
  },
  send(channel, payload) {
    assertAllowed(SEND, channel)
    ipcRenderer.send(channel, payload)
  },
  invoke(channel, ...req) {
    assertAllowed(INVOKE, channel)
    return ipcRenderer.invoke(channel, ...req)
  },
}

contextBridge.exposeInMainWorld('vc', api)
