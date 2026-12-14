// Lane P1: dev-task types. Run a task with `pnpm task <name>` (see README).
import type { BrowserWindow } from 'electron'
import type { MainToRenderer, RendererToMain, WindowId } from '../../shared/contracts'
import type { Services } from '../services'

/**
 * platform.init/dispose are not run for tasks; a task that registers shortcuts
 * must unregister them itself.
 */
export interface DevContext {
  services: Services
  windows: Record<WindowId, BrowserWindow>
  showOverlay(id: 'stt-overlay' | 'tts-overlay'): void
  send<C extends keyof MainToRenderer>(win: WindowId, channel: C, payload: MainToRenderer[C]): void
  onRenderer<C extends keyof RendererToMain>(
    channel: C,
    cb: (payload: RendererToMain[C]) => void,
  ): void
  log(msg: string): void
  args: string[]
}

/** Return 'keep-open' to keep the app running after the task finishes. */
export type DevTask = (ctx: DevContext) => Promise<void | 'keep-open'>
