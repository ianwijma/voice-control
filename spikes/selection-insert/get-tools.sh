#!/usr/bin/env bash
# No-sudo tool fetch for the spike: downloads the Ubuntu/Debian packages and
# unpacks them into ./.tools (gitignored). Nothing is installed system-wide.
# Also installs Electron into ./node_modules (gitignored).
# Best effort: a missing package, npm or network only prints a warning.
# The tests then report the missing tool as "not tested: <reason>".
cd "$(dirname "$0")" || exit 0
mkdir -p .tools/debs .tools/root
for pkg in wl-clipboard xclip xdotool libxdo3 ydotool wtype; do
  (cd .tools/debs && apt download "$pkg" >/dev/null 2>&1) \
    || echo "WARN: could not download $pkg (apt download)"
done
for d in .tools/debs/*.deb; do
  [ -e "$d" ] && { dpkg -x "$d" .tools/root || echo "WARN: could not unpack $d"; }
done
if [ ! -x node_modules/.bin/electron ]; then
  if command -v npm >/dev/null; then
    npm install --no-audit --no-fund || echo "WARN: npm install failed (no Electron rows)"
  else
    echo "WARN: npm missing (no Electron rows)"
  fi
fi
echo "tools in $(pwd)/.tools/root/usr/bin:"
ls .tools/root/usr/bin 2>/dev/null || echo "(none)"
exit 0
