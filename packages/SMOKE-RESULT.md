# Provider smoke result (S4, P0 spike)

Run: `pnpm smoke:providers fixtures/hello.wav` (script: `scripts/smoke-providers.ts`), 2 runs, 2026-12-14.
`pnpm smoke:providers` runs `tsx scripts/smoke-providers.ts` (tsx is only a `.ts` loader on plain Node).
Both runs: gate command as committed, distro Node v22.22.1 via tsx. That build has NO type stripping
(`process.features.typescript === false`), hence tsx. An earlier pass on nvm Node v26.13.1 (plain `node`, native
type stripping) also worked, so the packages run unchanged on both; no bundler, native module or browser API is
needed. Electron main (bundled by electron-vite) is therefore fine.

## Verdict

| Stage | Result |
|---|---|
| STT, Deepgram Flux (`flux-general-en`) | PASS |
| Clean-up, Claude Haiku (`claude-haiku-5-5`) via Claude Code login | PASS |
| TTS, Cartesia (`sonic-3.6`, default voice) | PASS (`out.wav` valid, 3.28 s, 24 kHz mono s16le) |

RAW: `So hello there. I'd like to test the the voice control app today.` (Deepgram dropped "Um" and "uh" itself)
CLEAN: `Hello there. I'd like to test the voice control app today.`

## Timings (ms)

| Measure | Run 1 | Run 2 |
|---|---|---|
| Deepgram first event (any event type, not necessarily SpeechStarted), since stream start | 1859 | 1843 |
| Deepgram final `EndOfTurn`, since stream start | 6927 | 6923 |
| Deepgram final after end of audio (wav is 6560 ms) | 367 | 363 |
| Deepgram connect | n/a | n/a |
| Clean-up session start (spawn + initialize) | 294 | 302 |
| Clean-up cold first call: first token / total | 1521 / 1650 | 1549 / 1715 |
| Clean-up cold = start + first call | 1944 | 2018 |
| Clean-up warm (4 calls, same session, each a different text): median total | 1330 | 1214 |
| Clean-up warm total min-max | 963-1583 | 1051-2072 |
| Clean-up warm first-token median | 1196 | 1088 |
| Cartesia first audio chunk | 87 | 365 |
| Cartesia total synthesis (about 3.2 s of audio) | 495 | 835 |

Notes: STT is streamed at real-time pace (20 ms frames) plus 3 s of trailing silence, so "final since start" is
dominated by the 6.56 s of audio; the figure that matters is "after end of audio" (about 365 ms). The wav ends with
about 190 ms of near-silence, so the delay from the last spoken word is about 190 ms more. Deepgram connect time
is not exposed by `@pva/stt-deepgram` (the socket opens inside `transcribe`); first event includes connect and the
first speech. Cartesia was timed after a fixed 1 s sleep, meant to let its eager socket open, as at app startup. The
sleep does not check the socket, so the connection is not guaranteed warm (a cold turn also waits for the connect,
up to `connectTimeoutMs`).

## hello.wav

Made with Cartesia (no key shown):

```
curl -sS -o fixtures/hello.wav -X POST https://api.cartesia.ai/tts/bytes \
  -H "X-API-Key: $CARTESIA_API_KEY" -H "Cartesia-Version: 2026-08-14" -H "Content-Type: application/json" \
  --data '{"model_id":"sonic-3.6","transcript":"Um, so, hello there, I'"'"'d like to, uh, test the the voice control app today.","voice":{"mode":"id","id":"db6b0ed5-d5d3-463d-ae85-518a07d3c2b4"},"language":"en","output_format":{"container":"wav","encoding":"pcm_s16le","sample_rate":16000}}'
```

`ffprobe`: 16000 Hz, 1 channel, s16, 6.56 s.

## Deviations from the source packages

- Packages copied verbatim from `personal-voice-assistance` origin/main (agent-claude-code, core, stt-deepgram, tts-cartesia). No source edits.
- `packages/protocol` also copied verbatim: `@pva/core` imports `@pva/protocol` (39 files in `packages/core/src` import it; the package itself has 61 files).
- Names stay `@pva/*`.
- Root `pnpm-workspace.yaml`: only `packages/*` and a trimmed catalog (13 pinned entries). `onlyBuiltDependencies` dropped: pnpm only reports esbuild's ignored build script, which nothing here needs (vitest not run).
- `pnpm -r exec tsc -p tsconfig.json`: 2 errors, both in `packages/core/test` (`OffThread.test.ts`, `RiskLatency.test.ts`): `../../store-sqlite/test/latencyBound.ts` is a package that was not copied. Everything else type-checks. The script itself also type-checks with the base tsconfig flags.
- Vitest suites were not run.

## Notes for P1 and lanes D/E

API shapes used:
- STT: `layer({ apiKey: Redacted.make(key), model?: "flux-general-en", eotThreshold?, eagerEotThreshold?, eotTimeoutMs?, chunkMs? })` from `@pva/stt-deepgram`; also `make(options)` and `layerConfig` (env). Service `Stt` from `@pva/core`: `transcribe(Stream<Uint8Array, AudioError>) => Stream<SttEvent, SttError>`. Events: `SpeechStarted`, `Interim{text}`, `EagerEndOfTurn{text}`, `TurnResumed`, `EndOfTurn{text}`. Input is raw s16le 16 kHz mono; the package re-chunks to 80 ms. Every utterance ends with one `EndOfTurn` (empty text if nothing was recognised). Stop the stream yourself after the wanted `EndOfTurn` (`Stream.takeUntil`), else it runs until the audio ends.
- Clean-up: `loadClaudeSdk()` then `new ClaudeSession(sdk, { model, effort: "low", thinking: "off", claudePath: undefined, env: process.env, system, tools: [] }, Date.now)`; `await session.start(ms)` returns `LoginInfo`; per call `session.send(text, { message, died }, toolHandler)`, read `stream_event` text deltas and the final `result` (`subtype: "success"`, `result: string`), then call `session.endTurn()`; `session.kill(reason)` ends the process. The session keeps the whole conversation, so every call adds context (the four warm calls saw earlier dictations); start a fresh session or accept the growth. The narrower `makeClaudeAgent` needs a full `AgentTurnInput`.
- TTS: `layer({ apiKey: Redacted.make(key), model?, voice?, sampleRate? })` from `@pva/tts-cartesia`; also `layerConfig` (`CARTESIA_API_KEY`, `CARTESIA_MODEL`, `CARTESIA_VOICE`, `CARTESIA_SAMPLE_RATE`, ...). `Tts`: `sampleRate` (24000 default) and `synthesize(Stream<string>) => Stream<{ audio: Uint8Array, clause: number }>`; audio is s16le mono PCM.
- Env: `DEEPGRAM_API_KEY`, `CARTESIA_API_KEY`; optional `SMOKE_CLEAN_MODEL` (script only). `CLAUDE_CONFIG_DIR` is passed through the adapter's env allowlist.

Gotchas:
- Effect 4.1.4 (`Context.Service`, `Stream.callback`, `Stream.takeUntil`), TypeScript 7.0.2, `erasableSyntaxOnly` (no enums or parameter properties; use `import type`). Workspace packages export `.ts` sources; Node strips types for them because pnpm symlinks resolve outside `node_modules`.
- Type stripping needs Node >= 22.18 built with it. The distro Node 22.22.1 on this machine lacks it, so the root script uses `tsx` (4.23.15, root devDependency). In the app, electron-vite bundles the `.ts` sources, so this only matters for scripts.
- Claude Code login must be a subscription/OAuth login. An API-key login (`apiKeySource` other than `none`/`oauth`) is refused; do not set `ANTHROPIC_API_KEY`.
- Warm-session variance is high: warm calls took 1.0-2.1 s in these runs (2.9 s in an earlier pass); the median is about 1.2-1.3 s. Cold start (about 0.3 s spawn) plus first call is 1.9-2.0 s. Open the session early in the app.
- Deepgram removes some fillers itself ("Um", "uh"), so the clean-up mostly handled the repeated "the the".
- Cartesia: first audio 87-365 ms after the request in these runs (87 ms in the best run; earlier passes saw 88-95 ms and 407 ms). The fast figures assume an already open socket, which the 1 s sleep does not guarantee.

## V3: local sherpa packages (2026-12-14)

`packages/stt-sherpa` and `packages/tts-sherpa` are copied from `personal-voice-assistance` origin/main (checked
byte for byte with `cmp`). Deviations from verbatim:

- Both `package.json`: `sherpa-onnx-node` 2.0.4 (was 2.0.1). `stt-sherpa` keeps its skeleton's `scripts/load-check.cjs`
  and `load-check` script; its `package.json` is otherwise the reuse one with the skeleton's catalog devDependencies.
- `tts-sherpa` keeps the `sherpa-onnx-node-v1` alias (`npm:sherpa-onnx-node@1.13.8`); `apps/desktop` gets the same alias.
- One source edit: `tts-sherpa/src/engine-host.mjs` passes `enableExternalBuffer: false` to `generateAsync` (Electron's
  V8 memory cage refuses the external sample buffer; harmless in plain Node). See the Electron result below.

**Piper on 2.0.4: does not work** (plain Node, `en_US-lessac-medium`): `--vits-data-dir is deprecated and ignored in
sherpa-onnx >= v2.0.0` then `Failed to convert 'Sure, I can do that.' to token IDs` / `TTS generation produced no
audio`. `sherpa-onnx-node-v1` 1.13.8 with the same model: 27136 samples at 22050 Hz (1.23 s). So the alias stays.

**RESOLVED: with `enableExternalBuffer: false` both engines generate in Electron.** `pnpm task sherpa-load` (forked
child from `out/main`): Piper v1 `en_US-lessac-medium` 47398 bytes of s16 audio in 1890 ms; Kokoro 2.0.4 `af_heart`
53358 bytes in 1846 ms; STT worker unchanged (no sherpa call in it returns samples). The failure below was without the flag.

**v1 in Electron 45.7.0 without the flag (forked child as Engine does it): loads, cannot generate.** The child
(`engine-host.mjs` from `out/main`) loads the module and the model and reports ready, but every `generate*` call fails:
`generateAsync` -> `TTS settlement failed`, `generate` (sync) -> `External buffers are not allowed` (Electron's V8
memory cage refuses the external sample buffer). Same under plain `ELECTRON_RUN_AS_NODE=1 electron x.mjs`, and the same
with Kokoro on `sherpa-onnx-node` 2.0.4 (`TTS settlement failed`). Plain Node 22 works for all three. STT is not affected
(it returns strings): the STT worker thread transcribed `fixtures/hello.wav` from `out/main` with Parakeet v2.

**Bundled `.mjs` helpers**: `electron.vite.config.ts` plugin `copy-sherpa-helpers` emits `worker.mjs`, `agc.mjs`,
`decodeQueue.mjs`, `recognizerCore.mjs`, `turnAudio.mjs` and `engine-host.mjs` to both `out/main/` and `out/main/chunks/`
(after bundling `new URL('./x.mjs', import.meta.url)` is relative to the chunk holding the package code), and fails the
build on a name collision. Proof: `pnpm task sherpa-load` with `VC_MODELS_DIR` and `VC_STT_WAV` ran the STT worker and
the TTS child from `out/main`.
