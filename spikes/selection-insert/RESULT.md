# S2 result: Linux selection + insert

Run on 2026-12-14 (round 2, after review: unique tokens, logged restore). Machine: Ubuntu 26.04.1, GNOME Shell 50.1, **Wayland**, keyboard layout `us`.
Apps: Text Editor (`gnome-text-editor`, GTK4; gedit is not installed), Firefox 162 (snap), Ptyxis (terminal).
Electron 45.7.0.

## Verdict

| Check | Verdict |
| --- | --- |
| **Gate (S2)** | **PARTIAL**: Wayland **PASS** (observed, round 2 reconfirmed every round-1 pass). Xorg **not verified**: GNOME 50 has no Xorg session (see Xorg section). |
| **S2 type check** | **FAIL** on Wayland: `é`, `ö`, `—` are dropped (`" Hllo, wrld  ok"`). Per plan: type mode moves to **V0**. Not a gate fail. |

The Wayland pass does **not** use the plan's tools. `ydotool` could not run (no `/dev/uinput` access), `wtype` and `xdotool` fail on GNOME 50. Keys are sent with Mutter's own D-Bus API `org.gnome.Mutter.RemoteDesktop` (no root, no dialog), see `mutter_input.py`.

## How a cell is judged

- Every test group uses a fresh random token (`s2 selected <8 hex>`, `s2 paste <tool> <8 hex>`). Before the selection test, primary and clipboard are checked to NOT hold the token ("precheck" row); before the Ctrl+C read, the clipboard is checked again.
- **pass** = the text read back equals the token **exactly after trimming surrounding whitespace** (the terminal's select-all adds blank lines). Read back by AT-SPI (editor), the page's own report (browser), the tty sink (terminal).
- Save and restore of clipboard + primary are logged per group (`kind: clip` rows; length + short hash only, never the text).

## Wayland (GNOME 50): all cells observed, round 2

Apps are native Wayland clients. Raw: `results/wayland.jsonl`.

### Selection read (text selected in the app with select-all; reader has no focus)

| Method | Editor | Browser | Terminal |
| --- | --- | --- | --- |
| Precheck: token not on primary/clipboard before | pass | pass | pass |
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
| `xdotool key ctrl+v` (XWayland XTEST) | **fail** (nothing arrives; xdotool sees active X window "none") | **fail** | **fail** |
| `wtype` | **fail**: "Compositor does not support the virtual keyboard protocol" | **fail** | **fail** |
| `ydotool key` | not tested: no write access to `/dev/uinput` (root 0600) | not tested | not tested |

Clipboard owner for paste (editor, Mutter `ctrl+v`): Electron x11 pass, `wl-copy` pass, `xclip` pass, **Electron native Wayland fail** (writeText without focus is not taken; the old clipboard got pasted). Raw: `results/wayland+setter-*.jsonl`, `results/wayland+paste-shift+insert.jsonl`.

### Type "Héllo, wörld — ok"

| Method | Editor | Browser | Terminal |
| --- | --- | --- | --- |
| Mutter `NotifyKeyboardKeysym` (Unicode keysyms) | **fail**: `" Hllo, wrld  ok"` | **fail** same | **fail** same |
| `xdotool type` | not tested: focus check failed after the xdotool paste step, no keys sent | **fail** (nothing arrives) | **fail** |
| `wtype` | **fail** (protocol missing) | **fail** | **fail** |
| `ydotool type` | not tested: `/dev/uinput`. It is keymap-based, so `é ö —` would likely drop too (unverified) | not tested | not tested |

### Extra: apps forced to X11 (XWayland) on the Wayland session

Labelled XWayland, **not** Xorg. Same results as native: selection 4 of 5 methods pass per app, Mutter paste pass, Mutter type fail. `xdotool` fails even into X11 windows: the logged `xdotool getactivewindow` name was our own window each time (`s2target.txt ... - Text Editor`, `S2SPIKE browser target — Mozilla Firefox`, `S2SINK`), yet nothing arrived. So GNOME 50's XWayland drops XTEST input. Raw: `results/wayland+xwayland-apps.jsonl`.

### Clipboard / primary restore (logged)

36 of 36 groups across all runs: clipboard and primary restored and read back equal (`kind: clip, method: restore` rows). Once (terminal select group, after Ctrl+Shift+C) the first read-back after restore differed and the second matched (`attempts=2`): something re-set the clipboard after our first restore. Mutter's clipboard persistence when the owner app exits is the likely cause, **not verified**. Round 1 had no such check; one round-1 file showed a restore had failed, which is why round 2 re-ran everything with fresh tokens. No earlier pass changed.

**Clipboard content lost in round 1.** I do not know what was on the user's clipboard before the first test. The first value I read was the 5-character text `STALE` (clipboard) and empty (primary), and that read came after my first test group. During round 1 the restore broke: for a while the clipboard and primary held test text. I then set them back by hand to `STALE` and empty. So whatever the clipboard held before round 1, if it was not `STALE`, is lost. The `len=5` "saved" and "restored" values in round 2 are that `STALE` text. From round 2 on, every restore is read back and verified: 36 of 36, plus 1 in the run-limit test.

## Method for lane C (Wayland, GNOME)

| Step | Use | Notes |
| --- | --- | --- |
| Read selection | 1) PRIMARY over XWayland: Electron `--ozone-platform=x11` `await clipboard.selection.readText()`, 2) `wl-paste --primary`, 3) Ctrl+C (Ctrl+Shift+C in terminals) via Mutter + read CLIPBOARD + restore | Electron 45 API changed: `clipboard.readText('selection')` is gone; it is `clipboard.selection.readText()` and async. Native-Wayland Electron reads `""` without focus. |
| Set clipboard | Electron x11 `writeText`, or `wl-copy` / `xclip` | Not native-Wayland Electron. |
| Paste key | `shift+insert` via `org.gnome.Mutter.RemoteDesktop` session `NotifyKeyboardKeysym` | One key for editor, browser and terminal, so no terminal detection needed. |
| Restore clipboard | After paste, set the old text back, wait ~1 s, read back, retry | Needed a retry once (see above). |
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

It fetches tools without sudo (`get-tools.sh`; a missing tool becomes a "not tested: <reason>" row, not a crash), opens and closes its own windows, writes `results/x11.jsonl` and prints the table. Do not touch keyboard or mouse for ~5 minutes. Falls back to gedit, firefox-esr, gnome-terminal if the Ubuntu apps are missing (gnome-terminal has no default select-all key, so its select row may need a manual mouse selection). `wtype` rows show `n/a` on X11.

## Harness safety

- Each group runs as `flock -w 600 -E 75 /tmp/voice-control-desktop.lock python3 s2_test.py group ...` in its own process group. Lock wait (600 s) is separate from run time (90 s, SIGALRM inside the group).
- On run-limit, SIGTERM or error the group still closes its window and restores the clipboard (`finally`), and writes a `group ... error` row.
- Hard timeout (lock wait + run + 30 s): SIGTERM to the process group, wait up to 10 s until the group is gone, then SIGKILL to the group, then log a row. The xclip processes that hold the restored clipboard run in their own session, so the group kill does not undo the restore.
- Logged test of the run-limit path: `S2_RUN_LIMIT=3 S2_ONLY=browser:select`, see `results/wayland+runlimit-3.jsonl` (row "aborted: RunLimit", restore pass). Window closed and lock free afterwards: checked by hand (`pgrep`, `lsof`), not logged. The hard-timeout path was not triggered in a test.
- Focus is re-checked right before every key send. Browser close takes at most ~25 s (was up to ~56 s).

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
- `s2_test.py`: harness. Env: `S2_X11_APPS=1`, `S2_SETTER=electron-x11|electron-wayland|wl-copy|xclip`, `S2_PASTE_KEY=shift+insert`, `S2_ONLY="editor:select ..."`, `S2_RUN_LIMIT=<s>`.
- `mutter_input.py`: key sender via Mutter D-Bus. `atspi_probe.py`: focus + text via AT-SPI. `electron-clip.js`, `page.html`, `term_sink.py`: probes and targets.
- `results/*.jsonl`: raw round-2 observations (last row per cell wins). `python3 s2_test.py table` prints them plus the restore count.
