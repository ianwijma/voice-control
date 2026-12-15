# Platform backends (Lane C)

| Backend | Status |
| --- | --- |
| Wayland (GNOME 50, Mutter) | verified 2026-12-14: shortcut, read selection, paste into Text Editor + Ptyxis; `typeText` throws (not supported) |
| X11 | built, unverified (no Xorg session on the dev machine, decision 24) |
| macOS | built, unverified (S3 not run) |

| Step | Wayland | X11 | macOS |
| --- | --- | --- | --- |
| Shortcut | GNOME custom keybinding (`dconf`) runs `bin/voice-control --<cmd>` | Electron `globalShortcut` | Electron `globalShortcut` |
| Read selection | PRIMARY over XWayland (`clipboard.selection`) | PRIMARY (`clipboard.selection`) | Cmd+C via `osascript`, read clipboard |
| Paste | clipboard + Shift+Insert via Mutter RemoteDesktop D-Bus | clipboard + `xdotool key shift+Insert` | clipboard + Cmd+V via `osascript` |
| Type (app insert mode "Type as you go") | per turn: clipboard + `pasteKey()` (Shift+Insert). Verified when V0 live tests pass; `typeText` itself throws (non-ASCII dropped, S2) | per turn: clipboard + `xdotool key shift+Insert`, unverified | per turn: clipboard + Cmd+V, unverified |
| `typeText` (raw key typing, not used by the app) | throws: non-ASCII dropped (S2) | `xdotool type` | `osascript keystroke` |

Type as you go (`turn-typer.ts`): each final STT turn is (optionally cleaned and) inserted as it arrives, with a leading space after the first. Per turn, inside the clipboard lock: write text, wait 50 ms, read back, `pasteKey()`, wait 300 ms. The user's clipboard text is saved at the first turn and restored when dictation ends. If the user copies something mid-dictation, their newest copy is restored instead. If they copy after the last turn, it is left alone. Clean-up failure inserts the raw turn, and after the first failure the rest of the session is inserted raw (clean-up is not tried again). An empty clean-up result inserts nothing for that turn and is not a failure; the pill shows `Not cleaned up` when dictation ends (not while listening: any other pill state stops the mic).

Dev task: `pnpm task platform --dev-lock step=<read|paste|type|shortcut|turns> [accel=..] [wait=s] [delay=s] [text=..] [gap=s] [copy=n:TEXT]`
(default accel `Ctrl+Alt+Shift+J`, wait 20, delay 3, text `hello`). Test-only env `VC_TEST_NO_GNOME_BINDINGS=1` makes the Wayland backend leave GNOME bindings alone (no init/dispose cleanup, no registration), so a test instance does not clobber another running instance's bindings; drive it with `voice-control --user-data-dir=<same dir> --toggle-stt`. `step=turns text="a|b|c" gap=2` pushes each `|` part as a turn through the typer (identity clean-up) and logs `TURN n pasted t=<ms>`, `TURNS done inserted=N` and a `CLIPBOARD` verdict; `copy=1:TEXT` simulates the user copying TEXT right after turn 1 (expected verdict: kept user copy). The Wayland shortcut command uses `VC_LAUNCHER` if set, else `apps/desktop/bin/voice-control`.

## Manual check: X11 (Debian 13 GNOME on Xorg VM, decision 24)

Needs `xdotool` installed. Quit the real app first. Open gedit and gnome-terminal.

1. `pnpm task platform --dev-lock step=shortcut wait=20`, focus gedit, press Ctrl+Alt+Shift+J.
   Pass: `READY shortcut Ctrl+Alt+Shift+J` then `SHORTCUT toggle-stt`; nothing typed into gedit.
2. Select a word in gedit, then `pnpm task platform step=read delay=5`.
   Pass: `SELECTION "<that word>"`.
3. `pnpm task platform step=paste delay=5`, focus gedit within 5 s. Repeat with the terminal.
   Pass: `hello` appears, `PASTED ok`, the clipboard holds its old text again.
4. `pnpm task platform step=type text="Héllo — ok" delay=5`, focus gedit.
   Pass: the exact text appears (accents and dash), `TYPED ok`.
5. After each run: `dconf list /org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/` shows no `voice-control-*`.

## Manual check: macOS

Full macOS checklist with commands: `spikes/macos/MANUAL-CHECKS.md`.

Grant Accessibility permission to Terminal and Electron first.

1. Shortcut step with `accel=Cmd+Alt+Shift+J`: `READY shortcut ...`, then `SHORTCUT toggle-stt` on the key press.
2. `step=read delay=5` with text selected in TextEdit: `SELECTION "<text>"`; clipboard unchanged afterwards.
3. `step=paste` / `step=type` into TextEdit and Terminal: text appears, `PASTED ok` / `TYPED ok`.

## Hold to talk (V6)

`settings.stt.mode === 'hold'`: dictation starts on key down, stops on key up. Code: `hold.ts` (interface + picker), `hold-portal.ts`, `hold-uiohook.ts`.

| Session | Key down | Key up |
| --- | --- | --- |
| Wayland | portal GlobalShortcuts `Activated` | portal `Deactivated` |
| X11 + macOS | Electron `globalShortcut` (consumes the key) | `uiohook-napi` keyup (listen only) |

Wayland needs `~/.local/share/applications/com.voicecontrol.VoiceControl.desktop` (copy from `apps/desktop/resources`, valid `Exec`); without it the portal answers "App info not found" and the app falls back to toggle. GNOME shows a one-time "Add Keyboard Shortcuts" consent dialog per app id + shortcut id (a new accelerator = a new id = asks again). Env overrides, tests only: `VC_PORTAL_APP_ID`, `VC_HOLD_SHORTCUT_ID`.

Manual check: X11 and macOS (unverified; mac needs Accessibility permission for the app)

1. Set dictation mode to Hold to talk, shortcut Ctrl+Shift+A. Focus gedit / TextEdit.
2. Hold Ctrl+Shift+A, speak, release. Pass: the text appears after release; the key is not typed into the editor.
3. Tap the shortcut quickly. Pass: no stuck listening.
4. macOS first run: the Accessibility prompt appears; without the grant, hold falls back to toggle with a log line. If uiohook starts but sees no keys (no grant), listening never stops: note it.
5. Non-QWERTY layout (AZERTY/Dvorak): uiohook key codes are physical positions, so the main key's release may not match; releasing a modifier still ends the hold. Pass: releasing all keys stops listening.

Known gaps: uiohook does not see keys on GNOME Wayland (XWayland only gets input for X11 windows; tested), so the Wayland route is the portal only. No max hold time.

## Known limits

- Clipboard restore is text only; images and rich formats are lost (also in type as you go, which holds the clipboard for the whole dictation).
- Type as you go: the clipboard shows dictated text while dictating; a clipboard manager may record each turn in its history.
- `typeText` is not supported on Wayland (use `pasteText` or per-turn `pasteKey`).
- Esc start race: the bare-Escape binding is written asynchronously, so Esc right after reading starts may not stop yet.
- Seen once: a `dconf write` hung ~25 s and timed out (dconf-service busy); the next run was instant. Not reproduced.
