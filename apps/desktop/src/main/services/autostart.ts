// Start at login (Settings.general.launchAtLogin).
// - Linux: an XDG autostart entry, $XDG_CONFIG_HOME/autostart/com.voicecontrol.VoiceControl.desktop.
// - macOS / Windows: Electron login item. Packaged builds only (in dev it would register the bare Electron binary).
// Every start entry passes HIDDEN_FLAG, so the app starts in the tray without opening settings.
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { app } from 'electron'
import { HIDDEN_FLAG } from '../../shared/contracts'

export const AUTOSTART_FILE = 'com.voicecontrol.VoiceControl.desktop'

export interface Autostart {
  /** Makes the OS start entry match `enabled`. Writes only when something changes. */
  apply(enabled: boolean): Promise<void>
}

/** Pure: one argument quoted for a desktop entry Exec line (freedesktop Desktop Entry spec). */
export function desktopExecArg(arg: string): string {
  if (arg !== '' && !/[\s"'\\`$<>~|&;*?#()]/.test(arg)) return arg
  return `"${arg.replace(/(["`$\\])/g, '\\$1')}"`
}

/** Pure: the autostart .desktop file for this command. */
export function autostartEntry(command: string[]): string {
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Voice Control',
    `Exec=${command.map(desktopExecArg).join(' ')}`,
    'Terminal=false',
    'X-GNOME-Autostart-enabled=true',
    '',
  ].join('\n')
}

/**
 * Pure: the command that starts this install. AppImage: the AppImage file (the mount path changes every run).
 * Packaged (deb): the executable. Dev: the bin/voice-control launcher (adds the sandbox and ozone flags).
 */
export function launchCommand(ctx: {
  isPackaged: boolean
  execPath: string
  appPath: string
  env: { APPIMAGE?: string | undefined }
}): string[] {
  if (ctx.env.APPIMAGE) return [ctx.env.APPIMAGE, HIDDEN_FLAG]
  if (ctx.isPackaged) return [ctx.execPath, HIDDEN_FLAG]
  return [join(ctx.appPath, 'bin', 'voice-control'), HIDDEN_FLAG]
}

export function createAutostart(opts: { configDir?: string } = {}): Autostart {
  if (process.platform === 'linux') {
    const configDir = opts.configDir ?? (process.env['XDG_CONFIG_HOME'] || join(homedir(), '.config'))
    const dir = join(configDir, 'autostart')
    const file = join(dir, AUTOSTART_FILE)
    return {
      async apply(enabled) {
        if (!enabled) {
          await rm(file, { force: true })
          return
        }
        const content = autostartEntry(
          launchCommand({ isPackaged: app.isPackaged, execPath: process.execPath, appPath: app.getAppPath(), env: process.env }),
        )
        const old = existsSync(file) ? await readFile(file, 'utf8').catch(() => '') : ''
        if (old === content) return
        await mkdir(dir, { recursive: true })
        await writeFile(file, content, { mode: 0o644 })
      },
    }
  }
  return {
    async apply(enabled) {
      if (!app.isPackaged) {
        if (enabled) throw new Error('Start at login works only in the installed app')
        return
      }
      if (app.getLoginItemSettings().openAtLogin === enabled) return
      app.setLoginItemSettings({ openAtLogin: enabled, args: [HIDDEN_FLAG] })
    },
  }
}

/** True when this process was started by the login entry (and should not open settings). */
export function startedHidden(argv: string[]): boolean {
  if (argv.includes(HIDDEN_FLAG)) return true
  // macOS 13+ login items cannot pass args; ask the OS instead.
  return process.platform === 'darwin' && app.getLoginItemSettings().wasOpenedAtLogin === true
}
