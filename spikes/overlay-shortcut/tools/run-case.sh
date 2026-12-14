#!/usr/bin/env bash
# One short desktop test case. Run it under the shared desktop lock:
#   flock /tmp/voice-control-desktop.lock tools/run-case.sh <tag> "<key chords>" [overlay flags...]
# Starts the stand-in editor (native Wayland; EDITOR_KIND=gtk (default) or electron), then the overlay with the given flags, injects the key
# chords (see inject-keys.py; 'shot' = screenshot, 'cli:<flag>' = second instance with that flag),
# then closes both. Logs: logs/<tag>.log and logs/<tag>-editor.log. Shots: shots/<tag>-N.png
set -u
cd "$(dirname "$0")/.."
tag=$1; keys=$2; shift 2
E=node_modules/.bin/electron
mkdir -p logs shots
rm -f "logs/$tag.log" "logs/$tag-editor.log"
if [ "${EDITOR_KIND:-gtk}" = gtk ]; then
  python3 tools/gtk-editor.py "logs/$tag-editor.log" 40 >"logs/$tag-editor.out" 2>&1 &
else
  $E . --ozone-platform=wayland --role=editor --tag="$tag-editor" --exit-after=40000 >"logs/$tag-editor.out" 2>&1 &
fi
ed=$!
sleep 2.5
$E . "$@" --tag="$tag" --exit-after=40000 >"logs/$tag.out" 2>&1 &
ov=$!
sleep 3.5
n=0
for k in $keys; do
  case $k in
    shot) n=$((n+1)); python3 tools/screenshot.py "shots/$tag-$n.png" >/dev/null 2>&1 || echo "shot failed";;
    cli:*) $E . "$@" --tag="$tag-cli" "--${k#cli:}" >/dev/null 2>&1; sleep 0.6;;
    *) python3 tools/inject-keys.py "$k" >/dev/null;;
  esac
done
sleep 0.5
kill $ov $ed 2>/dev/null; sleep 0.5; kill -9 $ov $ed 2>/dev/null
wait 2>/dev/null
echo "done $tag"
