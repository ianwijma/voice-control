import { describe, expect, it } from 'vitest'
import { needsX11Relaunch, relaunchCommand, type OzoneContext } from './ozone'

const base: OzoneContext = {
  isPackaged: true,
  platform: 'linux',
  sessionType: 'wayland',
  argv: ['/opt/voice-control/voice-control'],
}

describe('needsX11Relaunch', () => {
  it('relaunches a packaged app on a Wayland session', () => {
    expect(needsX11Relaunch(base)).toBe(true)
    expect(needsX11Relaunch({ ...base, argv: [...base.argv, '--toggle-stt'] })).toBe(true)
  })

  it('does nothing in dev, on X11, on other platforms or without a session type', () => {
    expect(needsX11Relaunch({ ...base, isPackaged: false })).toBe(false)
    expect(needsX11Relaunch({ ...base, sessionType: 'x11' })).toBe(false)
    expect(needsX11Relaunch({ ...base, sessionType: undefined })).toBe(false)
    expect(needsX11Relaunch({ ...base, platform: 'darwin' })).toBe(false)
  })

  it('does nothing when the flag is already there (no relaunch loop)', () => {
    expect(needsX11Relaunch({ ...base, argv: [...base.argv, '--ozone-platform=x11'] })).toBe(false)
    expect(needsX11Relaunch({ ...base, argv: [...base.argv, '--ozone-platform', 'wayland'] })).toBe(false)
  })

  it('does not relaunch an extracted AppImage (--appimage-extract-and-run), but a mounted one', () => {
    const appImage = '/home/u/vc.AppImage'
    expect(needsX11Relaunch({ ...base, env: { APPIMAGE: appImage, APPDIR: '/tmp/appimage_extracted_1' } })).toBe(false)
    expect(needsX11Relaunch({ ...base, env: { APPIMAGE: appImage, APPDIR: '/tmp/.mount_vcXYZ' } })).toBe(true)
    expect(needsX11Relaunch({ ...base, env: {} })).toBe(true)
  })

  it('does nothing for a dev task', () => {
    expect(needsX11Relaunch({ ...base, argv: [...base.argv, '--dev-task', 'bundle-check'] })).toBe(false)
    expect(needsX11Relaunch({ ...base, argv: [...base.argv, '--dev-task=bundle-check'] })).toBe(false)
  })
})

describe('relaunchCommand', () => {
  it('prepends the flag and keeps the other arguments', () => {
    expect(relaunchCommand('/opt/voice-control/voice-control', ['/opt/voice-control/voice-control', '--toggle-stt'], {})).toEqual({
      command: '/opt/voice-control/voice-control',
      args: ['--ozone-platform=x11', '--toggle-stt'],
    })
  })

  it('uses the AppImage file when running from an AppImage mount', () => {
    expect(
      relaunchCommand('/tmp/.mount_vcXYZ/voice-control', ['/tmp/.mount_vcXYZ/voice-control'], {
        APPIMAGE: '/home/u/vc.AppImage',
      }),
    ).toEqual({ command: '/home/u/vc.AppImage', args: ['--ozone-platform=x11'] })
  })
})
