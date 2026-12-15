# S3 result: macOS (S1 + S2 on a Mac)

Machine: macOS 26.7.3 (Darwin 25.6), Apple silicon (arm64), Electron 45.7.0. Run on 2026-12-15 from an agent sandbox:
`osascript`, `open` and permission prompts are not available there, so every check that needs a real key press,
a permission grant or a human eye is in [`MANUAL-CHECKS.md`](MANUAL-CHECKS.md). The verdict stays **open** until those checks are done.

## Scripted (observed)

| Check | Result | How |
| --- | --- | --- |
| Typecheck, desktop tests, `electron-vite build` | pass | `pnpm typecheck`, `pnpm test`, `electron-vite build` |
| `globalShortcut.register` (`Control+Alt+Space`, `CommandOrControl+Shift+Space`, `Control+Alt+Shift+F12`, `Escape`) | pass: registered, `isRegistered` true, unregistered clean. No permission needed | `probe.cjs` |
| Clipboard text round trip (`Héllo, wörld — ok`), old text restored | pass. Note: in Electron 45 `clipboard.readText()` returns a Promise; the app code already awaits it | `probe.cjs` |
| `uiohook-napi` 1.5.5 loads in Electron (darwin-arm64 prebuild), key codes as expected (Meta 3675, MetaRight 3676) | pass | `probe.cjs` |
| `uIOhook.start()` without Accessibility | not run (it shows the Accessibility prompt). From the source (`libuiohook/src/darwin/input_hook.c:1272`), it prompts and then throws `UIOHOOK_ERROR_AXAPI_DISABLED`. `hold-uiohook.ts` catches that and falls back to toggle (decision 41) | source read; manual check H1 |
| Overlay panel: `type:'panel'`, `alwaysOnTop 'screen-saver'`, `visibleOnFullScreen`, `showInactive` | pass: on top, on all workspaces, visible, **not focused** | `probe.cjs` |
| Overlay pills render (all STT + TTS states) | pass (capturePage PNGs; desktop transparency not seen by an eye) | `pnpm task overlay-demo` with `VC_DEMO_CAPTURE` |
| Real app starts (`bin/start`, temp settings + user data): both default shortcuts register (`Ctrl+Shift+A`, `Ctrl+Alt+S`), no errors | pass | `VC_SETTINGS_DIR=<tmp> apps/desktop/bin/start --user-data-dir=<tmp>` |
| Second instance forwards a command (`bin/start --stop`) | pass: `second-instance: stop`, `command stop`, second process exits 0 | same, plus a second `bin/start ... --stop` |
| Accessibility trusted (Electron dev binary) | `false` right now: grant it before the manual checks | `probe.cjs` |
| Microphone (Electron dev binary) | `granted` | `probe.cjs` |
| Flaky test, not mac-specific | `packages/core` `ModuleTestKit.test.ts` failed 2 timing tests once under load, then passed on a rerun | `vitest run` |

## Fixed on this branch

| Bug | Fix |
| --- | --- |
| Pills did not float over a full-screen app: no `type:'panel'`, no `visibleOnFullScreen` | `apps/desktop/src/main/index.ts` `createOverlay`: on macOS, `type:'panel'` and `setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })`. Linux is unchanged |
| Read aloud (`Ctrl+Alt+S`, key down) sent Cmd+C while Ctrl/Alt were still held, which makes Cmd+Ctrl+Alt+C. X11 avoids this with `--clearmodifiers` | `apps/desktop/src/main/platform/mac-selection.ts`: waits up to 1 s (JXA `NSEvent.modifierFlags`) until Shift/Ctrl/Alt/Cmd are up. If they stay down, or the check fails, **no Cmd+C is sent** and the read fails with a clear message. The clipboard sentinel is set only after the wait. Unit tests: `mac-selection.test.ts` |
| Packaged app had no Apple Events usage string, so the System Events (Automation) prompt has no text | `apps/desktop/electron-builder.yml`: `NSAppleEventsUsageDescription` |
| Dock icon always shown (decision 49: menu-bar only on macOS) | `apps/desktop/src/main/index.ts`: `app.dock.hide()` on macOS and `app.focus({ steal: true })` when settings opens; `electron-builder.yml`: `LSUIElement: true` |

## Manual (needs the user)

See [`MANUAL-CHECKS.md`](MANUAL-CHECKS.md): shortcut while an editor has focus, Cmd+C selection read in 3 apps, Cmd+V paste
and `keystroke` type in 3 apps, pill over a full-screen app without taking focus, Esc while reading, hold-to-talk (V6),
and the permission prompts. Fill in the table at the end of that file. S3 passes when it is all "pass".

## Open points (not decided here)

- Tray icon is a colour PNG, not a template image, so it does not follow the light/dark menu bar.
- Mic denial: the renderer has no handling for a denied mic (no `systemPreferences.askForMediaAccess`); the user only sees a failed dictation.
- Dev runs are attributed to `Electron.app` (and the terminal) by macOS privacy settings. The packaged app is a separate entry and needs its own grants.

## Files

- `probe.cjs`: scripted probe (`apps/desktop/node_modules/.bin/electron spikes/macos/probe.cjs [--uiohook-start]`).
- `MANUAL-CHECKS.md`: the steps for the user.
