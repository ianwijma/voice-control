// Lane P1: types window.vc (exposed by the preload).
/// <reference types="vite/client" />
import type { VcApi } from '../shared/contracts'

declare global {
  interface Window {
    vc: VcApi
  }
}

export {}
