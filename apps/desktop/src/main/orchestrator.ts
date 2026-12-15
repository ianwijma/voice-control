// P3: orchestration. Wires shortcuts/commands, STT, clean-up, paste, TTS and overlays together.
// Single owner of dictation + read-aloud state. index.ts only forwards events here.
import type { BrowserWindow } from 'electron'
import {
  type CleanupEngine,
  type CleanupOptions,
  type CommandId,
  type HoldStatus,
  type KeyProvider,
  type MainToRenderer,
  type Pcm,
  type Settings,
  type ShortcutId,
  type SttMicEvent,
  type SttOverlayState,
  type SttSession,
  type TtsControl,
  type TtsOverlayState,
  type TtsPlaybackEvent,
  type TtsProviderId,
  type WindowId,
} from '../shared/contracts'
import { emitCommand } from './commands'
import type { HoldShortcut } from './platform/hold'
import { startTurnTyper, type TurnTyper } from './platform/turn-typer'
import type { Services } from './services'
import { NOT_DOWNLOADED, sherpaSttInstalled, sherpaTtsInstalled } from './services/sherpa-installed'

export interface OrchestratorDeps {
  services: Services
  /** Hold-to-talk key-down/key-up backend. Absent: hold mode falls back to toggle. */
  hold?: HoldShortcut
  windows: Record<WindowId, BrowserWindow>
  send<C extends keyof MainToRenderer>(win: WindowId, channel: C, payload: MainToRenderer[C]): void
  showOverlay(id: 'stt-overlay' | 'tts-overlay'): void
  log(msg: string): void
  /** Network reachability (default: always online). Offline skips clean-up. */
  isOnline?: () => boolean
  /** Called on every hold-to-talk status change (settings note). */
  onHoldStatus?: (s: HoldStatus) => void
}

export interface Orchestrator {
  /** Whether hold-to-talk is bound, and why not when hold mode fell back to toggle. */
  holdStatus(): HoldStatus
  /** Registers the toggle shortcuts from settings. Call after platform.init. */
  start(): Promise<void>
  /** Command bus handlers (wire with onCommand). */
  command(id: CommandId): void
  onSttPcm(pcm: Pcm): void
  onSttMic(ev: SttMicEvent): void
  onTtsControl(c: TtsControl): void
  onTtsPlayback(ev: TtsPlaybackEvent): void
  /** After every successful settings:set. */
  applySettings(saved: Settings): void
  /** On quit: stop everything and release every global binding. Later registrations are no-ops. */
  dispose(): Promise<void>
}

const ERROR_HIDE_MS = 2500
const TTS_ERROR_HIDE_MS = 2000
const DONE_HIDE_MS = 800
const MIC_STOP_WAIT_MS = 3000
const CLEANUP_TIMEOUT_MS = 20_000
const HOLD_BIND_WAIT_MS = 3000
/** Esc on a dictation longer than this asks for a second Esc before discarding it. */
const ESC_CONFIRM_AFTER_MS = 15_000
/** How long the "Press Esc again" prompt waits for the second Esc. */
const ESC_CONFIRM_WINDOW_MS = 3000

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))
const isAbort = (e: unknown): boolean => e instanceof Error && e.name === 'AbortError'
const logText = process.env['VC_LOG_TEXT'] === '1'

/** TTS providers that need a stored API key, and the name shown when it is missing. */
const TTS_KEY_PROVIDERS: Partial<Record<TtsProviderId, { id: KeyProvider; name: string }>> = {
  cartesia: { id: 'cartesia', name: 'Cartesia' },
  elevenlabs: { id: 'elevenlabs', name: 'ElevenLabs' },
}

type SttPhase = 'idle' | 'starting' | 'listening' | 'processing'
type TtsPhase = 'idle' | 'starting' | 'speaking' | 'paused'

export function createOrchestrator(deps: OrchestratorDeps): Orchestrator {
  const { services, windows, send, showOverlay, log, hold } = deps
  const isOnline = deps.isOnline ?? ((): boolean => true)
  const { platform, settings: store } = services

  const hide = (id: 'stt-overlay' | 'tts-overlay'): void => {
    if (id === 'stt-overlay') send(id, 'stt:state', { state: 'hidden', level: 0 })
    else send(id, 'tts:state', { state: 'hidden', level: 0, progress: 0 })
    const win = windows[id]
    if (!win.isDestroyed()) win.hide()
  }

  /* ------------------------------------------------------------------ Esc */

  // Esc register/unregister run one at a time, so a stop right after the start
  // cannot leave a bare Escape binding behind (unregister finishing before register).
  let escChain: Promise<void> = Promise.resolve()
  // After dispose every registration is a no-op, including ones already queued.
  let disposed = false
  const registerEsc = (): void => {
    if (disposed) return
    escChain = escChain.then(() => {
      if (disposed) return
      return platform
        .registerShortcut('esc', 'Escape', () => emitCommand('stop'))
        .then(() => log('shortcut registered esc Escape'))
        .catch((e: unknown) => log(`register esc failed: ${errMsg(e)}`))
    })
  }
  const unregisterEsc = (): void => {
    escChain = escChain.then(() =>
      platform.unregisterShortcut('esc').catch((e: unknown) => log(`unregister esc failed: ${errMsg(e)}`)),
    )
  }
  // Bare Escape is bound while a read or a dictation needs it (one shared 'esc' slot).
  const escWants = { tts: false, stt: false }
  let escBound = false
  const wantEsc = (who: 'tts' | 'stt', on: boolean): void => {
    escWants[who] = on
    const want = escWants.tts || escWants.stt
    if (want === escBound) return
    escBound = want
    if (want) registerEsc()
    else unregisterEsc()
  }

  /* ------------------------------------------------------------------ STT */

  let sttPhase: SttPhase = 'idle'
  let session: SttSession | null = null
  let sttHideTimer: NodeJS.Timeout | null = null
  let micStopped: (() => void) | null = null
  // Type-as-you-go: the per-dictation turn inserter, its run id and the first clean-up failure reason.
  let typer: TurnTyper | null = null
  // The typer sttFinish is waiting on (already detached from `typer`); quit must still cancel it.
  let finishingTyper: TurnTyper | null = null
  let sttRun = 0
  let typerCleanupFailure: string | null = null
  // Hold mode: the key came up while the session was still starting. Finish as soon as it listens.
  let stopWhenListening = false
  // Esc came while the session was still starting: drop it as soon as it is set up.
  let cancelWhenListening = false
  // Esc confirm (long dictations): when listening began, and the pending "Press Esc again" prompt.
  let listenSince = 0
  let escConfirmTimer: NodeJS.Timeout | null = null

  const clearEscConfirm = (): void => {
    if (escConfirmTimer) clearTimeout(escConfirmTimer)
    escConfirmTimer = null
  }

  const setSttPhase = (p: SttPhase): void => {
    sttPhase = p
    log(`stt state ${p}`)
  }

  const sttSend = (s: Omit<SttOverlayState, 'level'>): void => {
    send('stt-overlay', 'stt:state', { ...s, level: 0 })
  }

  const scheduleSttHide = (ms: number): void => {
    if (sttHideTimer) clearTimeout(sttHideTimer)
    sttHideTimer = setTimeout(() => {
      sttHideTimer = null
      // A new dictation may have started meanwhile (it cleared this timer), so only hide when idle.
      if (sttPhase === 'idle') hide('stt-overlay')
    }, ms)
  }

  const sttFail = (message: string): void => {
    log(`stt error: ${message}`)
    session?.cancel()
    session = null
    void typer?.cancel()
    typer = null
    micStopped = null
    stopWhenListening = false
    cancelWhenListening = false
    clearEscConfirm()
    wantEsc('stt', false)
    setSttPhase('idle')
    showOverlay('stt-overlay')
    sttSend({ state: 'error', message })
    scheduleSttHide(ERROR_HIDE_MS)
  }

  async function sttStart(): Promise<void> {
    stopWhenListening = false
    cancelWhenListening = false
    clearEscConfirm()
    setSttPhase('starting')
    // Bound early so an Esc during start-up already cancels (Wayland binds asynchronously).
    wantEsc('stt', true)
    if (sttHideTimer) {
      clearTimeout(sttHideTimer)
      sttHideTimer = null
    }
    let s: Settings
    let apiKey: string
    try {
      s = await store.get()
      apiKey = s.stt.provider === 'sherpa' ? '' : await store.getKey('deepgram')
    } catch (e) {
      sttFail(`Settings unavailable: ${errMsg(e)}`)
      return
    }
    if (s.stt.provider === 'sherpa' && !sherpaSttInstalled(s.stt.model)) {
      sttFail(NOT_DOWNLOADED)
      return
    }
    if (s.stt.provider !== 'sherpa' && apiKey === '') {
      sttFail('No Deepgram API key')
      return
    }
    let sess: SttSession
    try {
      sess = services.stt.start({ apiKey, model: s.stt.model, provider: s.stt.provider })
    } catch (e) {
      sttFail(errMsg(e))
      return
    }
    session = sess
    sess.onError((err) => {
      if (session === sess) sttFail(err.message)
    })
    if (s.cleanup.enabled && isOnline()) {
      const engine = services.engines[s.ai.cli] as CleanupEngine & {
        warm?: (o: Omit<CleanupOptions, 'signal'>) => void
      }
      if (typeof engine.warm === 'function') engine.warm(cleanupOpts(s))
    }
    const myRun = ++sttRun
    if (s.stt.insertMode === 'type') {
      typerCleanupFailure = null
      // D38 in type mode: the raw turns are inserted and the failure is remembered; the pill shows
      // the error once, at the end of the dictation, after the last insert. No pill change before
      // that: any non-listening state stops the mic in the overlay (renderer/boot/stt-overlay.ts).
      const flash = (reason: string): void => {
        if (sttRun !== myRun || (sttPhase !== 'listening' && sttPhase !== 'processing')) return
        typerCleanupFailure ??= reason
        log('cleanup failed, inserted raw')
      }
      const myTyper = startTurnTyper({
        pasteKey: () => platform.pasteKey(),
        clean: s.cleanup.enabled ? (t) => runCleanup(t, s) : async (t) => ({ text: t, failed: null }),
        onCleanupFailed: flash,
        log,
      })
      typer = myTyper
      sess.onTurn((t) => {
        if (session === sess) myTyper.push(t)
      })
    }
    if (cancelWhenListening) {
      sttCancel()
      return
    }
    showOverlay('stt-overlay')
    setSttPhase('listening')
    listenSince = Date.now()
    sttSend({ state: 'listening' })
    if (stopWhenListening) {
      stopWhenListening = false
      void sttFinish()
    }
  }

  function cleanupOpts(s: Settings): Omit<CleanupOptions, 'signal'> {
    return {
      model: s.ai.model,
      reasoning: s.ai.reasoning,
      configDir: s.ai.configDir[s.ai.cli],
      fillers: s.cleanup.fillers,
      backtrack: s.cleanup.backtrack,
      prompt: s.cleanup.prompt,
    }
  }

  async function sttFinish(): Promise<void> {
    const sess = session
    if (!sess) return
    clearEscConfirm()
    wantEsc('stt', false)
    setSttPhase('processing')
    sttSend({ state: 'processing' })
    // The renderer stops the mic and sends 'stopped' after the last pcm chunk.
    let myStopped: (() => void) | null = null
    const stopped = new Promise<void>((resolve) => {
      myStopped = resolve
      micStopped = resolve
    })
    await Promise.race([stopped, sleep(MIC_STOP_WAIT_MS)])
    // Only clear our own signal: a newer dictation may have installed its own meanwhile.
    if (micStopped === myStopped) micStopped = null
    if (session !== sess) return // failed or cancelled meanwhile

    let transcript: string
    try {
      transcript = (await sess.finish()).trim()
    } catch (e) {
      if (session === sess) sttFail(errMsg(e))
      return
    }
    if (session !== sess) return
    session = null
    log(`stt transcript chars=${transcript.length}${logText ? ` text=${JSON.stringify(transcript)}` : ''}`)

    // Type mode: turns were inserted while speaking; wait for the queue, no clean-up or paste here.
    const myTyper = typer
    if (myTyper) {
      typer = null
      finishingTyper = myTyper
      let r: Awaited<ReturnType<TurnTyper['finish']>>
      try {
        r = await myTyper.finish()
      } finally {
        if (finishingTyper === myTyper) finishingTyper = null
        setSttPhase('idle')
      }
      if (r.error) {
        log(`paste failed: ${r.error.message}`)
        sttSend({ state: 'error', message: `Paste failed: ${r.error.message}` })
        scheduleSttHide(ERROR_HIDE_MS)
      } else if (transcript === '') {
        hide('stt-overlay')
      } else if (typerCleanupFailure !== null) {
        sttSend({ state: 'error', message: `Not cleaned up: ${typerCleanupFailure}` })
        scheduleSttHide(ERROR_HIDE_MS)
      } else {
        log(`type done turns=${r.inserted}`)
        sttSend({ state: 'done' })
        scheduleSttHide(DONE_HIDE_MS)
      }
      return
    }

    if (transcript === '') {
      setSttPhase('idle')
      hide('stt-overlay')
      return
    }

    let text = transcript
    let cleanupFailed: string | null = null
    let s: Settings | null = null
    try {
      s = await store.get()
    } catch (e) {
      log(`settings unavailable for clean-up, pasting raw: ${errMsg(e)}`)
    }
    if (s?.cleanup.enabled) {
      const r = await runCleanup(transcript, s)
      text = r.text
      cleanupFailed = r.failed
    }

    if (cleanupFailed === null && text === '') {
      // D40: the engine found nothing left to insert (only filler words): not a failure, not an insert.
      log('cleanup empty, nothing inserted')
      setSttPhase('idle')
      hide('stt-overlay')
      return
    }

    try {
      await platform.pasteText(text)
      log('paste ok')
    } catch (e) {
      log(`paste failed: ${errMsg(e)}`)
      setSttPhase('idle')
      sttSend({ state: 'error', message: `Paste failed: ${errMsg(e)}` })
      scheduleSttHide(ERROR_HIDE_MS)
      return
    }
    setSttPhase('idle')
    if (cleanupFailed !== null) {
      log('cleanup failed, inserted raw')
      sttSend({ state: 'error', message: `Not cleaned up: ${cleanupFailed}` })
      scheduleSttHide(ERROR_HIDE_MS)
      return
    }
    sttSend({ state: 'done' })
    scheduleSttHide(DONE_HIDE_MS)
  }

  /** Clean the transcript; on any failure fall back to the raw transcript and report the reason (D38). */
  async function runCleanup(raw: string, s: Settings): Promise<{ text: string; failed: string | null }> {
    // D44: offline, the clean-up engine cannot answer: skip it, no wait.
    if (!isOnline()) {
      log('cleanup skipped: offline; inserting raw')
      return { text: raw, failed: 'offline' }
    }
    const cli = s.ai.cli
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), CLEANUP_TIMEOUT_MS)
    const t0 = performance.now()
    try {
      const out = (await services.engines[cli].clean(raw, { ...cleanupOpts(s), signal: ctrl.signal })).trim()
      const ms = Math.round(performance.now() - t0)
      log(`cleanup cli=${cli} model=${s.ai.model} ms=${ms} ok chars=${out.length}`)
      return { text: out, failed: null }
    } catch (e) {
      const ms = Math.round(performance.now() - t0)
      log(`cleanup cli=${cli} model=${s.ai.model} ms=${ms} failed: ${errMsg(e)}; pasting raw transcript`)
      return { text: raw, failed: ctrl.signal.aborted ? 'timeout' : errMsg(e) }
    } finally {
      clearTimeout(timer)
    }
  }

  /** Esc: drop the dictation. Nothing more is inserted (type mode keeps the turns already typed). */
  function sttCancel(): void {
    log('stt cancelled')
    const sess = session
    session = null
    sess?.cancel()
    void typer?.cancel()
    typer = null
    micStopped = null
    stopWhenListening = false
    cancelWhenListening = false
    clearEscConfirm()
    wantEsc('stt', false)
    setSttPhase('idle')
    if (sttHideTimer) {
      clearTimeout(sttHideTimer)
      sttHideTimer = null
    }
    hide('stt-overlay') // 'hidden' also stops the mic in the overlay
  }

  /** Esc while dictating. A dictation over 15 s needs a second Esc within 3 s. */
  function sttEscape(): void {
    if (sttPhase === 'starting') {
      cancelWhenListening = true
      return
    }
    if (sttPhase !== 'listening') return
    if (escConfirmTimer || Date.now() - listenSince < ESC_CONFIRM_AFTER_MS) {
      sttCancel()
      return
    }
    log('stt esc: asking to confirm')
    // Still 'listening': the mic keeps running while the prompt shows.
    sttSend({ state: 'listening', confirmStop: true })
    escConfirmTimer = setTimeout(() => {
      escConfirmTimer = null
      if (sttPhase === 'listening') sttSend({ state: 'listening' })
    }, ESC_CONFIRM_WINDOW_MS)
  }

  function toggleStt(): void {
    switch (sttPhase) {
      case 'idle':
        void sttStart()
        return
      case 'listening':
        void sttFinish()
        return
      default:
        log(`toggle-stt ignored (${sttPhase})`)
    }
  }

  /* ------------------------------------------------------------------ TTS */

  let ttsPhase: TtsPhase = 'idle'
  let gen = 0
  let abort: AbortController | null = null
  let ttsHideTimer: NodeJS.Timeout | null = null
  let pauseRequested = false

  const setTtsPhase = (p: TtsPhase): void => {
    ttsPhase = p
    log(`tts state ${p}`)
  }

  const ttsSend = (s: Omit<TtsOverlayState, 'level' | 'progress'>): void => {
    send('tts-overlay', 'tts:state', { ...s, level: 0, progress: 0 })
  }

  const scheduleTtsHide = (ms: number): void => {
    if (ttsHideTimer) clearTimeout(ttsHideTimer)
    ttsHideTimer = setTimeout(() => {
      ttsHideTimer = null
      if (ttsPhase === 'idle') hide('tts-overlay')
    }, ms)
  }

  /** Common end of a read: invalidate, abort, release Esc, go idle. Does not touch the overlay. */
  const ttsEnd = (): void => {
    gen++
    abort?.abort()
    abort = null
    pauseRequested = false
    wantEsc('tts', false)
    setTtsPhase('idle')
  }

  const ttsError = (message: string, flushPlayer: boolean): void => {
    log(`tts error: ${message}`)
    const wasActive = ttsPhase === 'speaking' || ttsPhase === 'paused'
    ttsEnd()
    if (flushPlayer && wasActive) send('tts-overlay', 'tts:control', 'stop')
    showOverlay('tts-overlay')
    ttsSend({ state: 'error', message })
    scheduleTtsHide(TTS_ERROR_HIDE_MS)
  }

  async function ttsStart(): Promise<void> {
    const myGen = ++gen
    setTtsPhase('starting')
    if (ttsHideTimer) {
      clearTimeout(ttsHideTimer)
      ttsHideTimer = null
    }
    const current = (): boolean => gen === myGen
    let text: string
    try {
      text = (await platform.readSelection()).trim()
    } catch (e) {
      if (current()) ttsError(`Could not read selection: ${errMsg(e)}`, false)
      return
    }
    if (!current()) return
    log(`tts selection chars=${text.length}${logText ? ` text=${JSON.stringify(text)}` : ''}`)
    if (text === '') {
      ttsError('No text selected', false)
      return
    }
    let apiKey = ''
    let s: Settings
    try {
      s = await store.get()
      // Only hosted providers have a key; others (sherpa, macos) read aloud without one.
      const keyed = TTS_KEY_PROVIDERS[s.tts.provider]
      if (keyed) apiKey = await store.getKey(keyed.id)
    } catch (e) {
      if (current()) ttsError(`Settings unavailable: ${errMsg(e)}`, false)
      return
    }
    if (!current()) return
    if (s.tts.provider === 'sherpa' && !sherpaTtsInstalled(s.tts.voice)) {
      ttsError(NOT_DOWNLOADED, false)
      return
    }
    const keyed = TTS_KEY_PROVIDERS[s.tts.provider]
    if (keyed && apiKey === '') {
      ttsError(`No ${keyed.name} API key`, false)
      return
    }

    const ctrl = new AbortController()
    abort = ctrl
    pauseRequested = false
    // Drop a pause the player kept for a read that had just ended, so this read starts playing.
    send('tts-overlay', 'tts:control', 'stop')
    setTtsPhase('speaking')
    showOverlay('tts-overlay')
    ttsSend({ state: 'speaking' })
    wantEsc('tts', true)

    // A saved speed outside 0.6-1.5 is clamped here; the tts service narrows it per provider.
    const speed = Number.isFinite(s.tts.speed) ? Math.min(1.5, Math.max(0.6, s.tts.speed)) : 1
    log(`tts speak provider=${s.tts.provider} voice=${s.tts.voice || '(default)'} speed=${speed} model=${s.tts.model}`)
    try {
      const stream = services.tts.speak(text, {
        provider: s.tts.provider,
        apiKey,
        model: s.tts.model,
        voice: s.tts.voice,
        speed,
        signal: ctrl.signal,
      })
      for await (const pcm of stream) {
        if (!current()) return
        send('tts-overlay', 'tts:pcm', { pcm, sampleRate: stream.sampleRate, end: false })
      }
      if (current()) {
        send('tts-overlay', 'tts:pcm', { pcm: new Uint8Array(0), sampleRate: stream.sampleRate, end: true })
      }
    } catch (e) {
      if (!current() || isAbort(e)) return
      ttsError(errMsg(e), true)
    }
  }

  function ttsStop(): void {
    if (ttsPhase === 'idle') return
    const wasActive = ttsPhase === 'speaking' || ttsPhase === 'paused'
    // Order matters: invalidate the generation first so no pcm is forwarded after the stop.
    ttsEnd()
    if (wasActive) send('tts-overlay', 'tts:control', 'stop')
    if (ttsHideTimer) {
      clearTimeout(ttsHideTimer)
      ttsHideTimer = null
    }
    hide('tts-overlay')
  }

  function ttsPause(): void {
    if (ttsPhase !== 'speaking') return
    pauseRequested = true
    send('tts-overlay', 'tts:control', 'pause')
    setTtsPhase('paused')
    ttsSend({ state: 'paused' })
  }

  function ttsResume(): void {
    if (ttsPhase !== 'paused') return
    pauseRequested = false
    send('tts-overlay', 'tts:control', 'resume')
    setTtsPhase('speaking')
    ttsSend({ state: 'speaking' })
  }

  function toggleTts(): void {
    switch (ttsPhase) {
      case 'idle':
        void ttsStart()
        return
      case 'speaking':
        ttsPause()
        return
      case 'paused':
        ttsResume()
        return
      default:
        log(`toggle-tts ignored (${ttsPhase})`)
    }
  }

  /* ------------------------------------------------------------ shortcuts */

  // Registrations run one at a time so a fast settings change cannot interleave them.
  let shortcutChain: Promise<void> = Promise.resolve()
  let lastSettings: Settings | null = null

  const registered: Partial<Record<'toggle-stt' | 'toggle-tts', string>> = {}

  async function unregisterToggleNow(id: 'toggle-stt' | 'toggle-tts'): Promise<void> {
    if (registered[id] === undefined) return
    await platform.unregisterShortcut(id).catch((e: unknown) => log(`unregister ${id} failed: ${errMsg(e)}`))
    delete registered[id]
  }

  /** Must run inside shortcutChain. */
  async function registerToggleNow(id: 'toggle-stt' | 'toggle-tts', accel: string): Promise<void> {
    await unregisterToggleNow(id)
    if (accel === '' || disposed) return
    try {
      await platform.registerShortcut(id, accel, () => emitCommand(id))
      registered[id] = accel
      log(`shortcut registered ${id} ${accel}`)
    } catch (e) {
      log(`shortcut register failed ${id} ${accel}: ${errMsg(e)}`)
    }
  }

  function registerToggle(id: 'toggle-stt' | 'toggle-tts', accel: string): void {
    if (disposed) return
    shortcutChain = shortcutChain.then(async () => {
      if (disposed) return
      await registerToggleNow(id, accel)
    })
  }

  // D41: hold status for the settings note.
  let holdStatus: HoldStatus = { active: false, reason: null }
  const setHoldStatus = (s: HoldStatus): void => {
    if (
      holdStatus.active === s.active &&
      holdStatus.reason === s.reason &&
      holdStatus.toggleFailed === s.toggleFailed
    ) {
      return
    }
    holdStatus = s
    deps.onHoldStatus?.(s)
  }
  /** Human text for a hold bind failure (raw portal / backend message in, short sentence out). */
  function friendlyHoldReason(raw: string | undefined): string {
    if (raw === undefined) return 'hold-to-talk is not supported here'
    if (raw.includes('cancelled by the user') || raw.includes('response 1')) {
      return 'GNOME did not allow the shortcut (permission not given)'
    }
    if (raw.includes('does not know app id')) return 'the app is not installed for GNOME (desktop file missing)'
    if (raw.includes('hold binding lost')) return 'the shortcut binding was lost'
    return raw.length > 120 ? raw.slice(0, 120) : raw
  }

  // Hold-to-talk: key down starts dictation, key up finishes it.
  let holdRegistered: string | undefined
  let holdToken = 0

  function holdDown(): void {
    if (sttPhase === 'idle') void sttStart()
    else log(`hold down ignored (${sttPhase})`)
  }

  function holdUp(): void {
    if (sttPhase === 'listening') void sttFinish()
    else if (sttPhase === 'starting') stopWhenListening = true
  }

  const useHold = (s: Settings): boolean => hold !== undefined && s.stt.mode === 'hold' && s.stt.shortcut !== ''

  /** The STT binding is as wanted: hold route when hold mode is on and works, else the toggle shortcut. */
  // Hold binding failed/declined/lost for this shortcut: the toggle fallback counts as bound until
  // the mode or shortcut changes (registerStt clears it) or the app restarts.
  let holdFailedFor: string | undefined
  const sttBound = (s: Settings): boolean => {
    if (useHold(s)) return holdFailedFor === s.stt.shortcut || holdRegistered === s.stt.shortcut
    return registered['toggle-stt'] === (s.stt.shortcut === '' ? undefined : s.stt.shortcut)
  }

  function registerStt(s: Settings): void {
    if (disposed) return
    const accel = s.stt.shortcut
    shortcutChain = shortcutChain.then(async () => {
      if (disposed) return
      if (hold && useHold(s)) {
        await unregisterToggleNow('toggle-stt')
        if (disposed) return
        // Counted as bound while pending, so a settings save does not re-ask GNOME consent.
        holdRegistered = accel
        holdFailedFor = undefined
        const token = ++holdToken
        setHoldStatus({ active: false, reason: null }) // pending bind
        const fallBack = (reason: string): void => {
          if (token !== holdToken || disposed) return // superseded by a newer registration
          holdRegistered = undefined
          holdFailedFor = accel
          setHoldStatus({ active: false, reason: friendlyHoldReason(reason) })
          log(`${reason}; falling back to toggle`)
          shortcutChain = shortcutChain.then(async () => {
            if (disposed || token !== holdToken) return // a newer step ran meanwhile
            await hold.unregister().catch((e: unknown) => log(`hold unregister failed: ${errMsg(e)}`))
            await registerToggleNow('toggle-stt', accel)
            // The fallback itself failed: say so, the shortcut does nothing now.
            if (registered['toggle-stt'] !== accel && !disposed && token === holdToken) {
              setHoldStatus({ active: false, reason: friendlyHoldReason(reason), toggleFailed: true })
            }
          })
        }
        const attempt = hold.register(accel, holdDown, holdUp, () => fallBack('hold binding lost')).then(
          () => {
            log(`hold shortcut registered ${accel}`)
            if (token === holdToken && !disposed) setHoldStatus({ active: true, reason: null })
          },
          (e: unknown) => fallBack(`hold register failed: ${errMsg(e)}`),
        )
        // A GNOME consent dialog can keep the bind open for minutes: do not block the chain on it.
        await Promise.race([attempt, sleep(HOLD_BIND_WAIT_MS)])
        return
      }
      holdToken++
      holdFailedFor = undefined
      setHoldStatus(
        hold === undefined && s.stt.mode === 'hold' && accel !== ''
          ? { active: false, reason: friendlyHoldReason(undefined) }
          : { active: false, reason: null },
      )
      if (holdRegistered !== undefined) {
        holdRegistered = undefined
        await hold?.unregister().catch((e: unknown) => log(`hold unregister failed: ${errMsg(e)}`))
      }
      await registerToggleNow('toggle-stt', accel)
    })
  }

  function diff(a: Settings, b: Settings): string[] {
    const out: string[] = []
    for (const section of ['stt', 'cleanup', 'tts', 'ai'] as const) {
      const x = a[section] as unknown as Record<string, unknown>
      const y = b[section] as unknown as Record<string, unknown>
      for (const k of Object.keys(y)) {
        if (JSON.stringify(x[k]) !== JSON.stringify(y[k])) out.push(`${section}.${k}`)
      }
    }
    return out
  }

  return {
    holdStatus: () => holdStatus,
    async start() {
      try {
        const s = await store.get()
        lastSettings = s
        registerStt(s)
        registerToggle('toggle-tts', s.tts.shortcut)
        await shortcutChain
      } catch (e) {
        log(`orchestrator start failed: ${errMsg(e)}`)
      }
    },

    command(id) {
      log(`command ${id}`)
      if (id === 'toggle-stt') toggleStt()
      else if (id === 'toggle-tts') toggleTts()
      // 'stop' comes from Esc (decision 26). It cancels a dictation first, else stops the read.
      else if (sttPhase === 'starting' || sttPhase === 'listening') sttEscape()
      else ttsStop()
    },

    onSttPcm(pcm) {
      if (session && (sttPhase === 'listening' || sttPhase === 'processing')) session.push(pcm)
    },

    onSttMic(ev) {
      log(`stt mic ${ev.state}${ev.message ? ` (${ev.message})` : ''}`)
      if (ev.state === 'stopped') {
        micStopped?.()
      } else if (ev.state === 'error') {
        if (sttPhase === 'listening') sttFail(ev.message ?? 'Microphone error')
        else if (sttPhase === 'processing') micStopped?.()
      }
    },

    onTtsControl(c) {
      if (c === 'stop') ttsStop()
      else if (c === 'pause') ttsPause()
      else ttsResume()
    },

    onTtsPlayback(ev) {
      // 'playing' repeats a few times per second: log it only when it changes our state (below).
      if (ev.state !== 'playing') log(`tts playback ${ev.state} progress=${ev.progress.toFixed(2)}`)
      if (ttsPhase !== 'speaking' && ttsPhase !== 'paused') return
      switch (ev.state) {
        case 'paused':
          if (ttsPhase === 'speaking') {
            setTtsPhase('paused')
            ttsSend({ state: 'paused' })
          }
          break
        case 'playing':
          if (ttsPhase === 'paused' && !pauseRequested) {
            setTtsPhase('speaking')
            ttsSend({ state: 'speaking' })
          }
          break
        case 'ended':
          ttsEnd()
          // A pause that crossed this event in flight would leave the idle player with a pending pause.
          send('tts-overlay', 'tts:control', 'stop')
          ttsSend({ state: 'finished' })
          scheduleTtsHide(DONE_HIDE_MS)
          break
        case 'error':
          ttsError(ev.message ?? 'Playback error', true)
          break
        case 'stopped':
          break
      }
    },

    applySettings(saved) {
      const prev = lastSettings
      lastSettings = saved
      const changed = prev ? diff(prev, saved) : []
      log(`settings applied: ${changed.length > 0 ? changed.join(', ') : 'nothing changed'}`)
      // Register when the shortcut changed, or when it is not bound yet: start() could not read the
      // settings, or an earlier registration failed. Every save is a retry.
      const want = (accel: string): string | undefined => (accel === '' ? undefined : accel)
      if (changed.includes('stt.shortcut') || changed.includes('stt.mode') || !sttBound(saved)) {
        registerStt(saved)
      }
      if (changed.includes('tts.shortcut') || registered['toggle-tts'] !== want(saved.tts.shortcut)) {
        registerToggle('toggle-tts', saved.tts.shortcut)
      }
    },

    async dispose() {
      if (disposed) return
      disposed = true
      // Stop any read or dictation, then release every binding. Queued registrations are no-ops now.
      ttsEnd()
      clearEscConfirm()
      wantEsc('stt', false)
      session?.cancel()
      session = null
      // Quit waits for the clipboard restore (index.ts caps the wait at 3 s).
      const typerEnds = [typer, finishingTyper].map((t) => t?.cancel())
      typer = null
      finishingTyper = null
      micStopped = null
      if (sttHideTimer) clearTimeout(sttHideTimer)
      if (ttsHideTimer) clearTimeout(ttsHideTimer)
      sttHideTimer = null
      ttsHideTimer = null
      shortcutChain = shortcutChain.then(async () => {
        for (const id of ['toggle-stt', 'toggle-tts'] as const) {
          if (registered[id] === undefined) continue
          await platform.unregisterShortcut(id).catch((e: unknown) => log(`unregister ${id} failed: ${errMsg(e)}`))
          delete registered[id]
        }
        holdRegistered = undefined
        await hold?.dispose().catch((e: unknown) => log(`hold dispose failed: ${errMsg(e)}`))
      })
      await Promise.all([shortcutChain, escChain, ...typerEnds])
    },
  }
}
