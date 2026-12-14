## Install

Linux (x86_64) and macOS, no sudo: `curl -fsSL https://raw.githubusercontent.com/ianwijma/voice-control/main/install.sh | sh`

Or by hand:

| System | File | How |
| --- | --- | --- |
| Ubuntu / Debian (x86_64) | `voice-control-X.Y.Z-linux-x86_64.deb` | `sudo apt install ./voice-control-X.Y.Z-linux-x86_64.deb`. Installs the app, the `.desktop` entry, the AppArmor profile (so Chromium's sandbox works on Ubuntu 24.04+) and `voice-control` on your PATH. |
| Any Linux (x86_64) | `voice-control-X.Y.Z-linux-x86_64.AppImage` | `chmod +x` it and run it. It cannot install the AppArmor profile: on Ubuntu 24.04+ start it with `--no-sandbox` if it aborts with a sandbox error (the AppImage adds the flag itself when it finds user namespaces blocked; it turns the Chromium sandbox off). It needs FUSE 2, which Ubuntu 24.04 does not ship: either `sudo apt install libfuse2t64` and run it normally, or run it with `--appimage-extract-and-run --ozone-platform=x11` (on that path the app does not restart itself into X11, so pass the flag yourself). An AppImage puts nothing on your PATH, so the GNOME shortcuts (`voice-control --toggle-stt`) do not work out of the box. With FUSE 2, add a link: `ln -s "$PWD/voice-control-X.Y.Z-linux-x86_64.AppImage" ~/.local/bin/voice-control` (`~/.local/bin` must be on your PATH; on Ubuntu `~/.profile` adds it at login when the folder exists, so log out and in once if you just created it). Without FUSE 2 the link does not help (the shortcut starts the AppImage without `--appimage-extract-and-run`): use the `.deb`. |
| macOS (Apple silicon / Intel) | `voice-control-X.Y.Z-macos-arm64.dmg` / `-macos-x86_64.dmg` | **Unsigned and untested.** Open the dmg and drag the app to Applications. Gatekeeper blocks it. On macOS 15 and later: open the app once, then go to System Settings > Privacy & Security and click "Open Anyway". Or run `xattr -dr com.apple.quarantine /Applications/voice-control.app`. |

Check a download: `sha256sum -c SHA256SUMS --ignore-missing`.
