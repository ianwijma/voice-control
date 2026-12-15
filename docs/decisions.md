# Decisions

Append only. Confirmed by the user.

| # | Date | Decision | Written into |
| --- | --- | --- | --- |
| 1 | 2026-12-14 | Text-to-speech: pressing the shortcut again pauses or resumes. Escape stops. | `docs/wireframes/tts-overlay.*` |
| 2 | 2026-12-14 | Dictation mode is a setting with hold-to-talk and press-to-toggle. Default is press-to-toggle. | `docs/wireframes/settings-1-stt.*` |
| 3 | 2026-12-14 | Overlay accent colours are configurable. Defaults: blue for speech-to-text, amber for text-to-speech. | `docs/wireframes/settings-1-stt.*`, `docs/wireframes/settings-3-tts.*` |
| 4 | 2026-12-14 | Settings is a sidebar with four sections: Speech-to-text, Text clean-up, Text-to-speech, AI model. | `docs/wireframes/settings-*.png` |
| 5 | 2026-12-14 | AI model section has a config folder field for the local CLI, because the user runs two Claude instances with separate config folders. (Lead's reading of a dictated answer.) | `docs/wireframes/settings-4-ai-model.*` |
| 6 | 2026-12-14 | Speech-to-text providers: Deepgram Flux (hosted, `flux-general-en`) and local sherpa-onnx Parakeet v2. Same as `/home/ian/.t3/projects/personal-voice-assistance`. | `docs/wireframes/settings-1-stt.*` |
| 7 | 2026-12-14 | Text-to-speech providers: Cartesia (hosted, `sonic-3.6`), local Piper/Kokoro via sherpa, and ElevenLabs. ElevenLabs is new work, not in the assistant project. | `docs/wireframes/settings-3-tts.*` |
| 9 | 2026-12-14 | The app must work on both macOS and Linux. | `docs/decisions.md` only (no plan or spec doc yet) |
| 10 | 2026-12-14 | On macOS the built-in system voice is offered as a text-to-speech provider (Mac only). Feasible: macOS exposes it to apps (AVSpeechSynthesizer / `say`). | `docs/wireframes/settings-3-tts.*` |
| 11 | 2026-12-14 | AI model: after choosing Claude or Codex you get one dropdown with that CLI's models and pick your own. Default is the fastest in each list (Claude: Haiku 5.5; Codex: the smallest, fastest model the CLI offers). | `docs/wireframes/settings-4-ai-model.*` |
| 12 | 2026-12-14 | AI model: a reasoning level dropdown for both Claude and Codex. Default is the lowest level; users can raise it. | `docs/wireframes/settings-4-ai-model.*` |
| 13 | 2026-12-14 | Hosted text-to-speech (Cartesia, ElevenLabs): model and voice are dropdowns filled from the account after the API key is entered. | `docs/wireframes/settings-3-tts.*` |
| 14 | 2026-12-14 | Provider, model and voice are chosen in one all-in-one picker (rail of providers, searchable list, side panel), modelled on `CatalogPicker` / `VoicePicker` in `/home/ian/.t3/projects/personal-voice-assistance` (`apps/web/src/components/pickers/CatalogPicker.tsx` on `main`). Used on all three screens: speech-to-text, text-to-speech and AI model. Replaces the separate dropdowns of rows 11 and 13. | `docs/wireframes/settings-1-stt*`, `settings-3-tts*`, `settings-4-ai-model*` |
| 15 | 2026-12-14 | Reasoning level has a "None" option (reasoning off) for models that support it, for maximum speed. Default is the lowest available, so None where supported. (Default-is-None is the lead's reading of "as low as possible".) Refines row 12. | `docs/wireframes/settings-4-ai-model-picker.*` |
| 16 | 2026-12-14 | The speech model of a hosted text-to-speech provider (for example Cartesia `sonic-3.6`) is a dropdown inside the picker, for the selected provider. | `docs/wireframes/settings-3-tts-picker.*` |
| 17 | 2026-12-14 | Correction to row 7: ElevenLabs is already built in the assistant project (`main`), so it is not new work. | - |
| 18 | 2026-12-14 | AI model: the config folder (and CLI detected status) sits on the settings page, outside the picker. The picker uses the local CLI with that config folder to load the models it lists. | `docs/wireframes/settings-4-ai-model*` |
| 19 | 2026-12-14 | Visual style: of the ten explorations in `docs/designs/`, only "01 glass" (frosted dark glass pill, thin rounded bars) is kept and refined. The other nine are dropped as directions. | `docs/designs/01-glass/` |
| 20 | 2026-12-14 | App framework: one code base for macOS and Linux, native per platform is ruled out. The user left the pick to "whichever suits the project best" (leaning Tauri, fine with Electron). Lead's pick: Electron, because it runs the existing TypeScript speech packages directly. The P0 spikes must prove it works well; if they fail, switch to Tauri. | `docs/build-plan.md` |
| 21 | 2026-12-14 | Text insertion has two modes, chosen in settings: paste when done (default, quickest) and type as you go. | `docs/build-plan.md` |
| 22 | 2026-12-14 | Linux must work on both X11 and Wayland. The user runs GNOME today and may move between Ubuntu and Debian, so GNOME is the first test target. | `docs/build-plan.md` |
| 23 | 2026-12-14 | MVP cut: Deepgram for speech-to-text, Claude Haiku 5.5 and Codex for clean-up, Cartesia for text-to-speech, press-to-toggle. Local models, ElevenLabs, macOS system voice and hold-to-talk follow after the MVP. | `docs/build-plan.md` |
| 8 | 2026-12-14 | AI models for text clean-up: Claude and Codex, both through the local CLI/subscription, both in the first version. Default Claude model is Haiku 5.5. Codex is new work, not in the assistant project. | `docs/wireframes/settings-4-ai-model.*` |
| 24 | 2026-12-14 | P0 gate: P1 starts on the Wayland results of S1 and S2. The dev machine (GNOME 50) has no Xorg session; the X11 paths are checked later in a GNOME 48 Xorg VM (Debian 13), before lane C's X11 part counts as done. | `spikes/*/RESULT.md` |
| 25 | 2026-12-14 | Key sending on GNOME Wayland uses Mutter's private D-Bus API `org.gnome.Mutter.RemoteDesktop` (paste key: Shift+Insert). The RemoteDesktop portal is the fallback if that API breaks. `ydotool` is not used. | `spikes/selection-insert/RESULT.md` |
| 26 | 2026-12-14 | Stopping read-aloud is Esc only. No separate stop shortcut in settings; the short Esc start race on Wayland is accepted. The `stopShortcut` field in the contract stays unused and is not shown in the settings UI. | `docs/decisions.md` |
| 27 | 2026-12-14 | Chromium sandbox on Ubuntu is fixed with an AppArmor profile for the app (needs sudo, set up at install time). Dev runs may fall back to `--no-sandbox` until then. | `apps/desktop/README.md` |
| 28 | 2026-12-14 | Lane C talks to Mutter RemoteDesktop through a Node D-Bus library inside the main process. No Python helper, no `gdbus` CLI. | `docs/decisions.md` |
| 29 | 2026-12-14 | A click on the read-aloud pill does nothing. Pause and resume happen only through the shortcut; the pill only reacts to dragging. Lane A's click-to-pause is removed in the P3 wire-up. | `docs/decisions.md` |
| 30 | 2026-12-14 | The error state of both pills is the red "!" as built by lane A. No separate design round. | `docs/designs/01-glass/lane-a-comparison.png` |
| 31 | 2026-12-14 | On Linux without a keyring, API keys are still stored (weak `basic_text` encryption), and settings shows a warning that they are weakly protected on this machine. Added in the P3 wire-up. | `docs/decisions.md` |
| 32 | 2026-12-14 | Settings shows "Hold to talk" and "Type as you go" disabled with a "coming later" hint until they are built (V6, V0). | `apps/desktop/src/renderer/settings/` |
| 33 | 2026-12-14 | Codex clean-up uses the normal Codex login and home. The global `AGENTS.md` still reaches the model; the clean-up prompt tells it to ignore it. No isolated `CODEX_HOME`. | `apps/desktop/src/main/services/cleanup-codex.ts` |
| 34 | 2026-12-14 | Codex reasoning "None" stays as built: listed per model only after one successful run, so the first run uses Low. No hardcoded list, no probing. | `apps/desktop/src/main/services/cleanup-codex.ts` |
| 35 | 2026-12-14 | Codex reasoning levels `max` and `ultra` are left out of settings. No contract change. | `docs/decisions.md` |
| 36 | 2026-12-14 | Default Codex model for clean-up is `gpt-6-luna`. | `apps/desktop/src/main/services/cleanup-codex.ts` |
| 37 | 2026-12-14 | Default dictation shortcut is Ctrl+Shift+A (Ctrl+Alt+D clashes with GNOME's show-desktop). | `apps/desktop/src/shared/contracts.ts` |
| 38 | 2026-12-14 | When AI clean-up fails, the raw transcript is still inserted and the pill briefly shows the error state, so the user knows it was not cleaned. | `apps/desktop/src/main/index.ts` |
| 39 | 2026-12-14 | In type-as-you-go mode a failed clean-up of one sentence inserts the raw sentence; the error is shown once, at the end of the dictation. | `apps/desktop/src/main/orchestrator.ts` |
| 40 | 2026-12-14 | An empty clean-up result is trusted: nothing is inserted and it is not an error (for example when only filler words were spoken). Narrows row 38, which stays for real failures (CLI error, timeout). | `apps/desktop/src/main/orchestrator.ts` |
| 41 | 2026-12-14 | When hold-to-talk cannot register its shortcut, dictation falls back to press-to-toggle and settings shows a note that hold is not active and why. | `apps/desktop/src/renderer/settings/` |
| 42 | 2026-12-14 | Hold-to-talk has no maximum hold time, also on X11 and macOS. | `docs/decisions.md` |
| 43 | 2026-12-14 | Local read-aloud offers all 62 voice presets (26 Piper, 36 Kokoro), downloaded on demand. | `packages/tts-sherpa` |
| 44 | 2026-12-14 | When there is no network, AI clean-up is skipped: the raw text is inserted right away and the pill shows the error state. No 20 s timeout wait. | `apps/desktop/src/main/orchestrator.ts` |
| 45 | 2026-12-14 | Releases follow the pr-reviewer process: a manual "Release" GitHub Action on `main` with dry run on by default (plan and checks, version bump + tag `vX.Y.Z`, package, GitHub release with generated notes and `SHA256SUMS`). The first release is `v0.1.0`. | `.github/workflows/release.yml` |
| 46 | 2026-12-14 | Release targets: Linux x64 and macOS (unsigned, untested until the Mac checks are done). | `.github/workflows/release.yml` |
| 47 | 2026-12-14 | Linux ships as `.deb` (installs the AppArmor sandbox profile of row 27 and the `.desktop` file) and as AppImage. | `apps/desktop/` |
| 48 | 2026-12-15 | Esc cancels a dictation: nothing more is inserted (type-as-you-go keeps the sentences already typed). After 15 s of dictation the first Esc only shows "Press Esc again to stop dictating"; a second Esc within 3 s cancels. Esc is bound only while dictating or reading; while dictating it cancels the dictation, not the read. Narrows row 26. | `apps/desktop/src/main/orchestrator.ts` |
