// Lane E: text-to-speech service (Cartesia via @pva/tts-cartesia).
import { chunkClauses, type Tts } from '@pva/core'
import { make } from '@pva/tts-cartesia'
import { Cause, Effect, Exit, Fiber, Redacted, Scope, Stream } from 'effect'
import type { Pcm, TtsOptions, TtsService, TtsStream } from '../../shared/contracts'

const SAMPLE_RATE = 24000

interface Built {
  key: string
  scope: Scope.Closeable
  tts: Promise<Tts['Service']>
}

function abortError(): Error {
  const e = new Error('The operation was aborted')
  e.name = 'AbortError'
  return e
}

export function createTtsService(): TtsService {
  let built: Built | undefined
  const inflight = new Set<AbortController>()

  function closeScope(b: Built): void {
    void Effect.runPromise(Scope.close(b.scope, Exit.void)).catch(() => {})
  }

  async function getTts(o: TtsOptions, self: AbortController): Promise<Tts['Service']> {
    const key = `${o.apiKey}|${o.model}|${o.voice}`
    if (built?.key === key) return built.tts
    if (built) {
      // Abort other in-flight streams first: they use the client we are about to close.
      const others = [...inflight].filter((a) => a !== self)
      for (const a of others) a.abort()
      if (others.length > 0) await new Promise<void>((r) => setTimeout(r, 0))
      closeScope(built)
    }
    const scope = Effect.runSync(Scope.make())
    const tts = Effect.runPromise(
      make({
        apiKey: Redacted.make(o.apiKey),
        ...(o.model ? { model: o.model } : {}),
        ...(o.voice ? { voice: o.voice } : {}),
      }).pipe(Scope.provide(scope)),
    )
    const b: Built = { key, scope, tts }
    built = b
    // A failed build must not stay cached.
    tts.catch(() => {
      if (built === b) built = undefined
      closeScope(b)
    })
    return tts
  }

  async function* run(text: string, o: TtsOptions, ac: AbortController): AsyncGenerator<Pcm> {
    // speed: @pva/tts-cartesia has no speed option yet; ignored (open question).
    const tts = await getTts(o, ac)
    if (ac.signal.aborted) throw abortError()

    const queue: Pcm[] = []
    let done = false
    let failure: Cause.Cause<unknown> | undefined
    let wake: (() => void) | undefined
    const notify = () => {
      const w = wake
      wake = undefined
      w?.()
    }

    const stream = tts.synthesize(Stream.make(text).pipe(chunkClauses()))
    const fiber = Effect.runFork(
      stream.pipe(
        Stream.runForEach((a) =>
          Effect.sync(() => {
            queue.push(a.audio)
            notify()
          }),
        ),
      ),
    )
    fiber.addObserver((exit) => {
      if (Exit.isFailure(exit) && !ac.signal.aborted) failure = exit.cause
      done = true
      notify()
    })
    const onAbort = () => {
      void Effect.runPromise(Fiber.interrupt(fiber))
      notify()
    }
    ac.signal.addEventListener('abort', onAbort, { once: true })

    try {
      for (;;) {
        if (ac.signal.aborted) throw abortError()
        const next = queue.shift()
        if (next) {
          yield next
          continue
        }
        if (done) break
        await new Promise<void>((r) => {
          wake = r
        })
      }
      if (failure !== undefined) throw toError(failure)
    } finally {
      ac.signal.removeEventListener('abort', onAbort)
      // Early break / throw: interrupt so the package sends Cartesia `cancel`.
      if (!done) void Effect.runPromise(Fiber.interrupt(fiber))
    }
  }

  return {
    speak(text, opts): TtsStream {
      return {
        sampleRate: SAMPLE_RATE,
        async *[Symbol.asyncIterator](): AsyncGenerator<Pcm> {
          // Register only once iteration starts; an un-iterated stream leaks nothing.
          const ac = new AbortController()
          const external = opts.signal
          const onExternal = () => ac.abort()
          inflight.add(ac)
          try {
            if (external) {
              if (external.aborted) ac.abort()
              else external.addEventListener('abort', onExternal, { once: true })
            }
            yield* run(text, opts, ac)
          } finally {
            inflight.delete(ac)
            external?.removeEventListener('abort', onExternal)
          }
        },
      }
    },
    // Caller order: stop forwarding chunks to the player, then cancel(), then send 'stop'
    // (the player has no utterance id and would treat a late chunk as a new utterance).
    cancel() {
      for (const ac of [...inflight]) ac.abort()
    },
  }
}

/** Failure cause -> Error (the package already redacts the key from messages). */
function toError(cause: Cause.Cause<unknown>): Error {
  const first = Cause.squash(cause)
  if (first instanceof Error) return first
  return new Error(typeof first === 'string' ? first : 'TTS synthesis failed')
}
