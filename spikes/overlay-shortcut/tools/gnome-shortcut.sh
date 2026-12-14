#!/usr/bin/env bash
# Option B helper: add / remove GNOME custom shortcuts that call the running overlay via the CLI.
#   tools/gnome-shortcut.sh add <command-prefix> [esc]   (esc: also bind bare Escape -> --stop) e.g. "/path/electron /path/app --ozone-platform=x11"
#   tools/gnome-shortcut.sh remove
# add: Ctrl+Alt+U -> <prefix> --toggle-stt, Ctrl+Alt+I -> <prefix> --stop
# remove: restores the custom-keybindings list saved by add (exact previous value, or unset).
set -eu
BASE=/org/gnome/settings-daemon/plugins/media-keys
LIST=$BASE/custom-keybindings
SAVE=/tmp/voice-control-s1-keybindings.saved
case $1 in
  add)
    prefix=$2
    old=$(dconf read $LIST)
    printf '%s' "$old" > "$SAVE"
    specs=("s1toggle|<Control><Alt>u|--toggle-stt" "s1stop|<Control><Alt>i|--stop")
    [ "${3:-}" = esc ] && specs+=("s1esc|Escape|--stop")
    for spec in "${specs[@]}"; do
      IFS='|' read -r id key arg <<<"$spec"
      dconf write $LIST/$id/name "'S1 spike $arg'"
      dconf write $LIST/$id/command "'$prefix $arg'"
      dconf write $LIST/$id/binding "'$key'"
    done
    entries="'$LIST/s1toggle/', '$LIST/s1stop/'"
    [ "${3:-}" = esc ] && entries="$entries, '$LIST/s1esc/'"
    if [ -z "$old" ] || [ "$old" = "@as []" ]; then new="[$entries]"; else new="${old%]}, $entries]"; fi
    dconf write $LIST "$new"
    echo "added; previous value: '${old:-<unset>}'"
    ;;
  remove)
    old=$(cat "$SAVE" 2>/dev/null || true)
    if [ -z "$old" ]; then dconf reset $LIST; else dconf write $LIST "$old"; fi
    dconf reset -f $LIST/s1toggle/
    dconf reset -f $LIST/s1stop/
    dconf reset -f $LIST/s1esc/
    rm -f "$SAVE"
    echo "removed; restored: '${old:-<unset>}'"
    ;;
esac
