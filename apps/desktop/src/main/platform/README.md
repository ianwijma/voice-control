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
| Type | throws: non-ASCII dropped (S2); V0 | `xdotool type` | `osascript keystroke` |

Dev task: `pnpm task platform --dev-lock step=<read|paste|type|shortcut> [accel=..] [wait=s] [delay=s] [text=..]`
(default accel `Ctrl+Alt+Shift+J`, wait 20, delay 3, text `hello`). The Wayland shortcut command uses `VC_LAUNCHER` if set, else `apps/desktop/bin/voice-control`.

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

Grant Accessibility permission to Terminal and Electron first.

1. Shortcut step with `accel=Cmd+Alt+Shift+J`: `READY shortcut ...`, then `SHORTCUT toggle-stt` on the key press.
2. `step=read delay=5` with text selected in TextEdit: `SELECTION "<text>"`; clipboard unchanged afterwards.
3. `step=paste` / `step=type` into TextEdit and Terminal: text appears, `PASTED ok` / `TYPED ok`.

## Known limits

- Clipboard restore is text only; images and rich formats are lost.
- `typeText` is not supported on Wayland (use `pasteText`).
- Esc start race: the bare-Escape binding is written asynchronously, so Esc right after reading starts may not stop yet.
- Seen once: a `dconf write` hung ~25 s and timed out (dconf-service busy); the next run was instant. Not reproduced.
