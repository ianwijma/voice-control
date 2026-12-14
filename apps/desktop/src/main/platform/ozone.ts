// Packaged builds have no shell launcher, so on a Wayland session the app must restart itself with
// `--ozone-platform=x11` (what apps/desktop/bin/voice-control adds in dev). Chromium picks the display backend before
// any JavaScript runs, so `app.commandLine.appendSwitch('ozone-platform', 'x11')` is too late (checked: the windows
// stay native Wayland). The overlays rely on X11 (always-on-top, no focus, absolute position).
import { spawn } from 'node:child_process'

export interface OzoneContext {
  isPackaged: boolean
  platform: NodeJS.Platform
  sessionType: string | undefined
  argv: readonly string[]
  /** APPIMAGE / APPDIR of the running process (set by the AppImage runtime). */
  env?: { APPIMAGE?: string | undefined; APPDIR?: string | undefined }
}

/**
 * Pure: an AppImage started with `--appimage-extract-and-run` (no FUSE). The runtime extracts to a fixed temp dir and
 * deletes it when the first copy exits, so a relaunch would race with that clean-up.
 */
export function isExtractedAppImage(env: { APPIMAGE?: string | undefined; APPDIR?: string | undefined }): boolean {
  return Boolean(env.APPIMAGE && env.APPDIR && !/[\\/]\.mount_[^\\/]+/.test(env.APPDIR))
}

const hasOzoneFlag = (argv: readonly string[]): boolean =>
  argv.some((a) => a === '--ozone-platform' || a.startsWith('--ozone-platform='))

const isDevTask = (argv: readonly string[]): boolean =>
  argv.some((a) => a === '--dev-task' || a.startsWith('--dev-task='))

/** Pure: should this process restart itself with `--ozone-platform=x11`? */
export function needsX11Relaunch(ctx: OzoneContext): boolean {
  return (
    ctx.isPackaged &&
    ctx.platform === 'linux' &&
    ctx.sessionType === 'wayland' &&
    !hasOzoneFlag(ctx.argv) &&
    !isDevTask(ctx.argv) &&
    !isExtractedAppImage(ctx.env ?? {})
  )
}

/**
 * Pure: the command to run. A FUSE-mounted AppImage must start through its own file (APPIMAGE), not the binary inside
 * its mount: the mount is removed when this process exits.
 */
export function relaunchCommand(
  execPath: string,
  argv: readonly string[],
  env: { APPIMAGE?: string | undefined },
): { command: string; args: string[] } {
  return { command: env.APPIMAGE || execPath, args: ['--ozone-platform=x11', ...argv.slice(1)] }
}

/**
 * Starts the replacement process, detached. Resolves once it has started, rejects when it could not be started (the
 * caller then keeps running without the flag).
 */
export function spawnX11Relaunch(): Promise<void> {
  const { command, args } = relaunchCommand(process.execPath, process.argv, process.env)
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { detached: true, stdio: 'inherit' })
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })
}
