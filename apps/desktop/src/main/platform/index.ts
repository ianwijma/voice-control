// Lane C: picks the Platform impl per session type. Stub from P1.
import type { Platform } from '../../shared/contracts'
import { createMacPlatform } from './mac'
import { createWaylandPlatform } from './wayland'
import { createX11Platform } from './x11'

export function createPlatform(): Platform {
  if (process.platform === 'darwin') return createMacPlatform()
  if (process.platform === 'linux' && process.env['XDG_SESSION_TYPE'] === 'wayland') {
    return createWaylandPlatform()
  }
  return createX11Platform()
}
