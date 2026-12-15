#!/usr/bin/env bash
# Sourced by the release scripts: the build targets and the release file names.
# Keep TARGETS in sync with the `package` matrix in .github/workflows/release.yml, and the file names with
# `asset_name` in install.sh (it downloads the AppImage and the dmgs).
# shellcheck disable=SC2034 # this file is sourced, the scripts that source it use TARGETS
TARGETS=(
  linux-x86_64
  macos-arm64
  macos-x86_64
)

# asset_names <version> <target>  ->  the release file names of that target, one per line
asset_names() {
  case "$2" in
    linux-x86_64)
      echo "voice-control-$1-linux-x86_64.deb"
      echo "voice-control-$1-linux-x86_64.AppImage"
      ;;
    macos-arm64 | macos-x86_64)
      echo "voice-control-$1-$2.dmg"
      ;;
    *)
      echo "Unknown target: $2" >&2
      return 1
      ;;
  esac
}
