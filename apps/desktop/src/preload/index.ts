// Lane P1: preload bridge exposing window.vc. Channel allow-lists come only from WINDOW_SCOPES.
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import {
  WINDOW_ARG_PREFIX,
  WINDOW_SCOPES,
  type VcApi,
  type WindowId,
  type WindowScope,
} from '../shared/contracts'

function windowScope(): WindowScope | null {
  const arg = process.argv.find((a) => a.startsWith(WINDOW_ARG_PREFIX))
  if (!arg) return null
  const id = arg.slice(WINDOW_ARG_PREFIX.length)
  return Object.hasOwn(WINDOW_SCOPES, id) ? WINDOW_SCOPES[id as WindowId] : null
}

function assertAllowed(allowed: readonly string[], channel: string): void {
  if (!allowed.includes(channel)) throw new Error(`[vc] channel not allowed: ${channel}`)
}

function createApi(scope: WindowScope | null): VcApi {
  if (!scope) {
    // Unknown window id: every call throws.
    const fail = (): never => {
      throw new Error('[vc] unknown window id: no channels available')
    }
    return { on: fail, send: fail, invoke: fail }
  }
  return {
    on(channel, cb) {
      assertAllowed(scope.on, channel)
      const wrapper = (_e: IpcRendererEvent, payload: unknown) => {
        cb(payload as Parameters<typeof cb>[0])
      }
      ipcRenderer.on(channel, wrapper)
      return () => {
        ipcRenderer.removeListener(channel, wrapper)
      }
    },
    send(channel, payload) {
      assertAllowed(scope.send, channel)
      ipcRenderer.send(channel, payload)
    },
    invoke(channel, ...req) {
      assertAllowed(scope.invoke, channel)
      return ipcRenderer.invoke(channel, ...req)
    },
  }
}

contextBridge.exposeInMainWorld('vc', createApi(windowScope()))
