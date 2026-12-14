// Lane D: dictation dev task (mic -> Deepgram -> Claude clean-up).
// Live:      pnpm task dictation [--seconds N] [--cold]
// Unattended (Chromium fake capture; audio goes through the same mic path as live:
// getUserMedia -> worklet -> stt:pcm -> main). Use the absolute worktree path:
//   pnpm task dictation --use-fake-device-for-media-stream --use-file-for-fake-audio-capture=<ABS worktree>/fixtures/hello.wav%noloop --seconds 9
import type { CleanupOptions } from '../../shared/contracts'
import type { DevTask } from './types'

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

function parseSeconds(args: string[]): number {
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string
    const v = a.startsWith('--seconds=') ? a.slice('--seconds='.length) : a === '--seconds' ? args[i + 1] : undefined
    const n = Number(v)
    if (v !== undefined && Number.isFinite(n) && n > 0) return n
  }
  return 6
}

interface MicStats {
  chunks: number
  levelMin: number
  levelMax: number
}

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export default (async (ctx) => {
  const seconds = parseSeconds(ctx.args)
  const settings = await ctx.services.settings.get()
  // Local sherpa (settings stt.provider = 'sherpa', e.g. via VC_SETTINGS_DIR): no key needed.
  const sherpa = settings.stt.provider === 'sherpa'
  const apiKey = sherpa ? '' : process.env['DEEPGRAM_API_KEY'] || (await ctx.services.settings.getKey('deepgram'))
  if (!sherpa && !apiKey) {
    ctx.log('no Deepgram key (DEEPGRAM_API_KEY or settings); abort')
    return
  }

  const cleanup = ctx.services.engines.claude
  const opts: CleanupOptions = {
    model: settings.ai.model,
    reasoning: settings.ai.reasoning,
    configDir: settings.ai.configDir.claude,
    fillers: settings.cleanup.fillers,
    backtrack: settings.cleanup.backtrack,
    prompt: settings.cleanup.prompt,
  }
  // --cold: skip the early warm-up, to measure a cold first clean-up.
  if (ctx.args.includes('--cold')) ctx.log('clean-up not warmed (--cold)')
  else if ('warm' in cleanup && typeof cleanup.warm === 'function') {
    cleanup.warm(opts)
    ctx.log('clean-up spare warming')
  }

  const session = ctx.services.stt.start({
    apiKey,
    model: settings.stt.model,
    ...(sherpa ? { provider: 'sherpa' as const } : {}),
  })
  let mainChunks = 0
  let mainBytes = 0
  ctx.onRenderer('stt:pcm', (pcm) => {
    mainChunks++
    mainBytes += pcm.byteLength
    session.push(pcm)
  })
  let stoppedResolve: () => void = () => {}
  const stopped = new Promise<void>((r) => (stoppedResolve = r))
  ctx.onRenderer('stt:mic', (ev) => {
    ctx.log(`stt:mic ${ev.state}${ev.message ? ` (${ev.message})` : ''}`)
    if (ev.state === 'stopped' || ev.state === 'error') stoppedResolve()
  })
  session.onError((e) => ctx.log(`STT error: ${e.message}`))

  let turnCount = 0
  let cleanCalls = 0
  const cleanMs: number[] = []
  const pending: Promise<void>[] = []
  session.onTurn((text) => {
    const n = ++turnCount
    ctx.log(`turn ${n} RAW: ${text}`)
    pending.push(
      (async () => {
        const k = ++cleanCalls
        const t0 = performance.now()
        try {
          const out = await cleanup.clean(text, opts)
          const ms = Math.round(performance.now() - t0)
          cleanMs.push(ms)
          ctx.log(`turn ${n} CLEAN (${ms} ms, call #${k}): ${out}`)
        } catch (e) {
          ctx.log(`turn ${n} CLEAN failed: ${errMsg(e)}`)
        }
      })(),
    )
  })

  ctx.showOverlay('stt-overlay')
  ctx.send('stt-overlay', 'stt:state', { state: 'listening', level: 0 })

  let lastStats: MicStats | null = null
  const poll = setInterval(() => {
    void (async () => {
      try {
        const s = (await ctx.windows['stt-overlay'].webContents.executeJavaScript(
          'globalThis.__vcMicStats ?? null',
        )) as MicStats | null
        if (s) {
          lastStats = s
          ctx.log(`mic: chunks=${s.chunks} levelMin=${s.levelMin.toFixed(2)} levelMax=${s.levelMax.toFixed(2)}`)
        } else {
          ctx.log('mic: no stats yet')
        }
      } catch (e) {
        ctx.log(`mic poll failed: ${errMsg(e)}`)
      }
    })()
  }, 500)

  await sleep(seconds * 1000)
  clearInterval(poll)
  try {
    const s = (await ctx.windows['stt-overlay'].webContents.executeJavaScript(
      'globalThis.__vcMicStats ?? null',
    )) as MicStats | null
    if (s) lastStats = s
  } catch {
    // keep the last poll
  }

  ctx.send('stt-overlay', 'stt:state', { state: 'processing', level: 0 })
  await Promise.race([stopped, sleep(3000)])
  try {
    const transcript = await session.finish()
    ctx.log(`TRANSCRIPT: ${transcript}`)
  } catch (e) {
    ctx.log(`finish failed: ${errMsg(e)}`)
  }
  await Promise.all(pending)

  // Latency + leak follow-up: sequential calls, the first with a unique marker.
  const followUps = [
    'uh zebrafish is the the word I want to remember',
    'so um the meeting is on thursday at at noon',
    'can you like send me the the report tomorrow',
  ]
  const followOut: string[] = []
  for (const text of followUps) {
    const k = ++cleanCalls
    const t0 = performance.now()
    try {
      const out = await cleanup.clean(text, opts)
      const ms = Math.round(performance.now() - t0)
      cleanMs.push(ms)
      followOut.push(out)
      ctx.log(`follow-up CLEAN (${ms} ms, call #${k}): ${out}`)
    } catch (e) {
      followOut.push('')
      ctx.log(`follow-up CLEAN failed: ${errMsg(e)}`)
    }
  }
  const leaked = followOut.slice(1).some((o) => /zebrafish/i.test(o))
  ctx.log(`leak check: ${leaked ? 'FAIL' : 'PASS'}`)

  const min = (lastStats as MicStats | null)?.levelMin ?? 0
  const max = (lastStats as MicStats | null)?.levelMax ?? 0
  ctx.log(`SUMMARY turns=${turnCount}`)
  ctx.log(`SUMMARY clean-up ms: ${cleanMs.join(', ')}`)
  ctx.log(`SUMMARY mic chunks in main=${mainChunks} bytes=${mainBytes}`)
  ctx.log(`SUMMARY level min=${min.toFixed(2)} max=${max.toFixed(2)} level moves: ${max - min > 0.05 ? 'yes' : 'no'}`)

  ctx.send('stt-overlay', 'stt:state', { state: 'hidden', level: 0 })
  if ('dispose' in cleanup && typeof cleanup.dispose === 'function') cleanup.dispose()
}) satisfies DevTask
