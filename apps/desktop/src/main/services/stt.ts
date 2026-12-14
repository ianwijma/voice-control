// Lane D: streaming speech-to-text service on @pva/stt-deepgram (Deepgram Flux).
// One SttSession = one dictation. Mic PCM goes into an unbounded queue that feeds
// `transcribe`; each EndOfTurn with text becomes a turn. finish() ends the input
// stream; the package then sends ForceEndTurn + CloseStream and ends the event
// stream when the server closes.
import { Stt } from '@pva/core'
import type { SttEvent } from '@pva/core'
import { layer as sttLayer } from '@pva/stt-deepgram'
import * as SherpaStt from '@pva/stt-sherpa'
import { Cause, Effect, Queue, Redacted, Scope, Stream } from 'effect'
import type { Pcm, SttOptions, SttService, SttSession } from '../../shared/contracts'
import { localModelDir } from './downloads'
import { sherpaSttInstalled } from './sherpa-installed'

const FINISH_TIMEOUT_MS = 8000

// Local Parakeet: the recogniser (one worker thread holding the model) is loaded once per preset and kept warm
// for every later dictation; it lives in a scope of its own that is never closed while the app runs.
const warm = new Map<string, Promise<SherpaStt.Recogniser>>()

function sherpaRecogniser(model: string): Promise<SherpaStt.Recogniser> {
  const cached = warm.get(model)
  if (cached) return cached
  const t0 = Date.now()
  const loading = Effect.runPromise(
    SherpaStt.acquire({
      model: SherpaStt.resolvePresetName(model) ?? SherpaStt.DEFAULT_PRESET,
      modelDir: localModelDir('stt'),
    }).pipe(Scope.provide(Effect.runSync(Scope.make()))),
  ).then(
    (r) => {
      console.log(`[stt] sherpa model-load ms=${Date.now() - t0} (worker ${Math.round(r.loadMs)}) model=${model}`)
      return r
    },
    (e: unknown) => {
      warm.delete(model) // a failed load is retried next time
      throw e
    },
  )
  warm.set(model, loading)
  return loading
}

/** Kick the model load early (before the first key press finishes) so the first dictation is not cold. */
export function warmSherpaStt(model: string): void {
  void sherpaRecogniser(model).catch(() => {})
}

/** Startup / settings change: warm the model only when local STT is selected and downloaded. Never throws. */
export function warmLocalStt(s: { stt: { provider: string; model: string } }): void {
  try {
    if (s.stt.provider === 'sherpa' && sherpaSttInstalled(s.stt.model)) warmSherpaStt(s.stt.model)
  } catch (e) {
    console.log(`[stt] warm failed: ${e instanceof Error ? e.message : String(e)}`)
  }
}

function abortError(): Error {
  const err = new Error('Dictation cancelled')
  err.name = 'AbortError'
  return err
}

function toError(cause: Cause.Cause<unknown>): Error {
  const failure = cause.reasons.find(Cause.isFailReason)
  const e = failure?.error
  const message =
    e !== null && typeof e === 'object' && 'message' in e && typeof e.message === 'string'
      ? e.message
      : 'Speech recognition failed'
  return new Error(message)
}

function startSession(opts: SttOptions): SttSession {
  const input = Effect.runSync(Queue.unbounded<Uint8Array, Cause.Done>())
  const abort = new AbortController()
  const turnCbs: Array<(text: string) => void> = []
  const errorCbs: Array<(err: Error) => void> = []
  const turns: string[] = []
  let ended = false // finish() or cancel() called: no more pushes
  let cancelled = false
  let error: Error | null = null
  let finished: Promise<string> | null = null
  let settle: (() => void) | null = null
  let streamDone = false
  let timedOut = false

  const markDone = (): void => {
    streamDone = true
    settle?.()
  }

  const fail = (err: Error): void => {
    // Not after cancel() or the finish timeout: that interrupt is ours, not a stream error.
    if (error !== null || cancelled || timedOut) return
    error = err
    for (const cb of errorCbs) cb(err)
    markDone()
  }

  const onEvent = (event: SttEvent): void => {
    if (cancelled || event._tag !== 'EndOfTurn') return
    const text = event.text.trim()
    if (text === '') return
    turns.push(text)
    for (const cb of turnCbs) cb(text)
  }

  const program = Effect.gen(function* () {
    const stt = yield* Stt
    yield* stt.transcribe(Stream.fromQueue(input)).pipe(
      Stream.runForEach((event) => Effect.sync(() => onEvent(event))),
    )
  }).pipe(
    opts.provider === 'sherpa'
      ? Effect.provideServiceEffect(
          Stt,
          Effect.tryPromise({ try: () => sherpaRecogniser(opts.model), catch: (e) => e }).pipe(
            Effect.map((r) => r.forStream()),
          ),
        )
      : Effect.provide(sttLayer({ apiKey: Redacted.make(opts.apiKey), model: opts.model })),
    Effect.matchCause({
      onSuccess: () => markDone(),
      onFailure: (cause) => fail(toError(cause)),
    }),
  )
  Effect.runFork(program, { signal: abort.signal })

  return {
    push(pcm: Pcm): void {
      if (ended) return
      Queue.offerUnsafe(input, pcm)
    },
    onTurn(cb): void {
      turnCbs.push(cb)
    },
    onError(cb): void {
      errorCbs.push(cb)
    },
    finish(): Promise<string> {
      if (finished !== null) return finished
      const finishAt = Date.now()
      finished = new Promise<string>((resolve, reject) => {
        const conclude = (): void => {
          clearTimeout(timer)
          if (cancelled) reject(abortError())
          else if (error !== null) reject(error)
          else {
            if (opts.provider === 'sherpa') console.log(`[stt] sherpa final ms_after_end=${Date.now() - finishAt}`)
            resolve(turns.join(' '))
          }
        }
        const timer = setTimeout(() => {
          timedOut = true
          abort.abort()
          conclude()
        }, FINISH_TIMEOUT_MS)
        settle = conclude
        if (streamDone || cancelled) {
          conclude()
          return
        }
        if (!ended) {
          ended = true
          Queue.endUnsafe(input)
        }
      })
      return finished
    },
    cancel(): void {
      if (cancelled) return
      cancelled = true
      ended = true
      abort.abort()
      settle?.()
    },
  }
}

export function createSttService(): SttService {
  return { start: (opts) => startSession(opts) }
}
