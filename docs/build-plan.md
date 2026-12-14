# Build plan: voice-control

Plan only. Binding inputs: `docs/decisions.md` (rows 1-23), `docs/wireframes/`, `docs/designs/01-glass/`.
Reuse source: `/home/ian/.t3/projects/personal-voice-assistance` at `origin/main`.

## Status board

Board: https://artifact.wijma.cloud/page/94nh2ohd (site id `94nh2ohd`, files in `docs/build-board/`).
Status lives on the board, not in this plan. How to change it: `docs/build-board/README.md`.

## 1. Framework and the spike gate

- **Electron** (row 20): runs the TS/Node speech packages directly in the main process.
- Native per platform is ruled out.
- The P0 spikes are the gate. Each has a pass/fail check (section 5).
- **If a gate spike fails** on a point Electron cannot work around: switch to **Tauri v2 + a Node helper process** (the provider packages run in the helper, UI and OS glue in Tauri). Phases stay the same; lanes C-F move into the helper.
- Platforms: macOS, Linux **X11 and Wayland**, GNOME first (row 22). Every Linux spike and lane C covers both.
- Text insertion: two modes in settings, **paste when done** (default) and **type as you go** (row 21).
- No open questions.

## 2. Feasibility: what is verified

This machine: Ubuntu, GNOME Shell 50.1, Wayland (checked locally). `wl-paste`, `ydotool`, `wtype` not installed. X11 = GNOME on Xorg session.

| Need | Wayland (GNOME 50) | X11 | macOS | Status |
| --- | --- | --- | --- | --- |
| Shortcut, press | `globalShortcut` via GlobalShortcuts portal; needs reverse-DNS `desktopName` + installed `.desktop`; consent dialog | `globalShortcut` (X key grab) | `globalShortcut` | Wayland: verified (Electron docs, GNOME 48 notes). X11, mac: assumed |
| Shortcut, key up | Portal has `Deactivated`, Electron exposes no release event | No release event | `uiohook-napi` can | Verified: no key-up in Electron. Hold-to-talk = after MVP |
| Fallback shortcut | GNOME custom shortcut runs `voice-control --toggle-stt` (single-instance) | Same | n/a | Assumed |
| Read selection | PRIMARY in Mutter; reading from an unfocused app unproven; fallback Ctrl+C via `ydotool` | `xclip -o -selection primary` | Cmd+C + clipboard restore, or `AXSelectedText` | Assumed |
| Paste | `wtype` fails on GNOME (verified); `ydotool key ctrl+v` (uinput) | `xdotool key ctrl+v` | `osascript` Cmd+V, Accessibility permission | Rest assumed |
| Type as you go | `ydotool type` (keymap-based, non-ASCII may break) | `xdotool type` (handles Unicode) | `osascript keystroke` | Assumed |
| Overlay on top, positioned | Not settable on Wayland (verified); `focusable:false` may keep it on top; XWayland restores both | `alwaysOnTop` + position | `alwaysOnTop` + `setVisibleOnAllWorkspaces` | Wayland: needs spike. Others: assumed |
| Transparent window | Electron on Wayland not checked | Needs a compositor (GNOME has one) | Works | Assumed |
| Catch | XWayland overlay + portal shortcuts may not mix in one process | | | Assumed: S1 decides |

Sources: electronjs.org/docs/latest/api/global-shortcut, electronjs.org/blog/tech-talk-wayland, flatpak.github.io/xdg-desktop-portal (GlobalShortcuts), gitlab.gnome.org/GNOME/mutter/-/issues/1974, discourse.gnome.org/t/31579, release.gnome.org/48/developers.

## 3. Technical decisions (mine)

| Topic | Decision | Why |
| --- | --- | --- |
| Build | `electron-vite`, pnpm workspace, TypeScript | One tool for main, preload and renderer with hot reload |
| UI | Vanilla TS, port `docs/designs/01-glass/` files almost 1:1 | The chosen style is already vanilla JS; React CatalogPicker is tied to the other app's context |
| Picker | Port the mock-up `Picker()` from `settings.js`; use `CatalogPicker.tsx` only as behaviour reference | Matches row 14 and the glass look without pulling in React + Tailwind |
| Provider code | Copy `packages/core`, `stt-deepgram`, `tts-cartesia` (later `tts-elevenlabs`, `stt-sherpa`, `tts-sherpa`) into `packages/` | They export TS source, no build step; a copy keeps the two repos independent |
| Audio format | PCM s16le mono, 16 kHz in, provider rate out (Cartesia 24 kHz) | Same as `packages/core/src/Services.ts` |
| Mic + playback | Renderer (`getUserMedia` + AudioWorklet; Web Audio playback) in the overlay windows | Cross-platform, gives the wave level for free |
| Clean-up | Claude Agent SDK `query()` from `agent-claude-code`, env `CLAUDE_CONFIG_DIR` = config folder, model Haiku 5.5, thinking off | Same SDK lists models for the picker (row 18) |
| Codex | Spawn `codex exec` with `CODEX_HOME` = config folder | No Codex code exists to reuse |
| Clean-up engines | One `CleanupEngine` interface (`clean`, `listModels`), one file per CLI | Claude and Codex lanes never touch the same file |
| Settings | JSON file in Electron `userData`; API keys via `safeStorage` | Settings, not queried data; no database needed |
| Paste mode | Save clipboard, set text, send paste key (`ydotool` Wayland, `xdotool` X11, `osascript` mac), restore clipboard | Works in every app; one keystroke, no keymap issues |
| Type mode | Type only **final** turn text (Deepgram Flux `EndOfTurn`), never interim text | Interim text changes; typing only finals means no backspacing |
| Type mode + clean-up | Clean-up runs per finished turn, then that turn is typed. Clean-up off = type the turn at once | Clean-up needs finished text; a turn is the smallest finished unit. Cost: ~1-2 s lag per turn, no fixes across turns |
| Session type | Detect at start via `XDG_SESSION_TYPE`; pick X11 or Wayland platform code | One build for both Linux sessions (row 22) |
| Run | From source (`pnpm start`) + a `.desktop` file; no installer in MVP | Personal use; the `.desktop` file is required for the portal anyway |
| Tests | Only: provider smoke script (P0-D) and one unit test for PCM framing | Silent audio bugs are the only thing a test finds faster than a manual try |

## 4. MVP cut

MVP per row 23.

| In MVP | After MVP (v1) |
| --- | --- |
| Linux GNOME, X11 and Wayland; then macOS check | macOS polish (permissions UX) |
| STT: Deepgram Flux `flux-general-en` | STT: local Parakeet v2 (sherpa) + model download |
| Clean-up: Claude (Haiku 5.5) and Codex, toggle + custom prompt | Hold-to-talk |
| Insert: paste when done (default) | Type as you go, **if** S2 type check fails (then lane V0, first after MVP) |
| Insert: type as you go, **if** S2 type check passes (small: lane C `typeText` + P3) | |
| TTS: Cartesia `sonic-3.6`, voice + speed | ElevenLabs, Piper/Kokoro + downloads, macOS system voice |
| Press-to-toggle dictation | |
| STT shortcut; TTS shortcut, again = pause, Esc = stop | Voice preview, test panels, Refresh |
| Both glass overlays with live wave + TTS progress | Favourites (rail star) |
| Settings: 4 sections, keys, shortcuts, colours, picker with live lists | Auto-register GNOME shortcut, installers (AppImage, dmg) |

## 5. Phases and lanes

```mermaid
flowchart LR
  subgraph P0[P0 Spikes - parallel]
    S1[S1 Linux overlay + shortcuts X11/Wayland]
    S2[S2 Linux selection + insert X11/Wayland]
    S3[S3 macOS check - on Mac]
    SD[S4 Provider smoke]
  end
  GATE{Gate: all pass?}
  TAURI[Fallback: Tauri + Node helper]
  P1[P1 Scaffold + contracts]
  subgraph P2[P2 Build - parallel]
    A[A Overlay UI]
    B[B Settings UI]
    C[C Platform]
    D[D Dictation + Claude clean-up]
    E[E Read-aloud pipeline]
    F[F Catalog + settings main]
    G[G Codex clean-up]
  end
  P3[P3 Wire-up = MVP]
  subgraph P4[P4 v1 - parallel]
    V0[Type as you go, if not in MVP]
    V2[ElevenLabs]
    V3[Local sherpa STT/TTS]
    V4[macOS voice]
    V5[Favourites]
    V6[Hold-to-talk]
  end
  S1 & S2 & SD --> GATE
  GATE -- yes --> P1
  GATE -- no --> TAURI --> P1
  S3 -.-> C
  P1 --> A & B & C & D & E & F & G
  A & B & C & D & E & F & G --> P3
  P3 --> V0 & V2 & V3 & V4 & V5 & V6
```

### Gate rule

- A spike **fails** only if its fail line below is true for Electron and no listed workaround fixes it.
- Any fail -> switch to Tauri v2 + Node helper before P1 (not native). Re-run only the failed spike in Tauri.
- S3 (macOS) can come late; a fail there is handled the same way, before macOS work in lane C.

### P0 Spikes (parallel, throwaway, each in `spikes/<name>/`)

Each Linux spike runs twice: GNOME Wayland session and GNOME on Xorg session. Result in `spikes/<name>/RESULT.md` with a works / fails table.

| Id | Goal | Owns | Pass | Fail |
| --- | --- | --- | --- | --- |
| S1 | Transparent frameless overlay that stays on top without taking focus + a global shortcut. Wayland: try (a) native + portal `globalShortcut` + `focusable:false`, (b) `--ozone-platform=x11` + GNOME custom shortcut calling `--toggle-stt`. X11: plain `globalShortcut` + `alwaysOnTop`. Also: Esc only while reading | `spikes/overlay-shortcut/` | On both sessions: shortcut fires while an editor has focus; pill shows on top, transparent, editor keeps focus; Esc works while reading (or a stop shortcut does) | On either session no option gives all of the above |
| S2 | Selected text + insert. Selection: `clipboard.readText('selection')`, `wl-paste --primary` / `xclip`, Ctrl+C fallback. Insert: paste (`ydotool` / `xdotool`) and type (`ydotool type` / `xdotool type`) into gedit, a browser, a terminal | `spikes/selection-insert/` | On both sessions: selection read in all 3 apps (any method) and paste works in all 3 | Selection or paste fails in any of the 3 apps on either session |
| S2 type check | Same spike, type mode | (in S2) | `type` puts "Héllo, wörld — ok" right in all 3 apps on both sessions | Wrong chars or dropped keys: type mode moves to V0 (not a gate fail) |
| S3 | S1 + S2 on macOS: `globalShortcut`, Cmd+C / Cmd+V and `keystroke` via `osascript`, overlay over a full-screen app | `spikes/macos/` | Same checks as S1 + S2 pass | Same as S1 / S2 fail. Needs the user's Mac, may lag |
| S4 | Copy `core`, `stt-deepgram`, `tts-cartesia`, `agent-claude-code` into `packages/`; script: wav -> Deepgram -> Claude clean-up -> Cartesia wav | `packages/*`, `scripts/smoke-providers.ts` | `pnpm smoke:providers fixtures/hello.wav` prints raw + cleaned text; `out.wav` plays | Packages do not run in Node/Electron main (would point to Tauri helper) |

### P1 Scaffold + contracts (one coder, serial, small)

Goal: empty app that every lane can fill without touching shared files.

- Root: `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`.
- `apps/desktop/` with `electron-vite`, three windows (STT overlay, TTS overlay, settings), tray icon to open settings, single-instance lock, `.desktop` file, run flags chosen by S1.
- `src/shared/contracts.ts`: all types below. Stubs for every lane file (they compile and do nothing).
- Done when: `pnpm start` opens settings, `pnpm start -- --toggle-stt` from a 2nd shell shows the STT overlay.

### Shared contracts (frozen after P1; change only via the architect)

Folder layout (lane in brackets):

```
apps/desktop/src/
  shared/contracts.ts        [P1]  types + IPC channel names
  main/index.ts              [P1, then P3]  bootstrap, windows, orchestration
  main/platform/             [C]   shortcuts, selection, insert: wayland.ts, x11.ts, mac.ts
  main/services/stt.ts       [D]   mic PCM in -> final turns + transcript
  main/services/cleanup-claude.ts [D]  Claude engine
  main/services/cleanup-codex.ts  [G]  Codex engine
  main/services/tts.ts       [E]   text -> PCM chunks, pause/stop
  main/services/catalog.ts   [F]   lists for the pickers
  main/services/settings.ts  [F]   load/save JSON, safeStorage keys
  preload/index.ts           [P1]  exposes typed IPC only
  renderer/ui/               [A]   glass.css, wave.ts (from overlays.js)
  renderer/overlay-stt/      [A]
  renderer/overlay-tts/      [A]
  renderer/audio/mic.ts      [D]   getUserMedia -> 16 kHz s16le chunks + level
  renderer/audio/player.ts   [E]   PCM chunks -> speakers + level + progress
  renderer/settings/         [B]
packages/                    [S4]  copied provider packages
```

Key types in `contracts.ts`:

| Name | Shape (short) |
| --- | --- |
| `Settings` | `stt {provider, model, shortcut, mode, insertMode: 'paste'\|'type', accent}`, `cleanup {enabled, fillers, backtrack, prompt}`, `tts {provider, model, voice, speed, shortcut, accent}`, `ai {cli, model, reasoning, configDir.claude, configDir.codex}` + `DEFAULT_SETTINGS` (`insertMode: 'paste'`) |
| `SttOverlayState` | `{state: 'hidden'\|'listening'\|'processing'\|'done'\|'error', level, message?}` |
| `TtsOverlayState` | `{state: 'hidden'\|'speaking'\|'paused'\|'finished'\|'error', level, progress}` |
| `Platform` | `registerShortcut(id, accel, onPress)`, `readSelection(): Promise<string>`, `pasteText(text)`, `typeText(text)` (all async) |
| `SttService` | `start(): Session`; `Session.push(pcm)`, `Session.onTurn(cb(finalText))`, `Session.finish(): Promise<string>` |
| `CleanupEngine` | `clean(text, opts): Promise<string>`, `listModels(configDir): Promise<CatalogItem[]>`, `detect(configDir): Promise<boolean>` |
| `TtsService` | `speak(text, opts): AsyncIterable<Pcm>`; `cancel()` |
| `CatalogItem` | `{provider, id, name, meta?, needsKey?, downloaded?}` |
| IPC channels | `stt:state`, `stt:pcm`, `tts:state`, `tts:pcm`, `tts:control`, `settings:get`, `settings:set`, `catalog:list`, `keys:set` |

### P2 Build (7 parallel coder lanes, no shared files)

| Lane | Goal | Owns | Inputs | Done when |
| --- | --- | --- | --- | --- |
| A Overlay UI | Port glass pill + wave + states; drive from `*:state` IPC; drag to move | `renderer/ui/`, `renderer/overlay-*` | `overlays.js`, `glass.css`, `stt-overlay.wf`, `tts-overlay.wf` | Dev menu "demo states" cycles all states on both pills; looks like `preview.png` |
| B Settings UI | Port 4-section sidebar, picker, key chips, shortcut recorder, colour pickers, clean-up toggles; read/write via IPC | `renderer/settings/` | `settings.js`, `settings-*.wf` | Change each field, restart app, value is kept |
| C Platform | Shortcut, read selection, paste, type; Wayland + X11 + mac paths per S1/S2/S3; pick by `XDG_SESSION_TYPE` | `main/platform/` | Spike `RESULT.md` files | Dev script, on Wayland **and** X11: shortcut logs; selected text in gedit logs; "hello" pastes (and types, if S2 type passed) into gedit + terminal |
| D Dictation | Mic capture, Deepgram stream with `onTurn` finals, Claude engine | `renderer/audio/mic.ts`, `main/services/stt.ts`, `cleanup-claude.ts` | S4 smoke script, rows 6, 8, 15 | Dev command: speak 5 s -> turns, raw + cleaned text logged; level moves |
| G Codex | Codex engine: `codex exec` with `CODEX_HOME`, model list, reasoning levels incl. None, detect CLI | `main/services/cleanup-codex.ts` | rows 8, 11, 15, 18; `codex --help` | Dev command cleans a sample sentence with Codex and prints its model list |
| E Read-aloud | Cartesia stream, playback with pause/resume/stop, progress | `renderer/audio/player.ts`, `main/services/tts.ts` | S4 smoke script, rows 1, 7, 16 | Dev command reads a paragraph; pause/resume/stop work; progress reaches 1 |
| F Catalog + store | Settings JSON + keys; lists: Deepgram models (static), Cartesia models + voices (API), AI models via each engine's `listModels` | `main/services/catalog.ts`, `settings.ts` | rows 13, 14, 16, 18 | Dev command prints each list with a real key |

### P3 Wire-up (one coder, serial) = MVP

- `main/index.ts`, paste mode: STT shortcut -> listening -> mic -> stop -> processing -> clean-up (Claude or Codex, if on) -> paste -> done -> hide.
- Type mode (if in MVP): each `onTurn` final -> clean-up (if on) -> `typeText`; turns queue in order; stop -> done.
- TTS shortcut -> read selection -> speaking; again -> pause/resume; Esc -> stop (method from S1).
- Settings changes apply live (shortcuts re-register, colours update).
- Done when (manual smoke, 5 min, on Wayland and X11): dictate into gedit, browser and terminal with Claude, then Codex; read a paragraph aloud with pause and Esc; change voice and accent colour and see it.

### P4 v1 (parallel lanes after MVP)

| Lane | Goal | Owns | Done when |
| --- | --- | --- | --- |
| V0 Type as you go | Only if S2 type check failed: per-turn typing via another method (e.g. paste per turn) | `main/platform/`, type branch in `main/index.ts` | Turns appear while speaking in gedit + terminal |
| V2 ElevenLabs | Copy `tts-elevenlabs`, add to catalog + tts | `packages/tts-elevenlabs`, small hooks in tts/catalog | Reads aloud with an ElevenLabs voice |
| V3 Local sherpa | Parakeet v2 STT, Piper/Kokoro TTS, downloads with progress + cancel; rebuild `sherpa-onnx-node` for Electron | `packages/stt-sherpa`, `tts-sherpa`, `main/services/downloads.ts` | Dictation and read-aloud work offline |
| V4 macOS voice | `say` / AVSpeechSynthesizer provider, Mac only (row 10) | `main/services/tts-macos.ts` | Mac reads aloud with system voice |
| V5 Favourites | Star in picker rail | `renderer/settings/picker*` | Starred items show under Favourites |
| V6 Hold-to-talk | Key-up: Wayland portal `Deactivated` via helper or evdev; X11 + mac via `uiohook-napi` | `main/platform/hold.ts` | Hold mode works on GNOME (both sessions) |

Also later: voice preview and test panels, auto-register GNOME custom shortcut, installers.

## 6. Risks

| Risk | Plan |
| --- | --- |
| Overlay can not stay on top on GNOME Wayland | S1 option (b): run under XWayland, shortcut via GNOME custom keybinding |
| Selected text unreadable when app is unfocused | S2: Ctrl+C via `ydotool` / `xdotool` + clipboard restore |
| `ydotool type` garbles non-ASCII | S2 type check; else type mode moves to V0 |
| A gate spike fails | Switch to Tauri v2 + Node helper before P1 |
| Claude CLI start-up makes clean-up slow (seconds) | Keep one warm SDK session; measure in S4 |
| `sherpa-onnx-node` native build in Electron | Kept out of MVP (V3) |
