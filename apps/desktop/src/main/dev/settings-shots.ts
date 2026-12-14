// V3: settings picker screenshots. Run: VC_SETTINGS_DIR=<tmp> VC_SHOTS_DIR=<dir> VC_SHOTS_PREFIX=before pnpm task settings-shots
// Opens the settings window with stt.provider = tts.provider = 'sherpa', opens the STT picker and the TTS picker by
// clicking the real elements, and saves `<prefix>-stt-<state>.png` and `<prefix>-tts-<state>.png` (state default "local").
// VC_SETTINGS_DIR is required: the task refuses to touch the real settings file.
// Later phases add states (get / downloading / installed) to STATE_HOOKS and pick one with VC_SHOTS_STATE.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEFAULT_SETTINGS } from '../../shared/contracts'
import type { DevContext, DevTask } from './types'

type Page = 'stt' | 'tts'

interface ShotApi {
  ctx: DevContext
  /** Runs JavaScript in the settings page. */
  js<T = unknown>(code: string): Promise<T>
  /** Polls until the page expression is truthy. */
  waitFor(expr: string, what: string): Promise<void>
  sleep(ms: number): Promise<void>
}

/**
 * State hooks run after the picker is open (rail on the sherpa provider, list loaded) and before the capture.
 * Add a named hook here per state; the default state ("local") needs none.
 */
const STATE_HOOKS: Record<string, (page: Page, api: ShotApi) => Promise<void>> = {}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

const NAV_TITLE: Record<Page, string> = { stt: 'Speech-to-text', tts: 'Text-to-speech' }

export default (async (ctx) => {
  const settingsDir = process.env['VC_SETTINGS_DIR']
  const shotsDir = process.env['VC_SHOTS_DIR']
  if (!settingsDir) throw new Error('VC_SETTINGS_DIR is required (temp settings dir)')
  if (!shotsDir) throw new Error('VC_SHOTS_DIR is required')
  const prefix = process.env['VC_SHOTS_PREFIX'] || 'before'
  const state = process.env['VC_SHOTS_STATE'] || 'local'
  const hook = STATE_HOOKS[state]
  if (state !== 'local' && !hook) throw new Error(`unknown VC_SHOTS_STATE "${state}". Known: local, ${Object.keys(STATE_HOOKS).join(', ')}`)
  mkdirSync(shotsDir, { recursive: true })

  // The services store was created with VC_SETTINGS_DIR (see services/index.ts), so this writes the temp dir.
  await ctx.services.settings.set({
    ...DEFAULT_SETTINGS,
    stt: { ...DEFAULT_SETTINGS.stt, provider: 'sherpa', model: 'parakeet-v2' },
    tts: { ...DEFAULT_SETTINGS.tts, provider: 'sherpa', model: '', voice: 'en_US-lessac-medium' },
  })

  const win = ctx.windows.settings
  try {
    if (win.isDestroyed()) throw new Error('settings window missing')
    // The window loaded before the settings were written: reload so the page boots with them.
    const loaded = new Promise<void>((resolve) => win.webContents.once('did-finish-load', () => resolve()))
    win.webContents.reload()
    await loaded
    win.show()

    const js = <T>(code: string): Promise<T> => win.webContents.executeJavaScript(code) as Promise<T>
    const waitFor = async (expr: string, what: string): Promise<void> => {
      for (let i = 0; i < 100; i++) {
        if (await js<boolean>(`Boolean(${expr})`)) return
        await sleep(100)
      }
      throw new Error(`timeout waiting for ${what}`)
    }
    const api: ShotApi = { ctx, js, waitFor, sleep }

    await waitFor(`document.querySelector('button.nav')`, 'settings sidebar')

    for (const page of ['stt', 'tts'] as const) {
      // Real clicks: sidebar page, picker trigger, the "On this machine" rail button.
      await js(`[...document.querySelectorAll('button.nav')].find((b) => b.textContent.includes(${JSON.stringify(NAV_TITLE[page])})).click()`)
      await waitFor(`document.querySelector('.main > :not([hidden]) .pk .trigger')`, `${page} picker trigger`)
      await js(`document.querySelector('.main > :not([hidden]) .pk .trigger').click()`)
      await waitFor(`document.querySelector('.main > :not([hidden]) .pk .rail button[data-r="sherpa"]')`, `${page} sherpa rail button`)
      await js(`document.querySelector('.main > :not([hidden]) .pk .rail button[data-r="sherpa"]').click()`)
      await waitFor(
        `!document.querySelector('.main > :not([hidden]) .pk .listbody')?.textContent.includes('Loading')`,
        `${page} list loaded`,
      )
      if (hook) await hook(page, api)
      await sleep(400) // let CSS transitions settle
      const img = await win.webContents.capturePage()
      const file = join(shotsDir, `${prefix}-${page}-${state}.png`)
      writeFileSync(file, img.toPNG())
      ctx.log(`shot ${file} ${img.getSize().width}x${img.getSize().height}`)
    }
  } finally {
    if (!win.isDestroyed()) win.close()
  }
}) satisfies DevTask
