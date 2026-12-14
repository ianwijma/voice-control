# S1 result: Linux overlay + shortcuts

**Gate: PARTIAL.** Wayland passes with option B. X11 is unverified: this machine (Ubuntu 26.04, GNOME 50.1) has **no GNOME on Xorg session** (GNOME 50 dropped it; `/usr/share/xsessions` is absent), so the X11 rows come from Xvfb only.

Electron 45.7.0. Tests: 2026-12-14, live GNOME 50.1 Wayland session (VM, virtio-gpu). Keys injected through `org.gnome.Mutter.RemoteDesktop` (real compositor input path, no sudo). Logs: `logs/<case>.log` (gitignored).

## Wayland (GNOME 50.1, observed)

| Check | A: native + portal `globalShortcut` + `focusable:false` | B: `--ozone-platform=x11` + GNOME custom shortcut -> `--toggle-stt` | C: XWayland pill + native portal helper process |
| --- | --- | --- | --- |
| Shortcut fires while editor has focus | works | works (~0.3-0.7 s, a 2nd Electron starts and forwards) | works |
| Pill transparent, frameless | works | works | works |
| Pill on top (over a maximized window opened later) | **fails** (covered) | works | works (same window as B) |
| Pill position settable | **fails** (Mutter centres it) | works | works |
| Editor keeps focus | **fails**: pill takes focus on every show; `type` notification/toolbar/splash and "mapped once" all fail | works (GTK editor and Chromium editor keep focus, all keys arrive) | GTK editor: works. Chromium editor: **keys lost** after the portal shortcut (window stays focused, DOM blurs) |
| Esc only while reading | **fails**: GNOME shows bare `Escape` as "Disabled" and re-asks consent on each new registration | works: GNOME custom binding `Escape` -> `--stop` written to dconf when reading starts, removed when it ends (Esc before: reached editor; during: stop fired, Esc not passed on; after: reached editor). In-app X grab fails | **fails** (same as A) |
| Stop shortcut instead of Esc | works (Ctrl+Alt+L) | works (GNOME custom Ctrl+Alt+I -> `--stop`) | works (Ctrl+Alt+L via helper) |
| In-app `globalShortcut` (portal or X grab) in an x11-ozone process | n/a | **fails** (never fires while a Wayland app is focused) | n/a |
| Consent | GNOME "Add Keyboard Shortcuts" dialog on first bind per app id + userData; needs a human click (this app id was already granted) | none | same as A (helper must share the overlay's userData, else new ids -> new dialog) |
| **All pass checks** | **no** | **yes** | no (Esc; Chromium editors) |

Why B works: the XWayland pill is ARGB (depth 32) and has `_NET_WM_USER_TIME=0`, so Mutter never focuses it. Its `_NET_WM_STATE` shows no `_ABOVE`, yet it stayed above a maximized window opened after it (screenshot `shots/ontop-B.png`, local only).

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
| Wayland (GNOME) | `--ozone-platform=x11`; `app.requestSingleInstanceLock()` + `second-instance` handles `--toggle-stt`, `--toggle-tts`, `--stop`; app writes GNOME custom shortcuts (`org.gnome.settings-daemon.plugins.media-keys custom-keybindings`) that run `voice-control --toggle-stt` etc.; Esc = add a custom binding `Escape` -> `voice-control --stop` while reading, remove it after (also remove a stale one at startup, in case of a crash) |
| X11 | default ozone (x11); plain `globalShortcut`; register `Escape` only while reading |
| Both | pill `BrowserWindow({ frame:false, transparent:true, focusable:false, alwaysOnTop:true, skipTaskbar:true, hasShadow:false, resizable:false })`, `setAlwaysOnTop(true,'screen-saver')`, `setVisibleOnAllWorkspaces(true)`, show with `showInactive()` |
| Packaging | a process launched by `gsd-media-keys` aborts on the SUID sandbox check (Ubuntu 26.04 restricts user namespaces); the spike uses `--no-sandbox` in the GNOME command. P1 needs an AppArmor profile (as `.deb` Electron apps ship) or a root-owned 4755 `chrome-sandbox` |

## Manual checks still needed

1. **GNOME on Xorg** (other machine; GNOME <= 48). In `spikes/overlay-shortcut/`: `npm install`, open gedit and focus it, then `node_modules/.bin/electron . --tag=x11` and press Ctrl+Alt+J (pill), type (text must land in gedit), Ctrl+Alt+K (reading), Esc (pill hides), Esc again (must reach gedit). Pass = `logs/x11.log` has `SHORTCUT fired` lines, no `pill FOCUS`, and the pill stays above a maximized gedit.
2. **Chromium editor + portal shortcut (option C)** with a real keyboard: run `node_modules/.bin/electron . --ozone-platform=x11 --shortcut-helper --tag=c-manual`, focus VS Code or Chrome, press Ctrl+Alt+J, type. Lost keys = the RemoteDesktop artefact is real.
3. **Portal consent dialog** on a fresh app id: needs a human click once (seen, not clicked).

## Files

- `main.js`: overlay (pill + shortcuts + single instance), `--role=editor` (Chromium stand-in editor), `--role=shortcuts` (option C helper). Flags in its header.
- `tools/run-case.sh`: one locked desktop case (editor + overlay + keys + screenshots).
- `tools/inject-keys.py` (Mutter RemoteDesktop keys), `tools/xtest-keys.py` (XTEST keys for Xvfb), `tools/screenshot.py` (Mutter ScreenCast), `tools/gtk-editor.py` (native GTK stand-in editor), `tools/gnome-shortcut.sh` (temporary GNOME custom shortcuts, restores the old value).
- `com.voicecontrol.OverlaySpike.desktop` must exist in `~/.local/share/applications/` for the portal (A and C).
