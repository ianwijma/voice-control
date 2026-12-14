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
    !isDevTask(ctx.argv)
  )
}

/**
 * Pure: the command to run. An AppImage must start through its own file (APPIMAGE), not the binary inside its mount:
 * the mount (or the extracted copy) is removed when this process exits. Started with `--appimage-extract-and-run`
 * (no FUSE), APPDIR is not a `.mount_*` directory and the new process must extract again.
 */
export function relaunchCommand(
  execPath: string,
  argv: readonly string[],
  env: { APPIMAGE?: string | undefined; APPDIR?: string | undefined },
): { command: string; args: string[]; env: Record<string, string> } {
  const extra: Record<string, string> = {}
  if (env.APPIMAGE && env.APPDIR && !/[\\/]\.mount_[^\\/]+/.test(env.APPDIR)) extra['APPIMAGE_EXTRACT_AND_RUN'] = '1'
  return { command: env.APPIMAGE || execPath, args: ['--ozone-platform=x11', ...argv.slice(1)], env: extra }
}

/** Starts the replacement process, detached. The caller exits afterwards. */
export function spawnX11Relaunch(): void {
  const { command, args, env } = relaunchCommand(process.execPath, process.argv, process.env)
  spawn(command, args, { detached: true, stdio: 'inherit', env: { ...process.env, ...env } }).unref()
}
