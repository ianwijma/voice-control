# S1 result: Linux overlay + shortcuts

**Gate: PARTIAL.** Wayland passes with option B. X11 is unverified: this machine (Ubuntu 26.04, GNOME 50.1) has **no GNOME on Xorg session** (GNOME 50 dropped it; `/usr/share/xsessions` is absent), so the X11 rows come from Xvfb only. Option B has a start race (Esc pressed in the first ~165-683 ms, once 922 ms, after reading starts reaches the editor); it still passes because a stop shortcut counts as the Esc alternative.

Electron 45.7.0. Tests: 2026-12-14, live GNOME 50.1 Wayland session (VM, virtio-gpu). Keys injected through `org.gnome.Mutter.RemoteDesktop` (real compositor input path, no sudo). Logs: `logs/<case>.log` (gitignored).

## Wayland (GNOME 50.1, observed)

| Check | A: native + portal `globalShortcut` + `focusable:false` | B: `--ozone-platform=x11` + GNOME custom shortcut -> `--toggle-stt` | C: XWayland pill + native portal helper process |
| --- | --- | --- | --- |
| Shortcut fires while editor has focus | works | works (~0.3-0.7 s, a 2nd Electron starts and forwards) | works |
| Pill transparent, frameless | works | works | works |
| Pill on top (over a maximized window opened later) | **fails** (covered) | works, seen twice: `ontop-B` (1 later maximized window) and `ontop2` (2 later maximized windows, the 2nd focused and typing). See note below on `isAlwaysOnTop()` | works (same window as B) |
| Pill position settable | **fails** (Mutter centres it) | works | works |
| Editor keeps focus | **fails**: pill takes focus on every show; `type` notification/toolbar/splash and "mapped once" all fail | works (GTK editor and Chromium editor keep focus, all keys arrive) | GTK editor: works. Chromium editor: **keys lost** after the portal shortcut (window stays focused, DOM blurs) |
| Esc only while reading | **fails**: GNOME shows bare `Escape` as "Disabled" and re-asks consent on each new registration | works, **with a race at the start** (`--gnome-esc`, test `tools/esc-race.py`): a GNOME custom binding `Escape` -> `--stop` is added when reading starts and removed when it ends. Esc before and after reading reached the editor. Over 2 runs: Esc 50-1000 ms after the binding was written stopped reading 12/12 times (key to stop 68-115 ms). Esc 0 ms after the write stopped 1 of 2 times. Esc right at reading start reached the editor 3/3 times. The race window is the dconf write time: 165-683 ms (once 922 ms) plus about 50 ms for gsd-media-keys. In-app X grab fails | **fails** (same as A) |
| Stop shortcut instead of Esc | works (Ctrl+Alt+L) | works (GNOME custom Ctrl+Alt+I -> `--stop`) | works (Ctrl+Alt+L via helper) |
| In-app `globalShortcut` (portal or X grab) in an x11-ozone process | n/a | **fails** (never fires while a Wayland app is focused) | n/a |
| Consent | GNOME "Add Keyboard Shortcuts" dialog on first bind per app id + userData; needs a human click (this app id was already granted) | none | same as A (helper must share the overlay's userData, else new ids -> new dialog) |
| **All pass checks** | **no** | **yes** (with the Esc start race; passes because the stop shortcut counts as the Esc alternative) | no (Esc; Chromium editors) |

Why B works: the XWayland pill is ARGB (depth 32) and has `_NET_WM_USER_TIME=0`, so Mutter never focuses it.

On top: without re-asserting, `isAlwaysOnTop()` reads `false` 300 ms after show and `_NET_WM_STATE` has no `_ABOVE`, yet the pill stayed visible above a later maximized window (`ontop-B`). Cause unknown. With `--reassert-top` (a second `setAlwaysOnTop(true,'screen-saver')` 100 ms after show) it reads `true` and stayed above 2 later maximized windows (`ontop2`). Screenshots are in `shots/` (local only, they show the desktop). P1 should re-assert.

Esc cleanup paths (`--gnome-esc`, run `crash2`): SIGTERM removed the binding (through `will-quit`; `logs/crash2.log` says "removed (will-quit) in 8482 ms", so removal took up to ~8.5 s in one run). SIGKILL/crash leaves it: bare Esc stays bound for every app, and in the spike each Esc press then starts a hidden instance without `--gnome-esc`, so the binding is not removed until the app is next started with `--gnome-esc` (`main.js:146`); the next such start removes it (`stale at startup`). P1 must handle this. The user's `custom-keybindings` value was identical before and after `esc-race.py` (it prints the check) and after the crash run. The list is read-modify-write and only `s1spike-*` entries are touched. An empty result resets the key; the schema default is `[]`, so an explicit `@as []` would come back unset. Idea, not tested: create the entry once at startup with an empty binding and write only `binding` when reading starts, to shrink the race window.

## X11

| Check | Xvfb (no WM, no compositor; **not** GNOME on Xorg) | GNOME on Xorg |
| --- | --- | --- |
| `globalShortcut` fires (X key grab) | works | unverified |
| Esc registered only while reading, released after | works (Esc before/after reading ignored) | unverified |
| Stop shortcut | works | unverified |
| Pill on top, transparent, editor keeps focus | unverified (needs a WM + compositor) | unverified |

Indication only: option B runs the same Chromium X11 window code under Mutter (as an XWayland client) and passes on top / no focus / transparent there.

## Run flags for P1

| Session | Flags / setup |
| --- | --- |
| Wayland (GNOME) | `--ozone-platform=x11`; `app.requestSingleInstanceLock()` + `second-instance` handles `--toggle-stt`, `--toggle-tts`, `--stop`; app writes GNOME custom shortcuts (`org.gnome.settings-daemon.plugins.media-keys custom-keybindings`) that run `voice-control --toggle-stt` etc.; Esc = add a custom binding `Escape` -> `voice-control --stop` while reading, remove it after, also on quit/signals, and remove a stale one at startup (see `gnome-keys.js`, `--gnome-esc`). Accept or hide the 0.2-0.9 s start race; the stop shortcut stays as a fallback |
| X11 | default ozone (x11); plain `globalShortcut`; register `Escape` only while reading |
| Both | pill `BrowserWindow({ frame:false, transparent:true, focusable:false, alwaysOnTop:true, skipTaskbar:true, hasShadow:false, resizable:false })`, `setAlwaysOnTop(true,'screen-saver')`, `setVisibleOnAllWorkspaces(true)`, show with `showInactive()`, then call `setAlwaysOnTop(true,'screen-saver')` again ~100 ms after show |
| Packaging | a process launched by `gsd-media-keys` aborts on the SUID sandbox check (Ubuntu 26.04 restricts user namespaces); the spike uses `--no-sandbox` in the GNOME command. P1 needs an AppArmor profile (as `.deb` Electron apps ship) or a root-owned 4755 `chrome-sandbox` |

## Manual checks still needed

1. **GNOME on Xorg** (other machine; GNOME <= 48). In `spikes/overlay-shortcut/`: `npm install`, open gedit and focus it, then `node_modules/.bin/electron . --no-sandbox --reassert-top --tag=x11` and press Ctrl+Alt+J (pill), type (text must land in gedit), Ctrl+Alt+K (reading), Esc (pill hides), Esc again (must reach gedit). Pass = `logs/x11.log` has `SHORTCUT fired` lines, no `pill FOCUS`, and the pill stays above a maximized gedit.
2. **Chromium editor + portal shortcut (option C)** with a real keyboard: run `node_modules/.bin/electron . --no-sandbox --ozone-platform=x11 --shortcut-helper --tag=c-manual`, focus VS Code or Chrome, press Ctrl+Alt+J, type. Lost keys = the RemoteDesktop artefact is real.
3. **Portal consent dialog** on a fresh app id: needs a human click once (seen, not clicked).

`--no-sandbox` is needed on Ubuntu 24.04+ when `chrome-sandbox` is not root-owned 4755 (user namespaces are restricted). The test shell here happened to run without it, but GNOME-launched processes did not.

## Files

- `main.js`: overlay (pill + shortcuts + single instance), `--role=editor` (Chromium stand-in editor), `--role=shortcuts` (option C helper). Flags in its header.
- `tools/run-case.sh`: one locked desktop case (editor + overlay + keys + screenshots).
- `tools/inject-keys.py` (Mutter RemoteDesktop keys), `tools/xtest-keys.py` (XTEST keys for Xvfb), `tools/screenshot.py` (Mutter ScreenCast), `tools/gtk-editor.py` (native GTK stand-in editor).
- `gnome-keys.js`: add/remove the spike's own `s1spike-*` GNOME custom shortcuts (idempotent, never touches other entries; the list read-modify-write is not atomic, so a change made in GNOME Settings in that brief window could be lost). CLI: `node tools/gnome-shortcut.js add "<electron> <dir> --ozone-platform=x11 --no-sandbox" | remove | list`.
- `tools/esc-race.py`: option B Esc test (race timing + keybindings before/after check), run with `flock /tmp/voice-control-desktop.lock python3 tools/esc-race.py`.
- `com.voicecontrol.OverlaySpike.desktop` must exist in `~/.local/share/applications/` for the portal (A and C). It is outside the repo. An earlier, abandoned S1 run created it; this run repointed it here. Remove: `rm ~/.local/share/applications/com.voicecontrol.OverlaySpike.desktop`. The portal grant is removed with `dconf reset -f /org/gnome/settings-daemon/global-shortcuts/com.voicecontrol.OverlaySpike/`, after deleting that id from `applications` in the parent key.
