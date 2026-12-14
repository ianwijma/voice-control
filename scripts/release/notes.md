## Install

| System | File | How |
| --- | --- | --- |
| Ubuntu / Debian (x86_64) | `voice-control-X.Y.Z-linux-x86_64.deb` | `sudo apt install ./voice-control-X.Y.Z-linux-x86_64.deb`. Installs the app, the `.desktop` entry, the AppArmor profile (so Chromium's sandbox works on Ubuntu 24.04+) and `voice-control` on your PATH. |
| Any Linux (x86_64) | `voice-control-X.Y.Z-linux-x86_64.AppImage` | `chmod +x` it and run it. It cannot install the AppArmor profile: on Ubuntu 24.04+ start it with `--no-sandbox` if it aborts with a sandbox error (the AppImage adds the flag itself when it finds user namespaces blocked; it turns the Chromium sandbox off). Needs FUSE 2; without it run `--appimage-extract-and-run`. |
| macOS (Apple silicon / Intel) | `voice-control-X.Y.Z-macos-arm64.dmg` / `-macos-x86_64.dmg` | **Unsigned and untested.** Open the dmg and drag the app to Applications. Gatekeeper blocks it: run `xattr -dr com.apple.quarantine /Applications/voice-control.app`, or right-click the app and choose Open. |

Check a download: `sha256sum -c SHA256SUMS --ignore-missing`.
