# S3 manual checks (macOS)

Run from the repo root in Terminal (not inside an agent sandbox). Each step says what counts as a pass. Write the
results in the table at the end and copy them to `RESULT.md`.

## 0. Setup

```sh
git checkout macos-check && pnpm install
pnpm --filter @voice-control/desktop build
pbpaste > /tmp/vc-clip-before.txt   # to check that the clipboard comes back
```

Quit any running voice-control app (the installed one too). It shares the single-instance lock and the shortcuts.

Permissions: dev runs count as **Electron** (`node_modules/.pnpm/electron@45.7.0/node_modules/electron/dist/Electron.app`)
and **Terminal**. In System Settings > Privacy & Security, turn on **Accessibility** for both. The first Cmd+C/Cmd+V
asks for **Automation > System Events**: click Allow.

Microphone, from a fresh state (Electron already had the grant, so reset it to see the real first-run prompt):
```sh
tccutil reset Microphone com.github.Electron    # dev runs (Electron.app)
tccutil reset Microphone com.voicecontrol.VoiceControl   # packaged app, check 7 (bundle id: appId in apps/desktop/electron-builder.yml)
```
Then start the first dictation (check 4). Pass: macOS shows the Microphone prompt; after Allow, dictation works.
Also try **Don't Allow** once: note what the app shows (today there is no special handling, so expect a failed dictation),
then turn it back on in System Settings > Privacy & Security > Microphone.

Input Monitoring, only if needed: if in check 6 listening starts on key down but **never stops on release** (the key-up
from uiohook never arrives), macOS is blocking keyboard listening. Turn on **Input Monitoring** for Electron (and
Terminal) in System Settings > Privacy & Security, quit and restart the app, and repeat. Note in the results whether it was
needed.

P0. The modifier wait helper runs (no permission needed):
```sh
osascript -l JavaScript -e 'ObjC.import("AppKit"); $.NSEvent.modifierFlags'
```
Pass: it prints a number (0, or 1048576 etc. while you hold a key), not an error.

P1. Accessibility now granted:
```sh
apps/desktop/node_modules/.bin/electron spikes/macos/probe.cjs
```
Pass: `"accessibilityTrusted": true`, every `globalShortcut` entry has `"ok": true`, and `overlayWindow.focused` is `false`.

## 1. Shortcut while an editor has focus (S1)

```sh
pnpm task platform step=shortcut accel=Ctrl+Shift+A wait=20
```
Click into TextEdit within 20 s, then press Ctrl+Shift+A. Pass: Terminal shows `READY shortcut Ctrl+Shift+A`, then
`SHORTCUT toggle-stt`. TextEdit keeps focus and no "A" is typed.

## 2. Selection read with Cmd+C (S2)

For each of TextEdit, Safari (any page) and Terminal: select some text, then run the command and switch to that app
within 5 s (keep the text selected):
```sh
pnpm task platform step=read delay=5
pbpaste | diff - /tmp/vc-clip-before.txt && echo CLIPBOARD-RESTORED
```
Pass: `SELECTION "<your text>"` and `CLIPBOARD-RESTORED`. `READ ERROR ... not allowed` means the Automation or
Accessibility grant is missing.

## 3. Paste (Cmd+V) and type (`keystroke`) (S2 + type check)

For each of TextEdit, a Safari text field and Terminal, click into the field within 5 s:
```sh
pnpm task platform step=paste delay=5 text="Héllo, wörld — ok"
pnpm task platform step=type delay=5 text="Héllo, wörld — ok"
```
Pass: `PASTED ok` / `TYPED ok` and exactly `Héllo, wörld — ok` appears. If type mode gives wrong characters, note it
(type mode then moves to V0; that is not a gate fail).

## 4. Pill over a full-screen app, focus stays (S1)

```sh
pnpm start
```
Open TextEdit, make it full screen (Ctrl+Cmd+F), click into the document, press Ctrl+Shift+A (dictation), say a few
words, press Ctrl+Shift+A again.
Pass: the pill shows on top of the full-screen TextEdit with transparent corners (no grey box). TextEdit keeps focus
(the cursor still blinks, typed keys go into TextEdit). The text is pasted into TextEdit.
Clipboard, compared explicitly: before pressing the shortcut run `pbpaste > /tmp/vc-clip-before.txt` in Terminal (or
copy a known word first); after the text is pasted run
`pbpaste | diff - /tmp/vc-clip-before.txt && echo CLIPBOARD-RESTORED`. Pass: `CLIPBOARD-RESTORED`.

## 4b. Menu-bar only (decision 49)

With `pnpm start` running: Pass: no voice-control / Electron icon in the Dock and none in the Cmd+Tab switcher; the
tray icon is in the menu bar. Tray menu > Settings opens the settings window **in front** of other apps and it takes
typing. Close it: the app keeps running in the menu bar. Packaged app (check 7): no Dock icon at launch either, not even
briefly.

## 5. Read aloud with held keys + Esc while reading (S1, modifier fix)

With `pnpm start` running: select a paragraph in Safari, press Ctrl+Alt+S and **keep holding** Ctrl+Alt for about
half a second before letting go.
Pass: it reads the selected text (not "nothing selected"). While it reads, press Esc: reading stops. After it stops,
Esc works normally in other apps again.

Modifier cases (the copy is only sent once all of Shift/Ctrl/Alt/Cmd are up, max 1 s):
- Set the read-aloud shortcut to one with Cmd (e.g. Cmd+Alt+S in Settings), select text, press it and let go within
  half a second. Pass: it reads the selection; no Cmd+Alt+C side effect in the app (e.g. no "copy style").
- Press Ctrl+Alt+S and keep holding Ctrl+Alt for 2 s or more. Pass: nothing is copied or read; the TTS pill shows
  "Could not read selection: shortcut keys still held after 1 s; release them and try again", the Terminal log shows
  `mac readSelection: shortcut keys still held ...`, and `pbpaste` still gives your old clipboard.

## 6. Hold to talk (V6, docs/mvp-smoke.md item 12)

H1. Without the grant first (optional, shows the fallback): turn Accessibility for Electron **off**, then
```sh
apps/desktop/node_modules/.bin/electron spikes/macos/probe.cjs --uiohook-start
```
Pass: macOS shows the Accessibility prompt and `uiohookStart` shows an error (no crash, no hang). Turn the grant back
**on** and run it again. Pass: `"uiohookStart": "started+stopped"`.

H2. `pnpm start`, Settings > Speech to text: dictation mode **Hold to talk**, shortcut Ctrl+Shift+A. Focus TextEdit.
- Hold Ctrl+Shift+A, speak, release. Pass: listening starts on press, stops on release, the text appears; "A" is not typed.
- Tap Ctrl+Shift+A quickly. Pass: back to idle, nothing pasted, no stuck pill.
- Hold for about 60 s. Pass: still listening until release (decision 42, no maximum).
- Release Shift before A. Pass: listening stops too.
- With Accessibility off for Electron and the app restarted: Pass: dictation falls back to toggle and Settings shows a
  note that hold is not active and why (decision 41).
- Switch back to Press to toggle. Pass: the shortcut toggles again.

## 7. Packaged app (optional, decision 46)

Build the dmg with `pnpm --filter @voice-control/desktop dist`, open it, drag voice-control to Applications, then run
`xattr -dr com.apple.quarantine /Applications/voice-control.app` (ad-hoc signature). Start it from Applications and
repeat checks 4 and 6 (grant Accessibility, Automation and Microphone to **voice-control** this time).
Pass: the Microphone and System Events prompts show the app's usage text.

## Results

| Check | TextEdit | Safari | Terminal | Notes |
| --- | --- | --- | --- | --- |
| P0 modifier helper |  | - | - |  |
| P1 probe |  | - | - |  |
| 1 shortcut |  | - | - |  |
| 2 selection read |  |  |  |  |
| 3 paste |  |  |  |  |
| 3 type |  |  |  |  |
| 4 pill over full screen |  | - | - |  |
| 4b menu-bar only |  | - | - |  |
| Microphone first-run prompt |  | - | - |  |
| 5 read aloud + Esc | - |  | - |  |
| 5 modifier cases (Cmd, held > 1 s) | - |  | - |  |
| 6 H1 uiohook grant/fallback |  | - | - |  |
| 6 H2 hold to talk |  | - | - |  |
| 7 packaged (optional) |  | - | - |  |
