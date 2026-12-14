<img src="assets/icon.svg" width="96" height="96" alt="Voice Control logo">

# Voice Control

Voice to text and text to voice, in one app.

> Status: early. Builds are attached to [GitHub Releases](../../releases) once the first release is out.

## Install

Download a file from the latest release. Check it with `sha256sum -c SHA256SUMS --ignore-missing`.

| System | File | How |
| --- | --- | --- |
| Ubuntu / Debian (x86_64) | `voice-control-X.Y.Z-linux-x86_64.deb` | `sudo apt install ./voice-control-X.Y.Z-linux-x86_64.deb`. Adds the app, its `.desktop` entry, an AppArmor profile (so the Chromium sandbox works on Ubuntu 24.04+) and `voice-control` on your PATH. |
| Any Linux (x86_64) | `voice-control-X.Y.Z-linux-x86_64.AppImage` | `chmod +x` it and run it. It cannot install the AppArmor profile: on Ubuntu 24.04+ start it with `--no-sandbox` if it aborts with a sandbox error (the AppImage adds the flag itself when it finds user namespaces blocked; it turns the Chromium sandbox off). Needs FUSE 2, or run it with `--appimage-extract-and-run`. |
| macOS (Apple silicon, Intel) | `voice-control-X.Y.Z-macos-arm64.dmg`, `-macos-x86_64.dmg` | **Unsigned and untested.** Gatekeeper blocks it: run `xattr -dr com.apple.quarantine /Applications/voice-control.app`, or right-click the app and choose Open. Typing and hold-to-talk need the Accessibility permission. |

Maintainers: [docs/releasing.md](docs/releasing.md).

## What it does

| Direction | What you get |
| --- | --- |
| Voice → text | Speak, and your words become text |
| Text → voice | Give it text, and it reads it out loud |

## Logo

A fist gripping a sound wave: you control the voice.
The source is [assets/icon.svg](assets/icon.svg).

---

Created in [T3 Code](https://t3.codes).
