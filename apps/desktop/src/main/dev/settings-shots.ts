// V3: settings picker screenshots. Run: VC_SETTINGS_DIR=<tmp> VC_SHOTS_DIR=<dir> VC_SHOTS_PREFIX=before pnpm task settings-shots
// Opens the settings window with stt.provider = tts.provider = 'sherpa', opens the STT picker and the TTS picker by
// clicking the real elements, and saves `<prefix>-stt-<state>.png` and `<prefix>-tts-<state>.png` (state default "local").
// VC_SETTINGS_DIR is required: the task refuses to touch the real settings file.
// Later phases add states (get / downloading / installed) to STATE_HOOKS and pick one with VC_SHOTS_STATE.
import { BrowserWindow, nativeImage } from 'electron'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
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
const STATE_HOOKS: Record<string, (page: Page, api: ShotApi) => Promise<void>> = {
  // Nothing installed (use an empty VC_MODELS_DIR): every local row shows dim + Get.
  async get(_page, { waitFor }) {
    await waitFor(`document.querySelector('.main > :not([hidden]) .pk .listbody [data-act="get"]')`, 'a Get button')
  },
  // Models in VC_MODELS_DIR (the shared test models): installed rows are normal rows.
  async installed(_page, { waitFor }) {
    await waitFor(`document.querySelector('.main > :not([hidden]) .pk .listbody .item')`, 'rows')
  },
  // SYNTHETIC: a models:progress event pushed to the window (no real download), 42 % on one row.
  async downloading(page, { ctx, waitFor }) {
    const items = await ctx.services.catalog.list({ kind: page === 'stt' ? 'stt-model' : 'tts-voice', provider: 'sherpa' })
    const pick = items[page === 'stt' ? 0 : 1]
    if (!pick?.archive) throw new Error('no local row to mark as downloading')
    ctx.send('settings', 'models:progress', { kind: page, id: pick.id, archive: pick.archive, phase: 'download', pct: 42, state: 'downloading' })
    await waitFor(`document.querySelector('.main > :not([hidden]) .pk .listbody .dl')`, 'a download bar')
  },
}

/**
 * VC_SHOTS_COMPARE="<left.png>|<right.png>|<out.png>": no settings window; renders the two images side by side
 * (same height, small labels) in a hidden-less window and saves the capture. Labels: VC_SHOTS_LABELS="L|R".
 */
async function compare(spec: string): Promise<void> {
  const [left, right, out] = spec.split('|')
  if (!left || !right || !out) throw new Error('VC_SHOTS_COMPARE needs "left|right|out"')
  const [ll, rl] = (process.env['VC_SHOTS_LABELS'] || 'Design wireframe|Built').split('|')
  const H = 520
  const load = (file: string): { uri: string; w: number } => {
    const buf = readFileSync(file)
    const size = nativeImage.createFromBuffer(buf).getSize()
    return { uri: `data:image/png;base64,${buf.toString('base64')}`, w: Math.round((size.width / size.height) * H) }
  }
  const a = load(left)
  const b = load(right)
  const GAP = 24
  const PAD = 16
  const width = PAD * 2 + a.w + GAP + b.w
  const height = PAD * 2 + 26 + H
  const html = `<!doctype html><meta charset="utf-8"><body style="margin:0;overflow:hidden;background:#1b1b1f;font:600 15px sans-serif;color:#ddd">
    <div style="display:flex;gap:${GAP}px;padding:${PAD}px">
      <figure style="margin:0"><div style="height:26px">${ll}</div><img src="${a.uri}" style="height:${H}px;display:block"></figure>
      <figure style="margin:0"><div style="height:26px">${rl}</div><img src="${b.uri}" style="height:${H}px;display:block"></figure>
    </div></body>`
  const win = new BrowserWindow({ width, height, useContentSize: true, show: true, frame: false })
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    await sleep(500)
    mkdirSync(dirname(out), { recursive: true })
    writeFileSync(out, (await win.webContents.capturePage()).toPNG())
  } finally {
    win.close()
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

const NAV_TITLE: Record<Page, string> = { stt: 'Speech-to-text', tts: 'Text-to-speech' }

export default (async (ctx) => {
  const cmp = process.env['VC_SHOTS_COMPARE']
  if (cmp) {
    await compare(cmp)
    return
  }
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
