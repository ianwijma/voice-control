#!/usr/bin/env bash
# One command for spike S2. Run it inside the session you want to test
# (GNOME Wayland or GNOME on Xorg). Opens and closes its own windows:
# gnome-text-editor, Firefox (own profile), Ptyxis. Do not touch the
# keyboard or mouse while it runs (about 3 minutes).
#
#   spikes/selection-insert/run.sh          # all apps, all methods
#   spikes/selection-insert/run.sh table    # print the last results
set -euo pipefail
cd "$(dirname "$0")"
if [ ! -x .tools/root/usr/bin/xclip ] || [ ! -x node_modules/.bin/electron ]; then
  ./get-tools.sh
fi
exec python3 s2_test.py "${@:-all}"
