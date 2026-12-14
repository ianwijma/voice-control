# voice-control desktop

## Run

| Command | What |
| --- | --- |
| `pnpm start` | build, then open the app (settings window) |
| `pnpm start -- --toggle-stt` | from a 2nd shell: toggle the STT overlay (skips the build) |
| `pnpm start -- --toggle-tts` / `--stop` | same for TTS overlay / hide both |
| `pnpm start -- --hidden` | open the app in the tray only, no settings window (what "Start at login" runs) |
| `pnpm task <name>` | build, run one dev task (see Dev tasks) |
| `pnpm dev` | electron-vite dev server (runs with `--ozone-platform=x11 --no-sandbox`) |

## Install the launcher

- `ln -s "$(pwd)/apps/desktop/bin/voice-control" ~/.local/bin/`
- `cp apps/desktop/resources/com.voicecontrol.VoiceControl.desktop ~/.local/share/applications/`
- Build first (`pnpm start`); the launcher needs `out/main/index.js`.
- The `.deb` installs all of this for you: `voice-control` on PATH and the `.desktop` file. The AppImage does not put anything on PATH (symlink it, see the root README, Install). See `docs/releasing.md`. Packaged builds have no shell launcher: on a Wayland session the app restarts itself once with `--ozone-platform=x11` (`src/main/platform/ozone.ts`). Not when run from an extracted AppImage (`--appimage-extract-and-run`): pass `--ozone-platform=x11` yourself.
- Local package build: `pnpm --filter @voice-control/desktop dist` (output in `apps/desktop/dist`, config in `electron-builder.yml`).

## Run flags (from spike S1)

| Session | Flags / setup |
| --- | --- |
| Wayland (GNOME) | `--ozone-platform=x11` (launcher adds it); GNOME custom shortcuts run `voice-control --toggle-stt` etc.; 2nd instance forwards the flag |
| X11 | default ozone; plain `globalShortcut` |
| Both | overlay windows: frameless, transparent, `focusable:false`, always on top (`screen-saver`), `showInactive()`, re-assert on top after 100 ms |

## Dev tasks

Run one lane's check without the full app flow (always builds first; runs beside a running app, no single-instance lock unless `--dev-lock`; settings window stays hidden):

- `pnpm task <name>` (root) or `pnpm --filter @voice-control/desktop task <name>`; also `--dev-task=<name>`.
- The app quits when the task finishes, unless the task returns `'keep-open'`. Unknown name: lists the available names, exit code 1.
- Tasks live in `src/main/dev/<name>.ts` (default export `DevTask`, see `dev/types.ts`). Current: `overlay-demo`, `platform`, `dictation`, `read-aloud`, `catalog`, `codex`, `flow`, `bundle-check`.
- `flow`: the real orchestrator with a fake platform (inserts are logged as `FLOW insert ...`, no key, paste or GNOME shortcut is ever sent). Use temp `VC_SETTINGS_DIR` and `--user-data-dir`: `VC_SETTINGS_DIR=<tmp> pnpm task flow --user-data-dir=<tmp2> --use-fake-device-for-media-stream --use-file-for-fake-audio-capture=<ABS>/fixtures/hello.wav%noloop --seconds 8 [--stub-cleanup empty|fail|echo] [--hold-fail "<msg>"] [--probe "<text>"] [--shot <png>]`.
- Lanes only add or edit their own `dev/*.ts`; never `package.json` or the lockfile.
- `--dev-lock` (e.g. `pnpm task platform --dev-lock`): the task takes the single-instance lock, so a GNOME shortcut's `voice-control --toggle-stt` reaches it and is emitted on the command bus (`onCommand` from `main/commands.ts`). Quit the real app first. In task mode main registers no command handlers of its own.

## Commands and shortcuts (single dispatch path)

- All commands go through the bus in `main/commands.ts`. Emitters: second-instance flags, first-instance argv, and the `onPress` main passes to `platform.registerShortcut` (always `() => emitCommand(cmd)`).
- Only main (or a dev task) subscribes. Platform code never subscribes.
- X11/mac: the key grab calls `onPress`. Wayland: `registerShortcut` only writes the GNOME binding that runs `voice-control --<cmd>`; it never calls `onPress`.
- Shortcut recorder: settings calls `shortcuts:pause` (true while recording, false after) so an already-bound combo can be recorded; main calls `platform.pauseShortcuts`.

## Insert modes (dictation)

- Paste (default): the finished transcript is cleaned (if enabled) and pasted once when dictation stops.
- Type as you go (`stt.insertMode: 'type'`): each final turn is inserted while speaking via clipboard + paste key (`platform.pasteKey`, `main/platform/turn-typer.ts`); key typing drops non-ASCII on GNOME Wayland. The user's clipboard text is restored at the end (a mid-dictation copy is kept instead). Details: `src/main/platform/README.md`.
- Clean-up failure in either mode: the raw text is still inserted and the pill shows `Not cleaned up: <reason>` briefly. In type mode it shows when dictation ends, not mid-dictation (a non-listening pill state would stop the mic).

## Audio worklets

- Overlay CSP is `default-src 'self'`: `blob:`/`data:` worklets are blocked. Ship each AudioWorklet (mic, player) as its own file and load it via a Vite URL import (`./x-worklet.ts?worker&url`). Do not relax the CSP.

## Bundling

- `@pva/*` export raw `.ts`, so the main build bundles them (`externalizeDeps.exclude` in `electron.vite.config.ts`).
- Third-party deps (`effect`, `ws`, `zod`, ...) stay external and resolve from `apps/desktop/node_modules`.
- Check: `pnpm task bundle-check`; `out/main` must not contain `from "@pva/`.

## Local speech (sherpa-onnx, offline)

Provider `sherpa` in Settings: Parakeet v2 for dictation, Piper and Kokoro voices for read-aloud. No key, no network once the model is downloaded.

- Models: `<userData>/models/stt` and `<userData>/models/tts` (downloaded from Settings). Never in the repo.
- Dev/test env overrides: `VC_MODELS_DIR` (models root, holds `stt/` and `tts/`), `VC_SETTINGS_DIR` (settings store dir).
- Engines load once and stay warm: the STT recogniser (worker thread) on first dictation, the TTS engine (child process) per voice and speed. Logs: `[stt] sherpa model-load ms=`, `[stt] sherpa final ms_after_end=`, `[tts] sherpa model-load ms=`, `[tts] sherpa first-audio ms=`.
- Offline: clean-up needs the network, so when `net.isOnline()` is false the orchestrator skips it (no engine call, no warm-up) and inserts the raw text; the pill shows "Not cleaned up: offline".
- Not downloaded: the pill shows "local model not downloaded" (same path as a missing key).
- Native files to ship (linux-x64), next to the app, outside the asar (`asarUnpack`):
  - `sherpa-onnx-node` 2.0.4 (STT, Kokoro): `sherpa-onnx-linux-x64/sherpa-onnx.node`, `libsherpa-onnx-c-api.so`, `libonnxruntime.so`.
  - `sherpa-onnx-node-v1` (alias of 1.13.8, Piper needs its espeak): `sherpa-onnx.node`, `libsherpa-onnx-c-api.so`, `libsherpa-onnx-cxx-api.so`, `libonnxruntime.so` from its own `sherpa-onnx-linux-x64`.
  - asarUnpack globs: `**/node_modules/sherpa-onnx-*/**` (covers the JS wrappers, the `.node` and the `.so` files of both versions).
- Bundled `.mjs` helpers: the `copy-sherpa-helpers` plugin in `electron.vite.config.ts` copies `worker.mjs`, `agc.mjs`, `decodeQueue.mjs`, `recognizerCore.mjs`, `turnAudio.mjs` (STT) and `engine-host.mjs` (TTS) next to `out/main/index.js`. They are started by `new URL('./x.mjs', import.meta.url)`, so they must stay beside the bundle (and be unpacked from the asar when packaged).
- Proof (offline): `unshare -rn` plus `pnpm task dictation ...` / `pnpm task read-aloud` with `VC_SETTINGS_DIR` (providers sherpa) and `VC_MODELS_DIR`; see `docs/mvp-smoke.md` for what still needs ears.

## Sandbox

- Ubuntu 24.04+ restricts unprivileged user namespaces. A process started by GNOME (shortcut) aborts on the SUID sandbox check, so the launcher may add `--no-sandbox`.
- Under `--no-sandbox` the Chromium OS sandbox is off for ALL processes, renderers included.
- `sandbox: true` in webPreferences then only keeps the renderer's JS API surface small (no Node in preload). `contextIsolation` keeps page code apart from the preload.
- The launcher (Linux, `VC_FORCE_SANDBOX` unset) keeps the sandbox on if ANY of these holds:
  - (a) `chrome-sandbox` next to the electron binary is root-owned, mode `4755`.
  - (b) `/proc/sys/kernel/apparmor_restrict_unprivileged_userns` is missing or `0`, and `unshare -Ur true` works (e.g. Debian 13).
  - (c) a file in `/etc/apparmor.d/` grants `userns` and mentions the electron binary path.
  - Otherwise it adds `--no-sandbox` and prints a note to stderr.
- Env vars: `VC_FORCE_SANDBOX=1` never adds `--no-sandbox`; `VC_NO_SANDBOX=1` always adds it.
- The release `.deb` is the fix on Ubuntu: it installs `resources/apparmor-profile` to `/etc/apparmor.d/voice-control` (grants `userns` to `/opt/voice-control/voice-control`), so the sandbox stays on. The AppImage cannot install it.
- Other fixes:
  - an AppArmor profile (as `.deb` Electron apps ship), or
  - `sudo chown root:root chrome-sandbox && sudo chmod 4755 chrome-sandbox`.

## Platform lifecycle

- `platform.init()` runs once on ready, before any shortcut is registered (Wayland: removes a stale bare-Escape binding left by a crash).
- `platform.dispose()` runs on quit and on SIGTERM/SIGINT (3 s timeout); it removes every binding the app added.
- On Wayland the `esc` and `stop` shortcut ids both map to `voice-control --stop`.

## File ownership

| Path | Lane |
| --- | --- |
| `src/shared/contracts.ts` | P1 (frozen; architect only) |
| `src/main/index.ts` | P1, then P3 |
| `src/main/commands.ts` | P1 (command bus, CLI flag parsing) |
| `src/main/services/index.ts` | P1 (`createServices()`) |
| `src/main/dev/types.ts`, `dev/bundle-check.ts` | P1 |
| `src/main/dev/overlay-demo.ts` | A |
| `src/main/dev/platform.ts` | C |
| `src/main/dev/dictation.ts` | D |
| `src/main/dev/read-aloud.ts` | E |
| `src/main/dev/catalog.ts` | F |
| `src/main/dev/codex.ts` | G |
| `src/main/platform/index.ts` | C (picks wayland / x11 / mac) |
| `src/main/platform/{wayland,x11,mac}.ts` (incl. `init` / `dispose`) | C |
| `src/main/services/stt.ts`, `cleanup-claude.ts` | D |
| `src/main/services/cleanup-codex.ts` | G |
| `src/main/services/tts.ts` | E |
| `src/main/services/catalog.ts`, `settings.ts` (incl. `keys:status`) | F |
| `src/preload/index.ts` | P1 |
| `src/renderer/env.d.ts` | P1 |
| `src/renderer/boot/` | P1 (`types.ts`: frozen mic / player / UI interfaces; `stt-overlay.ts`, `tts-overlay.ts`) |
| `src/renderer/ui/` (`glass.css`, `wave.ts`), `overlay-stt/ui.ts`, `overlay-tts/ui.ts` | A (the `index.html` script tag stays pointing at boot) |
| `src/renderer/settings/` | B |
| `src/renderer/audio/mic.ts` | D (implements `StartMic`) |
| `src/renderer/audio/player.ts` | E (implements `CreatePlayer`) |

Level source: overlay-local (mic / player report level and progress inside the overlay renderer), never from main.

## Invoke channels (settings window)

`settings:get`, `settings:set`, `catalog:list`, `keys:set`, `keys:status`, plus:

- `ai:detect` (`AiDetectRequest` -> boolean): runs `engines[cli].detect(configDir)`.
- `cleanup:test` (`CleanupTestRequest` -> string): cleans the text with the saved AI + clean-up settings.
- `dialog:pick-folder` (`PickFolderRequest` -> path or null): native folder dialog.
- `shortcuts:pause` (boolean -> void): shortcut recorder; main calls `platform.pauseShortcuts`.

## Contract additions beyond the plan

The plan's "Shared contracts" table, plus (all in `src/shared/contracts.ts` unless noted):

- IPC: `keys:status`, `settings:changed` (main -> all windows), `stt:mic` (`SttMicEvent`; 'stopped' after the last pcm), `tts:playback` (`TtsPlaybackEvent`: real playback end + progress), `ai:detect`, `cleanup:test`, `dialog:pick-folder`, `shortcuts:pause`.
- Typed IPC maps `MainToRenderer` / `RendererToMain` / `InvokeChannels`, `VcApi` (`window.vc`), per-window `WINDOW_SCOPES` + `WINDOW_ARG_PREFIX`.
- `tts:pcm` payload `TtsPcmChunk {pcm, sampleRate, end}`; `TtsService.speak` returns `TtsStream` (with `sampleRate`).
- `CommandId` + `COMMAND_FLAGS`; `ShortcutId` adds `'esc'` (separate from fallback `'stop'`); `Settings.tts.stopShortcut` ('' = none).
- `Platform.init()` / `dispose()` / `unregisterShortcut()` / `pauseShortcuts()`; single dispatch path via the command bus.
- `ReasoningLevel` adds `minimal`/`xhigh`; `REASONING_ORDER`; per-model `CatalogItem.reasoningLevels`.
- `SttOptions`, `TtsOptions`, `CleanupOptions`; `SttSession.onError` / `cancel()`; `signal?: AbortSignal` on clean-up and TTS options.
- `SettingsStore`, `CatalogService`, `CatalogQuery` (`kind`, `provider`, `model`, `refresh`).
- `Pcm = Uint8Array`, `MIC_SAMPLE_RATE`; `TtsOverlayState.message?`.
- Level/progress are overlay-local (mic/player); `level`/`progress` from main are always 0.
- `renderer/boot/types.ts` (frozen too): mic (`StartMic`), player (`CreatePlayer`), UI (`MountSttOverlay` / `MountTtsOverlay`) interfaces; `renderer/boot/*-overlay.ts` hold the glue.
- Interpretations: provider unions include v1 ids; defaults from the mock-up (Ctrl+Shift+A / Ctrl+Alt+S, #5ea8ff / #ffb340), clean-up on, Claude Haiku 5.5 with reasoning 'none'; '' folder/voice = default; app id `com.voicecontrol.VoiceControl`.
- Not yet covered (v1): STT test in settings, voice preview, favourites, model downloads, hold-to-talk.
