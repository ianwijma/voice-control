# MVP smoke: what needs a person

Automated smoke (GNOME 50 Wayland, fake mic file, injected keys) passed: dictation with Claude and Codex into Text Editor, Firefox and Ptyxis; read-aloud speak/pause/resume/Esc; live accent, voice and shortcut changes. What it cannot prove is below. Run each on a real session with real keys. Keep volume low.

Setup: `pnpm start`, open Settings, save Deepgram and Cartesia keys. Default Ctrl+Alt+D clashes with GNOME show-desktop: pick another dictation shortcut first (for example Ctrl+Alt+Shift+9).

## Checklist

1. Live microphone dictation
   - Focus a text field, press the dictation shortcut, say a sentence with an "uh" and a self-correction, press it again.
   - Pass: the cleaned sentence (no "uh", correction applied) appears in the field within a few seconds, and your previous clipboard is back (plain text only; an image or file in the clipboard is not restored).
2. Listening by ear (read-aloud)
   - Select a paragraph (5+ sentences), press the read-aloud shortcut.
   - Pass: you hear the whole paragraph in natural speech with no gaps or cut-off after the first sentence.
3. Pause and resume by ear
   - While reading, press the shortcut once, then again.
   - Pass: audio stops at once, then continues from the same spot.
4. Real Esc key
   - While reading, press the physical Esc key.
   - Pass: audio stops at once, the pill disappears, and Esc works normally in other apps afterwards.
5. Overlay accent colours
   - Change both accent colours in Settings while a pill is showing.
   - Pass: wave and progress bar change colour straight away, no restart.
6. Shortcut change
   - Change a shortcut in Settings, press the new keys, then the old keys.
   - Pass: the new keys work, the old keys do nothing.
7. Wrong-key and offline errors
   - Remove the Cartesia key, try read-aloud. Disconnect the network, try dictation.
   - Pass: the pill shows a short error and hides itself; the app keeps working.
8. X11 session (only if one ever exists)
   - Repeat 1 to 4 on GNOME on Xorg or another X11 desktop.
   - Pass: same results. Until then X11 is unverified (decision 24).
9. After quitting
   - Quit from the tray, run `dconf list /org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/`.
   - Pass: no `voice-control-*` entries remain.
10. ElevenLabs read-aloud
   - Save an ElevenLabs key in Settings, pick ElevenLabs and a voice in the TTS picker, select a paragraph, press the read-aloud shortcut.
   - Pass: you hear that voice, natural, with pause/resume and Esc working. Repeat at speed 0.8 and at 1.2.
   - ElevenLabs accepts only speed 0.7-1.2: at 1.5 you should hear the same pace as 1.2, not an error.
   - Automated (2026-12-14, `VC_TTS_PROVIDER=elevenlabs pnpm task read-aloud`): audio, progress to 1, pause/resume/stop pass at 0.8, 1 and 1.2. Not proven: how it sounds.
