# voice-control desktop

## Run

| Command | What |
| --- | --- |
| `pnpm start` | build, then open the app (settings window) |
| `pnpm start -- --toggle-stt` | from a 2nd shell: toggle the STT overlay (skips the build) |
| `pnpm start -- --toggle-tts` / `--stop` | same for TTS overlay / hide both |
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

## Sandbox

- Ubuntu 24.04+ restricts unprivileged user namespaces. A process started by GNOME (shortcut) aborts on the SUID sandbox check, so the launcher adds `--no-sandbox`.
- The launcher drops `--no-sandbox` automatically once `chrome-sandbox` is `root:root` mode `4755`. Set `VC_FORCE_SANDBOX=1` to never add it.
- Renderers still use `contextIsolation: true` and `sandbox: true` webPreferences.
- Proper fixes, pending the user's choice:
  - an AppArmor profile (as `.deb` Electron apps ship), or
  - `sudo chown root:root chrome-sandbox && sudo chmod 4755 chrome-sandbox`.

## File ownership

| Path | Lane |
| --- | --- |
| `src/shared/contracts.ts` | P1 (frozen; architect only) |
| `src/main/index.ts` | P1, then P3 |
| `src/main/commands.ts` | P1 (command bus, CLI flag parsing) |
| `src/main/platform/index.ts` | C (picks wayland / x11 / mac) |
| `src/main/platform/{wayland,x11,mac}.ts` | C |
| `src/main/services/stt.ts`, `cleanup-claude.ts` | D |
| `src/main/services/cleanup-codex.ts` | G |
| `src/main/services/tts.ts` | E |
| `src/main/services/catalog.ts`, `settings.ts` (incl. `keys:status`) | F |
| `src/preload/index.ts` | P1 |
| `src/renderer/env.d.ts` | P1 |
| `src/renderer/ui/` (`glass.css`, `wave.ts`), `overlay-stt/`, `overlay-tts/` | A |
| `src/renderer/settings/` | B |
| `src/renderer/audio/mic.ts` | D |
| `src/renderer/audio/player.ts` | E |
