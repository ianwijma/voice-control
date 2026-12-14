# S2 result: Linux selection + insert

Run on 2026-12-14. Machine: Ubuntu 26.04.1, GNOME Shell 50.1, **Wayland**, keyboard layout `us`.
Apps: Text Editor (`gnome-text-editor`, GTK4; gedit is not installed), Firefox 162 (snap), Ptyxis (terminal).
Electron 45.7.0.

## Verdict

| Check | Verdict |
| --- | --- |
| **Gate (S2)** | **PARTIAL**: Wayland **PASS** (observed). Xorg **not verified**: GNOME 50 has no Xorg session (see Xorg section). |
| **S2 type check** | **FAIL** on Wayland: `é`, `ö`, `—` are dropped (`" Hllo, wrld  ok"`). Per plan: type mode moves to **V0**. Not a gate fail. |

Note: the Wayland pass does **not** use the plan's tools. `ydotool` could not run (no `/dev/uinput` access), `wtype` and `xdotool` fail on GNOME 50. Keys are sent with Mutter's own D-Bus API `org.gnome.Mutter.RemoteDesktop` (no root, no dialog), see `mutter_input.py`.

## Wayland (GNOME 50) table: all cells observed

Apps are native Wayland clients. "pass" = the text arrived exactly; checked by AT-SPI (editor), the page's own report (browser), the tty sink (terminal).

### Selection read (text selected in the app with select-all, reader process has no focus)

| Method | Editor | Browser | Terminal |
| --- | --- | --- | --- |
| Electron `clipboard.selection.readText()`, `--ozone-platform=x11` (XWayland) | pass | pass | pass |
| Electron same, `--ozone-platform=wayland` | **fail** (`""`) | **fail** | **fail** |
| `wl-paste --primary` (user-local, see NEEDS) | pass | pass | pass |
| `xclip -o -selection primary` (XWayland) | pass | pass | pass |
| Ctrl+C fallback via Mutter (`ctrl+shift+c` in terminal), then read CLIPBOARD | pass | pass | pass |

### Paste (clipboard set by Electron x11 `writeText`, then paste key)

| Key sender | Editor | Browser | Terminal |
| --- | --- | --- | --- |
| Mutter RemoteDesktop D-Bus, `ctrl+v` / `ctrl+shift+v` | pass | pass | pass |
| Mutter RemoteDesktop D-Bus, `shift+insert` (same key everywhere) | pass | pass | pass |
| `xdotool key ctrl+v` (XWayland XTEST) | **fail** (nothing arrives) | **fail** | **fail** |
| `wtype` | **fail**: "Compositor does not support the virtual keyboard protocol" | **fail** | **fail** |
| `ydotool key` | not tested: no write access to `/dev/uinput` (root 0600) | not tested | not tested |

Clipboard owner for paste (editor, Mutter `ctrl+v`): Electron x11 pass, `wl-copy` pass, `xclip` pass, **Electron native Wayland fail** (writeText without focus is not taken; old clipboard got pasted).

### Type "Héllo, wörld — ok"

| Method | Editor | Browser | Terminal |
| --- | --- | --- | --- |
| Mutter `NotifyKeyboardKeysym` (Unicode keysyms) | **fail**: `" Hllo, wrld  ok"` | **fail** same | **fail** same |
| `xdotool type` | **fail** (nothing arrives) | **fail** | **fail** |
| `wtype` | **fail** (protocol missing) | **fail** | **fail** |
| `ydotool type` | not tested: `/dev/uinput`. It is keymap-based, so `é ö —` would likely drop too | not tested | not tested |

### Extra: apps forced to X11 (XWayland) on the Wayland session

Labelled XWayland, **not** Xorg. Same results as native: selection 4/5 per app, Mutter paste pass, Mutter type fail. `xdotool` fails even into an X11 window it can find and that is active: GNOME 50's XWayland drops XTEST input. Raw: `results/wayland+xwayland-apps.jsonl`.

## Method for lane C (Wayland, GNOME)

| Step | Use | Notes |
| --- | --- | --- |
| Read selection | 1) PRIMARY over XWayland: Electron `--ozone-platform=x11` `await clipboard.selection.readText()`, 2) `wl-paste --primary`, 3) Ctrl+C (Ctrl+Shift+C in terminals) via Mutter + read CLIPBOARD + restore | Electron 45 API changed: `clipboard.readText('selection')` is gone; it is `clipboard.selection.readText()` and async. Native-Wayland Electron reads `""` without focus. |
| Set clipboard | Electron x11 `writeText`, or `wl-copy` / `xclip` | Not native-Wayland Electron. |
| Paste key | `shift+insert` via `org.gnome.Mutter.RemoteDesktop` session `NotifyKeyboardKeysym` | One key for editor, browser and terminal, so no terminal detection needed. |
| Restore clipboard | After paste, set the old text back, wait ~1 s, read back, retry | Mutter keeps the clipboard of an app that exits and can re-set it a moment later (seen in this spike). |
| Type mode | None works for non-ASCII | V0. |

Depends on S1: if the app runs with `--ozone-platform=x11`, read/write go straight through Electron; if native Wayland, spawn `wl-paste`/`wl-copy` (or `xclip`) instead.

## Xorg section

**GNOME on Xorg does not exist on this machine.** GNOME 50 removed the X11 session: no `/usr/share/xsessions`, no Xorg server installed, `gnome-shell --help` has no X11 mode. A logout would not help.

Still to check on a real X11 session (all cells, nothing observed):

| Check | Expected method |
| --- | --- |
| Selection read in 3 apps | `xclip -o -selection primary`, Electron x11 `clipboard.selection.readText()`, Ctrl+C via `xdotool` |
| Paste in 3 apps | `xdotool key ctrl+v` (and Mutter D-Bus if that GNOME has it) |
| Type "Héllo, wörld — ok" | `xdotool type` |

One command, on that X11 session, in this branch:

```
spikes/selection-insert/run.sh
```

It fetches tools without sudo (`get-tools.sh`), opens and closes its own windows, writes `results/x11.jsonl` and prints the table. Do not touch keyboard or mouse for ~3 minutes. Falls back to gedit, firefox-esr, gnome-terminal if the Ubuntu apps are missing (gnome-terminal has no default select-all key, so its select row may need a manual mouse selection).

## Tried and blocked (no sudo)

| Route | Result |
| --- | --- |
| `apt download` + `dpkg -x` into `.tools/` | Works for `wl-clipboard`, `xclip`, `xdotool`, `wtype`, `ydotool` binaries |
| `ydotoold` | Blocked: `/dev/uinput` is `crw------- root root`, user not in a group with access |
| `wtype` | Runs, GNOME lacks `zwp_virtual_keyboard_v1` |
| `xdotool` via XWayland | Runs, XTEST input never reaches any window on GNOME 50 |
| `org.gnome.Mutter.RemoteDesktop` D-Bus | **Works**: no dialog, no root. Private GNOME API |
| `org.gnome.Shell.Introspect` (focus check) | AccessDenied; used AT-SPI and in-app reports instead |
| xdg-desktop-portal RemoteDesktop | Not tried: shows a consent dialog the user must click |

## NEEDS

- NEEDS: `wl-clipboard` system-wide (only if lane C uses `wl-paste`/`wl-copy`): `sudo apt install wl-clipboard`
- NEEDS: `xclip` system-wide (only if lane C reads PRIMARY via a helper): `sudo apt install xclip`
- NEEDS: `ydotool` with uinput access (only to test the plan's original route): `sudo apt install ydotool && echo 'KERNEL=="uinput", GROUP="input", MODE="0660"' | sudo tee /etc/udev/rules.d/60-uinput.rules && sudo usermod -aG input $USER` then log out/in
- NEEDS: an X11 session to finish the gate: a machine or VM with GNOME on Xorg (e.g. Debian 13 / Ubuntu 24.04), or `sudo apt install xserver-xorg gnome-session-flashback` here (Flashback is X11, not GNOME Shell)

## QUESTION

- QUESTION: How do we cover X11, now that GNOME 50 has no Xorg session? Suggested: a Debian 13 or Ubuntu 24.04 VM with "GNOME on Xorg", run `run.sh` there. Other options: Flashback/Xfce X11 session on this machine, or change row 22 to "X11 = XWayland only".
- QUESTION: Key sending on GNOME Wayland: Mutter's private `org.gnome.Mutter.RemoteDesktop` D-Bus (works now, no dialog, may change between GNOME versions, not for Flatpak) or the RemoteDesktop portal (stable, one consent dialog, restore token)? Suggested: Mutter D-Bus first, portal as fallback.

## Files

- `run.sh`: one command. `get-tools.sh`: no-sudo tools into `.tools/`, Electron into `node_modules/` (both gitignored).
- `s2_test.py`: harness. Env: `S2_X11_APPS=1`, `S2_SETTER=electron-x11|electron-wayland|wl-copy|xclip`, `S2_PASTE_KEY=shift+insert`.
- `mutter_input.py`: key sender via Mutter D-Bus. `atspi_probe.py`: focus + text via AT-SPI. `electron-clip.js`, `page.html`, `term_sink.py`: probes and targets.
- `results/*.jsonl`: raw observations (last row per cell wins). `python3 s2_test.py table` prints them.

Safety: every window test ran under `flock /tmp/voice-control-desktop.lock`; keys only after our window had focus; clipboard and primary restored to their start values (checked after the runs).
