<img src="assets/icon.svg" width="96" height="96" alt="Voice Control logo">

# Voice Control

Voice to text and text to voice, in one app.

> Status: early. Builds are attached to [GitHub Releases](../../releases) once the first release is out.

## Install

```sh
curl -fsSL https://raw.githubusercontent.com/ianwijma/voice-control/main/install.sh | sh
```

Installs the latest release without sudo, on Linux (x86_64) and macOS. Run it again to upgrade.

| System | What you get |
| --- | --- |
| Linux (x86_64) | `voice-control` in `~/.local/bin`, the app unpacked in `~/.local/share/voice-control` (no FUSE needed), an app-menu entry. No AppArmor profile, so on Ubuntu 24.04+ the Chromium sandbox is off: use the `.deb` below if you want it on. |
| macOS | `~/Applications/voice-control.app` and `voice-control` in `~/.local/bin`. **Unsigned and untested**, see the table below. |

Options: `--version X.Y.Z`, `--pre` (release candidates), `--dir PATH`, `--force`, `--dry-run`, `--no-modify-path`, `--help`.
Pass them after `sh -s --`, for example `... | sh -s -- --version 0.1.0`.

### By hand

Download a file from the latest release. Check it with `sha256sum -c SHA256SUMS --ignore-missing`.

| System | File | How |
| --- | --- | --- |
| Ubuntu / Debian (x86_64) | `voice-control-X.Y.Z-linux-x86_64.deb` | `sudo apt install ./voice-control-X.Y.Z-linux-x86_64.deb`. Adds the app, its `.desktop` entry, an AppArmor profile (so the Chromium sandbox works on Ubuntu 24.04+) and `voice-control` on your PATH. |
| Any Linux (x86_64) | `voice-control-X.Y.Z-linux-x86_64.AppImage` | `chmod +x` it and run it. It cannot install the AppArmor profile: on Ubuntu 24.04+ start it with `--no-sandbox` if it aborts with a sandbox error (the AppImage adds the flag itself when it finds user namespaces blocked; it turns the Chromium sandbox off). It needs FUSE 2, which Ubuntu 24.04 does not ship: either `sudo apt install libfuse2t64` and run it normally, or run it with `--appimage-extract-and-run --ozone-platform=x11` (on that path the app does not restart itself into X11, so pass the flag yourself). An AppImage puts nothing on your PATH, so the GNOME shortcuts (`voice-control --toggle-stt`) do not work out of the box. With FUSE 2, add a link: `ln -s "$PWD/voice-control-X.Y.Z-linux-x86_64.AppImage" ~/.local/bin/voice-control` (`~/.local/bin` must be on your PATH; on Ubuntu `~/.profile` adds it at login when the folder exists, so log out and in once if you just created it). Without FUSE 2 the link does not help (the shortcut starts the AppImage without `--appimage-extract-and-run`): use the `.deb`. |
| macOS (Apple silicon, Intel) | `voice-control-X.Y.Z-macos-arm64.dmg`, `-macos-x86_64.dmg` | **Unsigned and untested.** Gatekeeper blocks it. On macOS 15 and later: open the app once, then go to System Settings > Privacy & Security and click "Open Anyway". Or run `xattr -dr com.apple.quarantine /Applications/voice-control.app`. Typing and hold-to-talk need the Accessibility permission. |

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
