// V3 risk spike: proves the native `sherpa-onnx-node` loads in Electron main (2.x), and that the Piper
// engine (`sherpa-onnx-node-v1`, 1.13.8) loads and speaks from a forked child, exactly as Engine does.
// Run: pnpm task sherpa-load
// The child part needs VC_MODELS_DIR=<dir with tts/ (lessac + kokoro) and stt/ (parakeet-v2)>; the STT worker part
// also VC_STT_WAV=<16 kHz s16 mono wav>.
import { Effect, Stream } from 'effect'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import * as SherpaStt from '@pva/stt-sherpa'
import * as SherpaTts from '@pva/tts-sherpa'
import type { DevTask } from './types'

export default (async (ctx) => {
  // createRequire keeps the bundler from touching the native package at all.
  const sherpa = createRequire(import.meta.url)('sherpa-onnx-node') as { version: string; onnxruntimeVersion: string }
  ctx.log(`sherpa-load electron=${process.versions.electron} sherpa-onnx-node=${sherpa.version} onnxruntime=${sherpa.onnxruntimeVersion}`)

  const models = process.env['VC_MODELS_DIR']
  if (!models) {
    ctx.log('sherpa-load child: skipped (VC_MODELS_DIR not set)')
    return
  }
  const modelDir = join(models, 'tts')
  // Piper runs on sherpa-onnx-node-v1 in a forked child (engine-host.mjs, next to the bundle); Kokoro on 2.x.
  for (const preset of ['en_US-lessac-medium', 'kokoro-af_heart']) {
    const t0 = Date.now()
    try {
      const bytes = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const tts = yield* SherpaTts.make({ preset, modelDir })
            const chunks = yield* Stream.runCollect(tts.synthesize(Stream.make('Sure, I can do that.')))
            return [...chunks].reduce((n, c) => n + c.audio.length, 0)
          }),
        ),
      )
      ctx.log(`sherpa-load child ${preset}: ${bytes} bytes of s16 audio in ${Date.now() - t0} ms`)
    } catch (error) {
      // The model loads (the child reports ready); generating audio is what can fail under Electron's V8.
      ctx.log(`sherpa-load child ${preset}: FAILED ${String(error).split('\n')[0]}`)
    }
  }

  // The STT worker thread (worker.mjs, next to the bundle) with the real model, on fixtures/hello.wav.
  const wavPath = process.env['VC_STT_WAV']
  if (!wavPath) return
  const wav = readFileSync(wavPath)
  const pcm = new Uint8Array(wav.buffer, wav.byteOffset + 44, wav.length - 44)
  const tail = new Uint8Array(16_000 * 2 * 2) // 2 s of faint noise: the VAD needs real silence to end the turn
  for (let i = 0; i < tail.length; i += 2) new DataView(tail.buffer).setInt16(i, Math.round((Math.random() - 0.5) * 40), true)
  const frames: Array<Uint8Array> = []
  for (const part of [pcm, tail]) for (let o = 0; o < part.length; o += 640) frames.push(part.subarray(o, o + 640))
  const t0 = Date.now()
  const turns = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const stt = yield* SherpaStt.make({ modelDir: join(models, 'stt') })
        const events = yield* Stream.runCollect(stt.transcribe(Stream.fromIterable(frames)))
        return [...events].filter((e) => e._tag === 'EndOfTurn').map((e) => ('text' in e ? e.text : ''))
      }),
    ),
  )
  ctx.log(`sherpa-load stt worker: ${JSON.stringify(turns)} in ${Date.now() - t0} ms`)
}) satisfies DevTask
