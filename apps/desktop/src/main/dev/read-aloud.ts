// Lane E: read-aloud dev task. Run: pnpm task read-aloud
// Env: VC_TTS_PROVIDER (cartesia | elevenlabs, default cartesia), VC_TTS_SPEED (default 1),
// VC_TTS_MODEL / VC_TTS_VOICE (default: the provider's),
// CARTESIA_API_KEY / ELEVENLABS_API_KEY (else the saved key). The key is never logged.
import type { KeyProvider, TtsPlaybackEvent, TtsProviderId } from '../../shared/contracts'
import type { DevContext, DevTask } from './types'

interface Ev extends TtsPlaybackEvent {
  t: number
}

const TEXT_A = 'This is a short read aloud test. The player should pause and then resume.'
const TEXT_B = 'This second sentence will be stopped early. Nothing after that should be heard at all.'

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

export default (async (ctx: DevContext) => {
  const settings = await ctx.services.settings.get()
  // Local sherpa (settings tts.provider = 'sherpa', e.g. via VC_SETTINGS_DIR): no key, voice from settings.
  const local = settings.tts.provider === 'sherpa'
  const provider: TtsProviderId = local ? 'sherpa' : process.env.VC_TTS_PROVIDER === 'elevenlabs' ? 'elevenlabs' : 'cartesia'
  const keyProvider: KeyProvider = provider === 'elevenlabs' ? 'elevenlabs' : 'cartesia'
  const envVar = provider === 'elevenlabs' ? 'ELEVENLABS_API_KEY' : 'CARTESIA_API_KEY'
  const apiKey = local ? '' : process.env[envVar] || (await ctx.services.settings.getKey(keyProvider).catch(() => ''))
  if (!local && !apiKey) {
    ctx.log(`ERROR no ${provider} key: set ${envVar} or save one in settings`)
    return
  }
  const speedEnv = Number(process.env.VC_TTS_SPEED ?? '1')
  const speed = Number.isFinite(speedEnv) ? speedEnv : 1
  const model = local ? settings.tts.model : (process.env.VC_TTS_MODEL ?? '')
  const voice = local ? settings.tts.voice : (process.env.VC_TTS_VOICE ?? '')
  const ttsOpts = { provider, apiKey, model, voice, speed }
  ctx.log(`provider=${provider} speed=${speed} model=${model || '(default)'} voice=${voice || '(default)'}`)

  const t0 = Date.now()
  const now = () => Date.now() - t0
  const events: Ev[] = []
  let failed = false
  const check = (name: string, ok: boolean, details: string) => {
    if (!ok) failed = true
    ctx.log(`CHECK ${name} ${ok ? 'PASS' : 'FAIL'} ${details}`)
  }

  ctx.onRenderer('tts:playback', (ev) => {
    const e: Ev = { ...ev, t: now() }
    events.push(e)
    ctx.log(
      `t=${e.t}ms state=${e.state} progress=${e.progress.toFixed(3)}${e.message ? ` message=${e.message}` : ''}`,
    )
  })

  /** Resolves with the first event at index >= from matching pred, or undefined on timeout. */
  async function waitEvent(from: number, pred: (e: Ev) => boolean, timeoutMs: number): Promise<Ev | undefined> {
    const end = Date.now() + timeoutMs
    for (;;) {
      const hit = events.slice(from).find(pred)
      if (hit) return hit
      if (Date.now() > end) return undefined
      await sleep(20)
    }
  }

  const win = ctx.windows['tts-overlay']
  ctx.showOverlay('tts-overlay')
  ctx.send('tts-overlay', 'tts:state', { state: 'speaking', level: 0, progress: 0 })
  const gain = Number(process.env.VC_TTS_GAIN ?? '0.08')
  const setGain = `globalThis.__vcPlayerGain = ${Number.isFinite(gain) ? gain : 0.08}`
  for (let i = 0; ; i++) {
    try {
      await win.webContents.executeJavaScript(setGain)
      break
    } catch (e) {
      if (i >= 20) throw e
      await sleep(250)
    }
  }
  ctx.log(`gain set to ${gain}`)

  async function forward(
    text: string,
    signal: AbortSignal,
    stats: { firstMs: number; bytes: number; sampleRate: number; stopForwarding: boolean; errName: string },
  ): Promise<void> {
    const stream = ctx.services.tts.speak(text, { ...ttsOpts, signal })
    stats.sampleRate = stream.sampleRate
    const start = Date.now()
    let chunks = 0
    try {
      for await (const pcm of stream) {
        // A local engine's rate is known only after it loaded (first chunk).
        stats.sampleRate = stream.sampleRate
        if (stats.firstMs < 0) stats.firstMs = Date.now() - start
        stats.bytes += pcm.byteLength
        chunks++
        if (stats.stopForwarding) continue
        ctx.send('tts-overlay', 'tts:pcm', { pcm, sampleRate: stream.sampleRate, end: false })
      }
      if (!stats.stopForwarding) {
        ctx.send('tts-overlay', 'tts:pcm', { pcm: new Uint8Array(0), sampleRate: stream.sampleRate, end: true })
      }
    } catch (e) {
      stats.errName = e instanceof Error ? e.name : String(e)
      if (stats.errName !== 'AbortError') ctx.log(`forward error: ${e instanceof Error ? e.message : String(e)}`)
    }
    ctx.log(`forwarded chunks=${chunks} bytes=${stats.bytes} sampleRate=${stats.sampleRate}`)
  }

  // ---- Run A: pause / resume / full ----
  ctx.log('--- Run A: pause/resume/full ---')
  const aFrom = events.length
  const aStats = { firstMs: -1, bytes: 0, sampleRate: 24000, stopForwarding: false, errName: '' }
  const aStart = now()
  const aDone = forward(TEXT_A, new AbortController().signal, aStats)

  const aPlay = await waitEvent(aFrom, (e) => e.state === 'playing' && e.progress >= 0.25, 15000)
  let pausedEv: Ev | undefined
  let resumeSentAt = 0
  let pauseSentAt = 0
  if (aPlay) {
    pauseSentAt = now()
    ctx.send('tts-overlay', 'tts:control', 'pause')
    pausedEv = await waitEvent(aFrom, (e) => e.state === 'paused', 3000)
    await sleep(1500)
    resumeSentAt = now()
    ctx.send('tts-overlay', 'tts:control', 'resume')
  }
  const endedA = await waitEvent(aFrom, (e) => e.state === 'ended', 20000)
  await aDone
  const aSeconds = aStats.bytes / 2 / aStats.sampleRate
  ctx.log(
    `A first-chunk latency=${aStats.firstMs}ms bytes=${aStats.bytes} seconds=${aSeconds.toFixed(2)} sinceStart=${aStart}ms`,
  )

  check('A.pausedEvent', !!pausedEv, pausedEv ? `progress=${pausedEv.progress.toFixed(3)}` : 'no paused event')
  const between = pausedEv ? events.filter((e) => e.state === 'playing' && e.t > pausedEv!.t && e.t < resumeSentAt) : []
  const afterResume = events.find((e) => e.t >= resumeSentAt && e.state === 'playing')
  const drift = pausedEv && afterResume ? afterResume.progress - pausedEv.progress : NaN
  check(
    'A.frozen',
    !!pausedEv && between.length === 0 && !!afterResume && Math.abs(drift) <= 0.02,
    `playingWhilePaused=${between.length} pausedProgress=${pausedEv?.progress.toFixed(3)} firstAfterResume=${afterResume?.progress.toFixed(3)} drift=${drift.toFixed(3)}`,
  )
  const later = pausedEv ? events.filter((e) => e.t > resumeSentAt && e.state === 'playing' && e.progress > pausedEv!.progress) : []
  check('A.continues', later.length > 0, `increasingEvents=${later.length}`)
  check('A.ended', !!endedA && endedA.progress === 1, endedA ? `progress=${endedA.progress}` : 'no ended event')
  const remaining = pausedEv ? (1 - pausedEv.progress) * aSeconds : 0
  const gap = endedA ? (endedA.t - pauseSentAt) / 1000 : NaN
  check(
    'A.pauseGap',
    Number.isFinite(gap) && gap >= remaining + 1.4 - 0.3,
    `pauseToEnd=${gap.toFixed(2)}s remainingAudio=${remaining.toFixed(2)}s (informative)`,
  )

  // ---- Run B: stop ----
  ctx.log('--- Run B: stop ---')
  const bFrom = events.length
  const bStats = { firstMs: -1, bytes: 0, sampleRate: 24000, stopForwarding: false, errName: '' }
  const bAbort = new AbortController()
  const bDone = forward(TEXT_B, bAbort.signal, bStats)
  const bPlay = await waitEvent(bFrom, (e) => e.state === 'playing' && e.progress >= 0.2, 15000)
  const bStopSent = now()
  bStats.stopForwarding = true
  bAbort.abort()
  ctx.send('tts-overlay', 'tts:control', 'stop')
  const stoppedEv = await waitEvent(bFrom, (e) => e.state === 'stopped', 5000)
  await Promise.race([bDone, sleep(5000)])
  await sleep(1000)
  const bSeconds = bStats.bytes / 2 / bStats.sampleRate
  const endedB = events.slice(bFrom).some((e) => e.state === 'ended')
  check(
    'B.stopped',
    !!bPlay && !!stoppedEv && stoppedEv.progress < 1 && !endedB,
    `stoppedProgress=${stoppedEv?.progress.toFixed(3)} latencyToStopped=${stoppedEv ? stoppedEv.t - bStopSent : -1}ms receivedAudio=${bSeconds.toFixed(2)}s`,
  )
  const afterStop = stoppedEv ? events.filter((e) => e.t > stoppedEv.t) : events
  check('B.silentAfter', !!stoppedEv && afterStop.length === 0, `eventsAfterStopped=${afterStop.length}`)
  let abortOk = bStats.errName === 'AbortError'
  let abortNote = `iteratorEnded=${bStats.errName || 'normally'}`
  if (!abortOk && bStats.errName === '') {
    // Synthesis outran playback, so the stream had already finished when B aborted.
    // Probe the abort path directly: abort right after the first chunk (no audio is played).
    const probe = new AbortController()
    let probeErr = 'normally'
    try {
      for await (const _ of ctx.services.tts.speak(TEXT_B, { ...ttsOpts, signal: probe.signal })) {
        probe.abort()
      }
    } catch (e) {
      probeErr = e instanceof Error ? e.name : String(e)
    }
    abortOk = probeErr === 'AbortError'
    abortNote += ` (B finished before abort) probeAfterFirstChunk=${probeErr}`
  }
  check('B.abort', abortOk, abortNote)

  // ---- Run C: pause before the first audio arrives ----
  ctx.log('--- Run C: pause before first audio ---')
  const cFrom = events.length
  const cStats = { firstMs: -1, bytes: 0, sampleRate: 24000, stopForwarding: false, errName: '' }
  ctx.send('tts-overlay', 'tts:control', 'pause')
  await sleep(100)
  const cDone = forward(TEXT_A, new AbortController().signal, cStats)
  const cPaused = await waitEvent(cFrom, (e) => e.state === 'paused', 15000)
  await sleep(1000)
  const cPlayingWhilePaused = events.slice(cFrom).filter((e) => e.state === 'playing' && cPaused && e.t > cPaused.t).length
  ctx.send('tts-overlay', 'tts:control', 'resume')
  const endedC = await waitEvent(cFrom, (e) => e.state === 'ended', 20000)
  await cDone
  check(
    'C.pauseBeforeAudio',
    !!cPaused && cPlayingWhilePaused === 0 && !!endedC && endedC.progress === 1,
    `paused=${!!cPaused} playingWhilePaused=${cPlayingWhilePaused} ended=${endedC ? endedC.progress : 'none'}`,
  )

  ctx.send('tts-overlay', 'tts:state', { state: 'hidden', level: 0, progress: 0 })
  ctx.log(failed ? 'RESULT FAIL' : 'RESULT PASS')
}) satisfies DevTask
