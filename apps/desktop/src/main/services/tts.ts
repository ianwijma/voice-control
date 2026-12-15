// Lane E: text-to-speech service. Providers live in the PROVIDERS table (Cartesia via
// @pva/tts-cartesia, ElevenLabs via @pva/tts-elevenlabs); a new provider is one row.
import { chunkClauses, type Tts } from '@pva/core'
import { make as cartesiaMake } from '@pva/tts-cartesia'
import { make as elevenLabsMake } from '@pva/tts-elevenlabs'
import * as SherpaTts from '@pva/tts-sherpa'
import { Cause, Effect, Exit, Fiber, Redacted, Scope, Stream } from 'effect'
import type { Pcm, TtsOptions, TtsProviderId, TtsService, TtsStream } from '../../shared/contracts'
import { localModelDir } from './downloads'
import { MACOS_SAMPLE_RATE, speakMacos } from './tts-macos'

interface ProviderOptions {
  apiKey: Redacted.Redacted<string>
  model?: string
  voice?: string
  speed?: number
  sampleRate?: number
}

interface ProviderEntry {
  make: (o: ProviderOptions) => Effect.Effect<Tts['Service'], unknown, Scope.Scope>
  sampleRate: number
  /** Inclusive speed range the provider accepts; speed is clamped to it. */
  speed: readonly [min: number, max: number]
}

const PROVIDERS: Partial<Record<TtsProviderId, ProviderEntry>> = {
  cartesia: { make: cartesiaMake, sampleRate: 24000, speed: [0.6, 1.5] },
  elevenlabs: { make: elevenLabsMake, sampleRate: 24000, speed: [0.7, 1.2] },
}

const DEFAULT_PROVIDER: TtsProviderId = 'cartesia'

function unavailable(id: TtsProviderId): Error {
  return new Error(`Text-to-speech provider "${id}" is not available yet`)
}

interface Built {
  key: string
  scope: Scope.Closeable
  tts: Promise<Tts['Service']>
}

/** The local engine for one preset: loaded once (a child process holding the model), kept warm across reads. */
function buildSherpa(o: TtsOptions, scope: Scope.Closeable): Promise<Tts['Service']> {
  const t0 = Date.now()
  return Effect.runPromise(
    SherpaTts.make({
      preset: o.voice || SherpaTts.DEFAULT_PRESET,
      modelDir: localModelDir('tts'),
      ...(Number.isFinite(o.speed) ? { speed: o.speed } : {}),
    }).pipe(Scope.provide(scope)),
  ).then((tts) => {
    console.log(`[tts] sherpa model-load ms=${Date.now() - t0} voice=${o.voice || SherpaTts.DEFAULT_PRESET}`)
    return tts
  })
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
    const provider = o.provider ?? DEFAULT_PROVIDER
    const sherpa = provider === 'sherpa'
    const entry = PROVIDERS[provider]
    if (!entry && !sherpa) throw unavailable(provider)
    // ElevenLabs: speed 1 means "unset", so the voice's own saved settings are not overridden.
    const clamped =
      entry && Number.isFinite(o.speed) ? Math.min(entry.speed[1], Math.max(entry.speed[0], o.speed)) : undefined
    const speed = provider === 'elevenlabs' && clamped === 1 ? undefined : clamped
    const key = sherpa ? `sherpa|${o.voice}|${o.speed}` : `${provider}|${o.apiKey}|${o.model}|${o.voice}|${speed}`
    if (built?.key === key) return built.tts
    if (built) {
      // Abort other in-flight streams first: they use the client we are about to close.
      const others = [...inflight].filter((a) => a !== self)
      for (const a of others) a.abort()
      if (others.length > 0) await new Promise<void>((r) => setTimeout(r, 0))
      closeScope(built)
    }
    const scope = Effect.runSync(Scope.make())
    const tts =
      sherpa || !entry
        ? buildSherpa(o, scope)
        : Effect.runPromise(
            entry
              .make({
                apiKey: Redacted.make(o.apiKey),
                ...(o.model ? { model: o.model } : {}),
                ...(o.voice ? { voice: o.voice } : {}),
                ...(speed !== undefined ? { speed } : {}),
                sampleRate: entry.sampleRate,
              })
              .pipe(Scope.provide(scope)),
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

  async function* run(
    text: string,
    o: TtsOptions,
    ac: AbortController,
    setRate: (rate: number) => void,
  ): AsyncGenerator<Pcm> {
    const t0 = Date.now()
    const tts = await getTts(o, ac)
    if (ac.signal.aborted) throw abortError()
    if (o.provider === 'sherpa') setRate(tts.sampleRate)
    let firstAudio = o.provider !== 'sherpa'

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
          if (!firstAudio) {
            firstAudio = true
            console.log(`[tts] sherpa first-audio ms=${Date.now() - t0}`)
          }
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
      // Early break / throw: interrupt so the provider package cancels the stream.
      if (!done) void Effect.runPromise(Fiber.interrupt(fiber))
    }
  }

  return {
    speak(text, opts): TtsStream {
      const provider = opts.provider ?? DEFAULT_PROVIDER
      const entry = PROVIDERS[provider]
      // Local engines have their own rate (Piper 22050, Kokoro 24000), known once the engine is loaded:
      // the player takes the rate per chunk, and the orchestrator reads it after the first chunk.
      let rate = provider === 'macos' ? MACOS_SAMPLE_RATE : (entry?.sampleRate ?? 24000)
      return {
        get sampleRate(): number {
          return rate
        },
        async *[Symbol.asyncIterator](): AsyncGenerator<Pcm> {
          if (!entry && provider !== 'sherpa' && provider !== 'macos') throw unavailable(provider)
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
            if (provider === 'macos') {
              if (process.platform !== 'darwin') throw new Error('The macOS voice is only available on macOS')
              // The system voice is a local `say` process, not an Effect provider (see tts-macos.ts).
              yield* speakMacos(text, { voice: opts.voice, speed: opts.speed, signal: ac.signal })
              return
            }
            yield* run(text, opts, ac, (r) => {
              rate = r
            })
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
