# Provider smoke result (S4, P0 spike)

Run: `pnpm smoke:providers fixtures/hello.wav` (script: `scripts/smoke-providers.ts`), 3 runs, 2026-12-14.
`pnpm smoke:providers` runs `tsx scripts/smoke-providers.ts` (tsx is only a `.ts` loader on plain Node).
- Runs 1-2: nvm Node v26.13.1, plain `node scripts/smoke-providers.ts` (native type stripping, no tsx).
- Run 3 (gate command as committed): distro Node v22.22.1 via tsx. That build has NO type stripping
  (`process.features.typescript === false`), hence tsx.
The packages ran unchanged on both; no bundler, native module or browser API is needed. Electron main (bundled by
electron-vite) is therefore fine.

## Verdict

| Stage | Result |
|---|---|
| STT, Deepgram Flux (`flux-general-en`) | PASS |
| Clean-up, Claude Haiku (`claude-haiku-5-5`) via Claude Code login | PASS |
| TTS, Cartesia (`sonic-3.6`, default voice) | PASS (`out.wav` valid, 3.28 s, 24 kHz mono s16le) |

RAW: `So hello there. I'd like to test the the voice control app today.` (Deepgram dropped "Um" and "uh" itself)
CLEAN: `Hello there. I'd like to test the voice control app today.`

## Timings (ms)

| Measure | Run 1 | Run 2 | Run 3 (Node 22 + tsx) |
|---|---|---|---|
| Deepgram first event (SpeechStarted), since stream start | 1539 | 1540 | 1527 |
| Deepgram final `EndOfTurn`, since stream start | 6817 | 6819 | 6880 |
| Deepgram final after the speech ended (speech is 6560 ms) | 257 | 259 | 320 |
| Deepgram connect | n/a | n/a | n/a |
| Clean-up session start (spawn + initialize) | 331 | 317 | 320 |
| Clean-up cold first call: first token / total | 980 / 1111 | 1940 / 2074 | 1151 / 1293 |
| Clean-up cold = start + first call | 1442 | 2391 | 1613 |
| Clean-up warm (5 calls, same session): median total | 1005 | 1206 | 1169 |
| Clean-up warm total min-max | 867-2855 | 946-1519 | 1017-1260 |
| Clean-up warm first-token median | 893 | 1096 | 1066 |
| Cartesia first audio chunk | 95 | 88 | 407 |
| Cartesia total synthesis (about 3.2 s of audio) | 502 | 494 | 773 |

Notes: STT is streamed at real-time pace (20 ms frames) plus 3 s of trailing silence, so "final since start" is
dominated by the 6.56 s of audio; the figure that matters is "after speech end" (about 260 ms). Deepgram connect time
is not exposed by `@pva/stt-deepgram` (the socket opens inside `transcribe`); first event includes connect and the
first speech. Cartesia was timed after a 1 s wait for its eager socket, as at app startup (a cold turn also waits for
the connect, up to `connectTimeoutMs`).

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
- `packages/protocol` also copied verbatim: `@pva/core` imports `@pva/protocol` (41 files).
- Names stay `@pva/*`.
- Root `pnpm-workspace.yaml`: only `packages/*` and a trimmed catalog (13 pinned entries). `onlyBuiltDependencies` dropped: pnpm only reports esbuild's ignored build script, which nothing here needs (vitest not run).
- `pnpm -r exec tsc -p tsconfig.json`: 2 errors, both in `packages/core/test` (`OffThread.test.ts`, `RiskLatency.test.ts`): `../../store-sqlite/test/latencyBound.ts` is a package that was not copied. Everything else type-checks. The script itself also type-checks with the base tsconfig flags.
- Vitest suites were not run.

## Notes for P1 and lanes D/E

API shapes used:
- STT: `layer({ apiKey: Redacted.make(key), model?: "flux-general-en", eotThreshold?, eagerEotThreshold?, eotTimeoutMs?, chunkMs? })` from `@pva/stt-deepgram`; also `make(options)` and `layerConfig` (env). Service `Stt` from `@pva/core`: `transcribe(Stream<Uint8Array, AudioError>) => Stream<SttEvent, SttError>`. Events: `SpeechStarted`, `Interim{text}`, `EagerEndOfTurn{text}`, `TurnResumed`, `EndOfTurn{text}`. Input is raw s16le 16 kHz mono; the package re-chunks to 80 ms. Every utterance ends with one `EndOfTurn` (empty text if nothing was recognised). Stop the stream yourself after the wanted `EndOfTurn` (`Stream.takeUntil`), else it runs until the audio ends.
- Clean-up: `loadClaudeSdk()` then `new ClaudeSession(sdk, { model, effort: "low", thinking: "off", claudePath: undefined, env: process.env, system, tools: [] }, Date.now)`; `await session.start(ms)` returns `LoginInfo`; per call `session.send(text, { message, died }, toolHandler)`, read `stream_event` text deltas and the final `result` (`subtype: "success"`, `result: string`), then call `session.endTurn()`; `session.kill(reason)` ends the process. The session keeps the whole conversation, so every call adds context (the five warm calls saw earlier dictations); start a fresh session or accept the growth. The narrower `makeClaudeAgent` needs a full `AgentTurnInput`.
- TTS: `layer({ apiKey: Redacted.make(key), model?, voice?, sampleRate? })` from `@pva/tts-cartesia`; also `layerConfig` (`CARTESIA_API_KEY`, `CARTESIA_MODEL`, `CARTESIA_VOICE`, `CARTESIA_SAMPLE_RATE`, ...). `Tts`: `sampleRate` (24000 default) and `synthesize(Stream<string>) => Stream<{ audio: Uint8Array, clause: number }>`; audio is s16le mono PCM.
- Env: `DEEPGRAM_API_KEY`, `CARTESIA_API_KEY`; optional `SMOKE_CLEAN_MODEL` (script only). `CLAUDE_CONFIG_DIR` is passed through the adapter's env allowlist.

Gotchas:
- Effect 4.1.4 (`Context.Service`, `Stream.callback`, `Stream.takeUntil`), TypeScript 7.0.2, `erasableSyntaxOnly` (no enums or parameter properties; use `import type`). Workspace packages export `.ts` sources; Node strips types for them because pnpm symlinks resolve outside `node_modules`.
- Type stripping needs Node >= 22.18 built with it. The distro Node 22.22.1 on this machine lacks it, so the root script uses `tsx` (4.23.15, root devDependency). In the app, electron-vite bundles the `.ts` sources, so this only matters for scripts.
- Claude Code login must be a subscription/OAuth login. An API-key login (`apiKeySource` other than `none`/`oauth`) is refused; do not set `ANTHROPIC_API_KEY`.
- Warm-session variance is high: one warm call took 2.9 s in run 1; the median is about 1.0-1.2 s. Cold start (about 0.3 s spawn) plus first call is 1.4-2.4 s. Open the session early in the app.
- Deepgram removes some fillers itself ("Um", "uh"), so the clean-up mostly handled the repeated "the the".
- Cartesia: first audio about 90 ms after the request when the socket is already open.
