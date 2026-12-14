import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: {} }))

const { autostartEntry, desktopExecArg, launchCommand } = await import('./autostart')

describe('desktopExecArg', () => {
  it('leaves plain paths alone', () => {
    expect(desktopExecArg('/opt/voice-control/voice-control')).toBe('/opt/voice-control/voice-control')
  })
  it('quotes spaces and escapes reserved characters', () => {
    expect(desktopExecArg('/home/u/My Apps/vc.AppImage')).toBe('"/home/u/My Apps/vc.AppImage"')
    expect(desktopExecArg('/a/$b"c')).toBe('"/a/\\$b\\"c"')
  })
})

describe('launchCommand', () => {
  const base = { isPackaged: true, execPath: '/opt/voice-control/voice-control', appPath: '/x/app.asar', env: {} }
  it('uses the AppImage file, then the executable, then the dev launcher', () => {
    expect(launchCommand({ ...base, env: { APPIMAGE: '/home/u/vc.AppImage' } })).toEqual(['/home/u/vc.AppImage', '--hidden'])
    expect(launchCommand(base)).toEqual(['/opt/voice-control/voice-control', '--hidden'])
    expect(launchCommand({ ...base, isPackaged: false, appPath: '/src/apps/desktop' })).toEqual([
      '/src/apps/desktop/bin/voice-control',
      '--hidden',
    ])
  })
})

describe('autostartEntry', () => {
  it('writes an enabled entry with the Exec line', () => {
    const entry = autostartEntry(['/home/u/My Apps/vc.AppImage', '--hidden'])
    expect(entry).toContain('Exec="/home/u/My Apps/vc.AppImage" --hidden\n')
    expect(entry).toContain('X-GNOME-Autostart-enabled=true')
  })
})
