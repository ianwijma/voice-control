# voice-control desktop

## Run

| Command | What |
| --- | --- |
| `pnpm start` | build, then open the app (settings window) |
| `pnpm start -- --toggle-stt` | from a 2nd shell: toggle the STT overlay (skips the build) |
| `pnpm start -- --toggle-tts` / `--stop` | same for TTS overlay / hide both |
| `pnpm task <name>` | build, run one dev task (see Dev tasks) |
| `pnpm dev` | electron-vite dev server (runs with `--ozone-platform=x11 --no-sandbox`) |

## Install the launcher

- `ln -s "$(pwd)/apps/desktop/bin/voice-control" ~/.local/bin/`
- `cp apps/desktop/resources/com.voicecontrol.VoiceControl.desktop ~/.local/share/applications/`
- Build first (`pnpm start`); the launcher needs `out/main/index.js`.

## Run flags (from spike S1)

| Session | Flags / setup |
| --- | --- |
| Wayland (GNOME) | `--ozone-platform=x11` (launcher adds it); GNOME custom shortcuts run `voice-control --toggle-stt` etc.; 2nd instance forwards the flag |
| X11 | default ozone; plain `globalShortcut` |
| Both | overlay windows: frameless, transparent, `focusable:false`, always on top (`screen-saver`), `showInactive()`, re-assert on top after 100 ms |

## Dev tasks

Run one lane's check without the full app flow (always builds first; runs beside a running app, no single-instance lock; settings window stays hidden):

- `pnpm task <name>` (root) or `pnpm --filter @voice-control/desktop task <name>`; also `--dev-task=<name>`.
- The app quits when the task finishes, unless the task returns `'keep-open'`. Unknown name: lists the available names, exit code 1.
- Tasks live in `src/main/dev/<name>.ts` (default export `DevTask`, see `dev/types.ts`). Current: `overlay-demo`, `platform`, `dictation`, `read-aloud`, `catalog`, `codex`, `bundle-check`.
- Lanes only add or edit their own `dev/*.ts`; never `package.json` or the lockfile.

## Bundling

- `@pva/*` export raw `.ts`, so the main build bundles them (`externalizeDeps.exclude` in `electron.vite.config.ts`).
- Third-party deps (`effect`, `ws`, `zod`, ...) stay external and resolve from `apps/desktop/node_modules`.
- Check: `pnpm task bundle-check`; `out/main` must not contain `from "@pva/`.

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
- Proper fixes, pending the user's choice:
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
