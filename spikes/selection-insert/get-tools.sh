#!/usr/bin/env bash
# No-sudo tool fetch for the spike: downloads the Ubuntu/Debian packages and
# unpacks them into ./.tools (gitignored). Nothing is installed system-wide.
# Also installs Electron into ./node_modules (gitignored).
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p .tools/debs .tools/root
(
  cd .tools/debs
  apt download wl-clipboard xclip xdotool libxdo3 ydotool wtype
)
for d in .tools/debs/*.deb; do dpkg -x "$d" .tools/root; done
[ -x node_modules/.bin/electron ] || npm install --no-audit --no-fund
echo "tools in $(pwd)/.tools/root/usr/bin:"
ls .tools/root/usr/bin
