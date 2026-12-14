// V6: saves a PNG of the settings window (STT page is the first page). Run: VC_SHOT_OUT=<file.png> pnpm task settings-shot
// VC_SHOT_PAGE=<sidebar title> (e.g. General) captures that page instead.
// Uses webContents.capturePage() only (no desktop screenshot). Run with a temp --user-data-dir.
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { DevTask } from './types'

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

export default (async (ctx) => {
  const out = process.env['VC_SHOT_OUT']
  if (!out) throw new Error('set VC_SHOT_OUT=<file.png>')
  const wc = ctx.windows.settings.webContents
  if (wc.isLoading() || !wc.getURL()) {
    await new Promise<void>((r) => wc.once('did-finish-load', () => r()))
  }
  await sleep(1500) // settings + keys load, page mounts
  // VC_SHOT_PAGE=<sidebar title>: open that page first (default: the first page).
  const page = process.env['VC_SHOT_PAGE']
  if (page) {
    const found = await wc.executeJavaScript(
      `(() => { const b = [...document.querySelectorAll('nav.side .nav')].find((b) => b.textContent.trim() === ${JSON.stringify(page)}); b?.click(); return !!b })()`,
    )
    if (!found) throw new Error(`no settings page "${page}"`)
    ctx.windows.settings.show() // a hidden window does not repaint, so the capture would show the old page
    await sleep(500)
  }
  const img = await wc.capturePage()
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, img.toPNG())
  ctx.log(`settings-shot: saved ${out}`)
}) satisfies DevTask
