// Dev task: the REAL orchestrator with a fake platform, to check whole dictation flows without touching
// any window, key, clipboard paste or GNOME shortcut. Inserts are logged, never sent.
//   VC_SETTINGS_DIR=<tmp> pnpm task flow --user-data-dir=<tmp2> \
//     --use-fake-device-for-media-stream --use-file-for-fake-audio-capture=<ABS worktree>/fixtures/hello.wav%noloop \
//     --seconds 6 [--stub-cleanup empty|fail|echo] [--hold-fail "<msg>"] [--shot <png>]
// Log lines start with "FLOW ". The text-mode clipboard is saved first and restored at the end.
import { clipboard, net } from 'electron'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { AiCli, CleanupEngine, Platform, SttOverlayState } from '../../shared/contracts'
import { createOrchestrator } from '../orchestrator'
import type { HoldShortcut } from '../platform/hold'
import type { Services } from '../services'
import type { DevTask } from './types'

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

function argValue(args: string[], name: string): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string
    if (a.startsWith(`${name}=`)) return a.slice(name.length + 1)
    if (a === name) return args[i + 1]
  }
  return undefined
}

export default (async (ctx) => {
  const log = (m: string): void => ctx.log(`FLOW ${m}`)
  const seconds = Number(argValue(ctx.args, '--seconds') ?? '6')
  const stub = argValue(ctx.args, '--stub-cleanup')
  const holdFail = argValue(ctx.args, '--hold-fail')
  const shot = argValue(ctx.args, '--shot')
  const real = ctx.services
  const settings0 = await real.settings.get()

  // --probe "<text>": run the real clean-up engine once on the text and log the result (no dictation).
  const probe = argValue(ctx.args, '--probe')
  if (probe !== undefined) {
    const eng = real.engines[settings0.ai.cli]
    try {
      const out = await eng.clean(probe, {
        model: settings0.ai.model,
        reasoning: settings0.ai.reasoning,
        configDir: settings0.ai.configDir[settings0.ai.cli],
        fillers: settings0.cleanup.fillers,
        backtrack: settings0.cleanup.backtrack,
        prompt: settings0.cleanup.prompt,
      })
      log(`probe result=${JSON.stringify(out)} empty=${out.trim() === ''}`)
    } catch (e) {
      log(`probe failed: ${errMsg(e)}`)
    }
    return
  }

  const inserts: { t: number; kind: string }[] = []
  const fakePlatform: Platform = {
    init: async () => {},
    dispose: async () => {},
    registerShortcut: async (id, accel) => log(`fake registerShortcut ${id} ${accel}`),
    unregisterShortcut: async (id) => log(`fake unregisterShortcut ${id}`),
    pauseShortcuts: async () => {},
    readSelection: async () => '',
    pasteText: async (text) => {
      inserts.push({ t: performance.now(), kind: 'paste' })
      log(`insert paste ${JSON.stringify(text)}`)
    },
    pasteKey: async () => {
      inserts.push({ t: performance.now(), kind: 'key' })
      log(`insert key ${JSON.stringify(await clipboard.readText())}`)
    },
    typeText: async () => {},
  }

  const cli: AiCli =settings0.ai.cli
  const realEngine = real.engines[cli]
  const engines = { ...real.engines }
  if (stub) {
    const { warm: _warm, ...rest } = realEngine as CleanupEngine & { warm?: unknown }
    void _warm
    const stubbed: CleanupEngine = {
      ...rest,
      clean: async (text) => {
        log(`stub clean(${stub}) in=${JSON.stringify(text)}`)
        if (stub === 'empty') return ''
        if (stub === 'fail') throw new Error('stub failure')
        return text
      },
    }
    engines[cli] = stubbed as never
  }
  const settings: Services['settings'] = {
    ...real.settings,
    getKey: async (p) => (p === 'deepgram' ? process.env['DEEPGRAM_API_KEY'] : undefined) || (await real.settings.getKey(p)),
  }
  const services: Services = { ...real, platform: fakePlatform, engines, settings }

  let hold: HoldShortcut | undefined
  if (holdFail !== undefined) {
    hold = {
      register: async () => {
        throw new Error(holdFail)
      },
      unregister: async () => {},
      pause: async () => {},
      dispose: async () => {},
    }
  }

  let pill: SttOverlayState['state'] | null = null
  const send: typeof ctx.send = (win, channel, payload) => {
    if (win === 'stt-overlay' && channel === 'stt:state') {
      const p = payload as SttOverlayState
      pill = p.state
      log(`pill ${p.state} ${p.message ?? ''}`.trimEnd())
    }
    ctx.send(win, channel, payload)
  }

  const online = (): boolean => net.isOnline()
  log(`online=${online()}`)
  const settingsWc = ctx.windows.settings.webContents
  if (settingsWc.isLoading() || !settingsWc.getURL()) {
    await new Promise<void>((r) => settingsWc.once('did-finish-load', () => r()))
  }

  const orch = createOrchestrator({
    services,
    ...(hold ? { hold } : {}),
    windows: ctx.windows,
    send,
    showOverlay: (id) => ctx.showOverlay(id),
    log: (m) => ctx.log(`orch ${m}`),
    isOnline: online,
    onHoldStatus: (s) => {
      log(`hold ${JSON.stringify(s)}`)
      if (!settingsWc.isDestroyed()) settingsWc.send('hold:status', s)
    },
  })
  ctx.onRenderer('stt:pcm', (pcm) => orch.onSttPcm(pcm))
  ctx.onRenderer('stt:mic', (ev) => orch.onSttMic(ev))

  const readNote = async (label: string): Promise<void> => {
    try {
      const r = (await settingsWc.executeJavaScript(
        `(() => { const n = document.getElementById('stt-hold-note'); return n ? { visible: !n.hidden && getComputedStyle(n).display !== 'none', text: n.textContent } : null })()`,
      )) as { visible: boolean; text: string | null } | null
      if (r) log(`note(${label}) visible=${r.visible} text=${JSON.stringify(r.text)}`)
      else log(`note(${label}) missing`)
    } catch (e) {
      log(`note(${label}) read failed: ${errMsg(e)}`)
    }
  }

  const savedClip = await clipboard.readText()
  const clipSha = (t: string): string => createHash('sha256').update(t).digest('hex').slice(0, 12)
  log(`clipboard before chars=${savedClip.length} sha=${clipSha(savedClip)}`)
  try {
    await orch.start()
    await sleep(1000)
    if (holdFail !== undefined) {
      await readNote('before')
      if (shot) {
        await sleep(1500) // let the page finish its fade-in before the capture
        const img = await settingsWc.capturePage()
        mkdirSync(dirname(shot), { recursive: true })
        writeFileSync(shot, img.toPNG())
        log(`shot saved ${shot}`)
      }
    }
    orch.command('toggle-stt')
    await sleep(seconds * 1000)
    const t0 = performance.now()
    inserts.length = 0
    pill = 'processing'
    log('stop')
    orch.command('toggle-stt')
    const deadline = Date.now() + 30_000
    // Wait for the pill to leave 'processing' (done / error / hidden).
    await sleep(100)
    while (Date.now() < deadline && (pill === 'processing' || pill === 'listening' || pill === null)) await sleep(50)
    await sleep(300)
    const first = inserts[0]
    log(`stop-to-insert ms=${first ? Math.round(first.t - t0) : 'none'} inserts=${inserts.length} pill=${pill}`)
    if (holdFail !== undefined) await readNote('after')
    await orch.dispose()
  } finally {
    await clipboard.writeText(savedClip)
    const now = await clipboard.readText()
    log(`clipboard after chars=${now.length} sha=${clipSha(now)} same=${now === savedClip}`)
  }
  log('done')
}) satisfies DevTask
