#!/bin/sh
# install-script template v3
# Canonical installer: only the CONFIG block below is project-specific. Everything outside it is identical in every
# repository (validate.sh diffs it against the template). Do not edit outside the block; change the template instead
# and bump the version marker above.
# Rule for the body: every environment variable may be unset (containers, `env -i`, cron): write ${HOME:-}, ${SHELL:-},
# ${PATH:-}, ${TMPDIR:-/tmp}, never a bare $HOME / $SHELL / $PATH.
set -eu
# pipefail is not POSIX but dash 0.5.12+, bash and zsh have it. Use it where available.
# shellcheck disable=SC3040
(set -o pipefail) 2>/dev/null && set -o pipefail || true

# ==== CONFIG START (project-specific; derive every value from `gh release view --json assets`, never guess) ====
# Installs the latest released voice-control from GitHub Releases. No sudo.
#
#   curl -fsSL https://raw.githubusercontent.com/ianwijma/voice-control/main/install.sh | sh
#   curl -fsSL https://raw.githubusercontent.com/ianwijma/voice-control/main/install.sh | sh -s -- --version 0.1.0
#
# Environment: VOICE_CONTROL_VERSION, VOICE_CONTROL_INSTALL_DIR, VOICE_CONTROL_PRE, VOICE_CONTROL_NO_MODIFY_PATH.
# Linux x86_64 (glibc) and macOS (x86_64, arm64). Windows: not supported.
#
# voice-control is a desktop app, not a single binary. What ends up where:
#   <dir>/voice-control                       a small launcher script (the only file in the install dir, default ~/.local/bin)
#   Linux:  ~/.local/share/voice-control/app-X.Y.Z/   the unpacked AppImage (so it needs neither FUSE nor root)
#           ~/.local/share/applications/com.voicecontrol.VoiceControl.desktop   the app-menu entry
#   macOS:  ~/Applications/voice-control.app  copied out of the dmg
# Uninstall: delete those paths.
# The release file names come from scripts/release/targets.sh: keep asset_name below in sync with it.
repo="ianwijma/voice-control"
bin="voice-control"
tag_prefix="v"                 # release tags look like v1.2.3; "" when they have no prefix
sums_name="SHA256SUMS"         # the published checksum file; "" ONLY if the release really has none
version_arg="--version"        # answered by the launcher itself: the app has no --version and would open its window
identity_pattern='^voice-control [0-9]' # the launcher prints "voice-control X.Y.Z"
default_dir=".local/bin"       # relative to $HOME, or an absolute path
extra_tools="sed"              # per-system tools (bash, hdiutil) are checked in extract_archive
bin_in_archive="launcher"      # extract_archive writes the launcher here
allow_pre="1"                  # release candidates (vX.Y.Z-rc.N) are GitHub pre-releases
modify_path="1"                # "1": add the install dir to the shell startup file when it is not on PATH (--no-modify-path opts out)
env_version="${VOICE_CONTROL_VERSION:-}"
env_dir="${VOICE_CONTROL_INSTALL_DIR:-}"
env_pre="${VOICE_CONTROL_PRE:-}"
env_no_path="${VOICE_CONTROL_NO_MODIFY_PATH:-}"
usage_extra=""                 # extra lines for --help, one per project flag
vc_desktop_id="com.voicecontrol.VoiceControl" # the app id: the .desktop file must have this name (portal, GNOME shortcuts)

# asset_name: the release file name for ${os}/${arch}/${version}. os is linux|darwin, arch is x86_64|aarch64.
# A platform the release does not ship must die with a clear message, not 404 later.
asset_name() {
  case "${os}-${arch}" in
    linux-x86_64)
      # The app is Electron, built against glibc: it cannot run on musl (Alpine).
      case "$(ldd --version 2>&1 || true)" in
        *musl*) die "${bin} needs a glibc Linux; this system uses musl (Alpine). There is no build for it." ;;
      esac
      printf '%s\n' "${bin}-${version}-linux-x86_64.AppImage"
      ;;
    darwin-x86_64) printf '%s\n' "${bin}-${version}-macos-x86_64.dmg" ;;
    darwin-aarch64) printf '%s\n' "${bin}-${version}-macos-arm64.dmg" ;;
    linux-aarch64) die "${bin} ${version} has no Linux arm64 build (Linux is x86_64 only). See https://github.com/${repo}/releases" ;;
    *) die "${bin} ${version} has no published build for ${os}/${arch}" ;;
  esac
}

# vc_quote <text>: the text with every ' escaped, for use inside '...' in the launcher.
vc_quote() { printf '%s\n' "$1" | sed "s/'/'\\\\''/g"; }

# extract_archive <archive> <dir>: puts the app in place and writes the launcher to "<dir>/${bin_in_archive}".
# Sets vc_root (the folder that holds the app), vc_app (the app itself) and vc_exec (what the launcher starts).
extract_archive() {
  case "$os" in
    linux)
      need bash # the AppRun script inside the AppImage is a bash script
      if [ -n "${XDG_DATA_HOME:-}" ]; then vc_root="${XDG_DATA_HOME}/${bin}"
      elif [ -n "${HOME:-}" ]; then vc_root="${HOME}/.local/share/${bin}"
      else vc_root="${dir}/.${bin}-app"; fi
      vc_app="${vc_root}/app-${version}"
      vc_exec="${vc_app}/AppRun"
      ;;
    *)
      need hdiutil
      if [ -n "${HOME:-}" ]; then vc_root="${HOME}/Applications"; else vc_root="$dir"; fi
      vc_app="${vc_root}/${bin}.app"
      vc_exec="${vc_app}/Contents/MacOS/${bin}"
      ;;
  esac
  mkdir -p "$vc_root" 2>/dev/null || die "cannot create ${vc_root}"
  [ -w "$vc_root" ] || die "${vc_root} is not writable"

  # Unpack next to the destination (same filesystem), then rename into place.
  vc_stage="${vc_root}/.${bin}.new.$$"
  rm -rf "$vc_stage"
  mkdir "$vc_stage"
  if [ "$os" = linux ]; then
    # `--appimage-extract` unpacks to ./squashfs-root. It needs no FUSE and does not start the app.
    chmod +x "$1"
    if ! (cd "$vc_stage" && "$1" --appimage-extract >/dev/null 2>&1) || [ ! -f "$vc_stage/squashfs-root/AppRun" ]; then
      rm -rf "$vc_stage"
      die "could not unpack ${asset} (is the temporary folder mounted noexec? set TMPDIR to another folder); nothing was installed"
    fi
    vc_new="$vc_stage/squashfs-root"
    chmod 755 "$vc_new" # the unpacked root is 0700, which hides the icon from the desktop
  else
    mkdir "$2/mnt"
    if ! hdiutil attach -nobrowse -readonly -noautoopen -mountpoint "$2/mnt" "$1" >/dev/null; then
      rm -rf "$vc_stage"
      die "could not open ${asset}; nothing was installed"
    fi
    vc_ok=1
    cp -R "$2/mnt/${bin}.app" "$vc_stage/" || vc_ok=""
    hdiutil detach "$2/mnt" -force >/dev/null 2>&1 || true
    if [ -z "$vc_ok" ] || [ ! -f "$vc_stage/${bin}.app/Contents/MacOS/${bin}" ]; then
      rm -rf "$vc_stage"
      die "${asset} does not contain ${bin}.app; nothing was installed"
    fi
    vc_new="$vc_stage/${bin}.app"
    xattr -dr com.apple.quarantine "$vc_new" >/dev/null 2>&1 || true
  fi
  rm -rf "${vc_app}.old"
  if [ -e "$vc_app" ]; then mv "$vc_app" "${vc_app}.old"; fi
  mv "$vc_new" "$vc_app"
  rm -rf "${vc_app}.old" "$vc_stage"

  # The launcher. It answers --version itself (and fails when the app is gone, so a re-run installs again).
  # VC_LAUNCHER is what the app writes into the GNOME shortcuts: an absolute path works without ~/.local/bin on PATH.
  # shellcheck disable=SC2016 # the launcher's own variables must not expand here
  {
    printf '%s\n' '#!/bin/sh' "# ${bin} ${version} launcher, written by install.sh (https://github.com/${repo}). Run install.sh again to upgrade."
    printf "app='%s'\n" "$(vc_quote "$vc_exec")"
    printf "self='%s'\n" "$(vc_quote "${dir}/${bin}")"
    printf '%s\n' 'if [ ! -x "$app" ]; then echo "voice-control: $app is missing; run install.sh again" >&2; exit 1; fi'
    printf '%s\n' "if [ \$# -eq 1 ] && [ \"\$1\" = --version ]; then echo \"${bin} ${version}\"; exit 0; fi"
    printf '%s\n' 'VC_LAUNCHER="${VC_LAUNCHER:-$self}"' 'export VC_LAUNCHER' 'exec "$app" "$@"'
  } > "$2/$bin_in_archive"
}

# extra_flag <args...>: handle a project-specific flag. On a match set extra_consumed to the number of arguments used
# (1 for a switch, 2 for a flag with a value) and return 0. Keep the project's existing flags working here.
extra_flag() { return 1; }

# vc_desktop_entry: the app-menu entry (Linux). Taken from the AppImage, pointed at the launcher and the unpacked icon.
vc_desktop_entry() {
  if [ -n "${XDG_DATA_HOME:-}" ]; then vc_apps="${XDG_DATA_HOME}/applications"
  elif [ -n "${HOME:-}" ]; then vc_apps="${HOME}/.local/share/applications"
  else return 0; fi
  [ -f "${vc_app}/${vc_desktop_id}.desktop" ] || return 0
  # Exec= has its own quoting rules and the paths go through sed: only plain paths are written.
  case "${dir}/${bin}${vc_app}" in
    *[!A-Za-z0-9/._-]*)
      say "Note: no app-menu entry was written (the install path has spaces or special characters). Start it with ${dir}/${bin}."
      return 0
      ;;
  esac
  vc_entry="${vc_apps}/${vc_desktop_id}.desktop"
  if mkdir -p "$vc_apps" 2>/dev/null && sed -e "s|^Exec=AppRun[^%]*|Exec=${dir}/${bin} |" -e "s|^Exec=${bin} |Exec=${dir}/${bin} |" \
    -e "s|^Icon=.*|Icon=${vc_app}/${bin}.png|" "${vc_app}/${vc_desktop_id}.desktop" > "${vc_entry}.new" 2>/dev/null \
    && mv -f "${vc_entry}.new" "$vc_entry"; then
    say "App-menu entry: ${vc_entry}"
  else
    rm -f "${vc_entry}.new" 2>/dev/null || true
    say "Note: could not write the app-menu entry ${vc_entry}. Start it with ${dir}/${bin}."
  fi
}

# post_install: runs after a successful install and the PATH step (e.g. check for tools the program needs).
post_install() {
  if [ "$os" = linux ]; then
    # Older unpacked versions go, except the one that was just replaced: it may still be running.
    for vc_old in "$vc_root"/app-*; do
      [ -d "$vc_old" ] || continue
      if [ "$vc_old" != "$vc_app" ] && [ "$vc_old" != "${vc_root}/app-${current:-}" ]; then rm -rf "$vc_old"; fi
    done
    vc_desktop_entry
    vc_missing="$(ldd "${vc_app}/${bin}" 2>/dev/null | sed -n 's/^[[:space:]]*\([^ ]*\) => not found.*/\1/p' | tr '\n' ' ')" || vc_missing=""
    if [ -n "$vc_missing" ]; then
      say "Warning: system libraries the app needs are missing: ${vc_missing}"
      say "On Debian/Ubuntu the .deb from https://github.com/${repo}/releases installs them."
    fi
    for vc_tool in dconf xdotool; do
      command -v "$vc_tool" >/dev/null 2>&1 || say "Note: \`${vc_tool}\` was not found; the app uses it (Debian/Ubuntu: sudo apt install dconf-cli xdotool)."
    done
    say "The Chromium sandbox may be off on Ubuntu 24.04+ (no AppArmor profile without root); the .deb installs one."
  else
    say "The app is at ${vc_app}. It is unsigned: if macOS blocks it, open System Settings > Privacy & Security and click \"Open Anyway\"."
    say "Typing and hold-to-talk need the Accessibility permission."
  fi
  if [ -n "${current:-}" ]; then say "If ${bin} is running, quit and start it again to use v${version}."; fi
}
# ==== CONFIG END ====

# The whole script is one function, called on the last line: a download cut off halfway runs nothing.
main() {
  version="$env_version"
  dir="$env_dir"
  pre="$env_pre"
  no_path="$env_no_path"
  dry_run=""
  force=""
  extra_consumed=0
  tmp="" # global on purpose: the cleanup trap reads it when it runs

  while [ $# -gt 0 ]; do
    case "$1" in
      --version) [ $# -ge 2 ] || die "--version needs a value"; version="$2"; shift ;;
      --dir) [ $# -ge 2 ] || die "--dir needs a value"; dir="$2"; shift ;;
      --force) force=1 ;;
      --dry-run) dry_run=1 ;;
      --no-modify-path) no_path=1 ;;
      --pre)
        [ -n "$allow_pre" ] || die "unknown option: $1 (try --help)"
        pre=1
        ;;
      -h | --help) usage; return 0 ;;
      *)
        extra_consumed=0
        extra_flag "$@" || true
        [ "$extra_consumed" -gt 0 ] || die "unknown option: $1 (try --help)"
        shift $((extra_consumed - 1))
        ;;
    esac
    shift
  done

  # An explicit --dir / env always wins. Otherwise upgrade the copy already on PATH, but only when it is proven ours
  # (install receipt, plus identity_pattern when set), so an unrelated program with the same name is never overwritten.
  if [ -z "$dir" ]; then
    dir="$(existing_install_dir)" || dir=""
  fi
  if [ -z "$dir" ]; then
    case "$default_dir" in
      /*) dir="$default_dir" ;;
      *) [ -n "${HOME:-}" ] || die "HOME is not set; pass --dir PATH"; dir="${HOME}/${default_dir}" ;;
    esac
  fi
  case "$dir" in
    /*) ;;
    *) dir="${PWD:-.}/${dir}" ;;
  esac

  need uname
  need mktemp
  for t in $extra_tools; do need "$t"; done
  detect_platform

  if [ -z "$version" ]; then
    if [ -n "$pre" ]; then
      # An explicit pre-release request never falls back to stable: latest_prerelease explains the failure.
      version="$(latest_prerelease)" || exit 1
    else
      version="$(latest_version)" || die "could not find the latest release of ${repo} (does it have a published, non-draft, non-pre-release release?)"
    fi
  fi
  version="${version#"$tag_prefix"}"
  # Only plain version characters: the value ends up in a URL and a file name.
  case "$version" in
    [0-9]*) ;;
    *) die "not a version: ${version}" ;;
  esac
  case "$version" in
    *[!0-9A-Za-z._+-]*) die "not a version: ${version}" ;;
  esac

  asset="$(asset_name)"
  base="https://github.com/${repo}/releases/download/${tag_prefix}${version}"
  say "Installing ${bin} ${version} for ${os}/${arch}"
  if [ -n "$dry_run" ]; then
    say "${base}/${asset}"
    return 0
  fi

  # Compare with what is installed. Unreadable version (old build, binary will not run): just reinstall.
  current=""
  had_old=""
  if [ -f "$dir/$bin" ]; then
    had_old=1
    current="$(installed_version "$dir/$bin")" || current=""
  fi
  if [ -n "$current" ] && [ "$current" = "$version" ] && [ -z "$force" ]; then
    say "${bin} is already up to date (v${version}) at ${dir}/${bin}. Use --force to reinstall."
    return 0
  fi

  # A different program with the same name is on PATH: leave it alone, install to the chosen dir, and say so.
  other="$(command -v "$bin" 2>/dev/null || true)"
  if [ -n "$other" ] && [ "$other" != "$dir/$bin" ]; then
    say "Note: another ${bin} is already on your PATH at ${other} (not installed by this script). It is left alone; this one goes to ${dir}/${bin} and may shadow it, or be shadowed by it."
  fi

  check_install_dir
  tmp="$(mktemp -d "${TMPDIR:-/tmp}/${bin}-install.XXXXXX")" || die "could not create a temporary directory"
  trap cleanup EXIT
  trap 'exit 1' HUP INT TERM

  fetch "${base}/${asset}" "$tmp/$asset" || die "could not download ${base}/${asset} (is there a build of ${version} for ${os}/${arch}?)"

  if [ -n "$sums_name" ]; then
    fetch "${base}/${sums_name}" "$tmp/$sums_name" || die "could not download ${sums_name}"
    want="$(awk -v f="$asset" '{ n = $2; sub(/^\*/, "", n); if (n == f) { print $1; exit } }' "$tmp/$sums_name")"
    [ -n "$want" ] || die "${sums_name} has no entry for ${asset}"
    got="$(sha256_of "$tmp/$asset")"
    [ "$want" = "$got" ] || die "checksum mismatch for ${asset}; nothing was installed"
  else
    say "Warning: this release publishes no checksums, so the download is not verified."
  fi

  mkdir "$tmp/out"
  extract_archive "$tmp/$asset" "$tmp/out"
  src="$tmp/out/$bin_in_archive"
  [ -f "$src" ] || die "${asset} does not contain ${bin_in_archive}"

  # Stage next to the destination (same filesystem), test it, then rename: a failed install never leaves a half-written
  # file. rename(2) over the old file also works while the old binary is running (never write into it in place).
  staged="$dir/.${bin}.new.$$"
  cp "$src" "$staged"
  chmod 755 "$staged"
  # macOS: files fetched with curl are not quarantined, but a browser download of this binary would be. Harmless if absent.
  if [ "$os" = darwin ]; then xattr -d com.apple.quarantine "$staged" >/dev/null 2>&1 || true; fi
  if ! "$staged" "$version_arg" >/dev/null 2>&1; then
    rm -f "$staged"
    die "the downloaded ${bin} does not run on this machine; nothing was installed"
  fi
  # When the binary can report its version it must be the one we meant to install.
  reported="$(installed_version "$staged")" || reported=""
  if [ -n "$reported" ] && [ "$reported" != "$version" ]; then
    rm -f "$staged"
    die "the downloaded ${bin} reports version ${reported}, expected ${version}; nothing was replaced"
  fi
  mv -f "$staged" "$dir/$bin"

  if [ -n "$current" ] && [ "$current" != "$version" ]; then say "${bin} upgraded v${current} -> v${version} at ${dir}/${bin}"
  elif [ -n "$had_old" ]; then say "${bin} reinstalled v${version} at ${dir}/${bin}"
  else say "${bin} installed v${version} at ${dir}/${bin}"; fi
  record_receipt
  case ":${PATH:-}:" in
    *":${dir}:"*) ;;
    *) if [ -n "$modify_path" ] && [ -z "$no_path" ] && [ -n "${HOME:-}" ]; then add_to_path "$dir"; fi ;;
  esac
  post_install
  path_hint
}

usage() {
  say "Usage: install.sh [--version X.Y.Z] [--dir PATH] [--force] [--dry-run]"
  say "  --version X.Y.Z  install exactly this version (default: the latest release)"
  say "  --dir PATH       install into PATH (default: where this installer put it before, else ~/${default_dir})"
  say "  --force          reinstall even when this version is already installed"
  say "  --dry-run        print the download URL and stop"
  if [ -n "$allow_pre" ]; then say "  --pre            install the newest release including pre-releases (GITHUB_TOKEN lifts the API rate limit)"; fi
  if [ -n "$modify_path" ]; then say "  --no-modify-path do not add the install directory to your shell's startup file"; fi
  if [ -n "$usage_extra" ]; then say "$usage_extra"; fi
}

say() { printf '%s\n' "$*"; }
die() { printf 'install.sh: %s\n' "$*" >&2; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || die "\`$1\` is required but was not found"; }

# $tmp is read when the trap fires, so a quote or space in the path cannot break it.
cleanup() { if [ -n "${tmp:-}" ]; then rm -rf "$tmp"; fi; }

# detect_platform: sets os (linux|darwin) and arch (x86_64|aarch64).
detect_platform() {
  case "$(uname -s)" in
    Linux) os=linux ;;
    Darwin) os=darwin ;;
    MINGW* | MSYS* | CYGWIN*) die "native Windows is not supported. Run this inside WSL: https://learn.microsoft.com/windows/wsl/install" ;;
    *) die "unsupported system: $(uname -s). Supported: Linux and macOS (Windows: WSL)." ;;
  esac
  case "$(uname -m)" in
    x86_64 | amd64) arch=x86_64 ;;
    arm64 | aarch64) arch=aarch64 ;;
    *) die "unsupported processor: $(uname -m). Supported: x86_64 and arm64." ;;
  esac
  # An Intel shell running under Rosetta 2 on an Apple silicon Mac reports x86_64. Install the native build.
  if [ "$os" = darwin ] && [ "$arch" = x86_64 ]; then
    if [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" = 1 ]; then arch=aarch64; fi
  fi
  # WSL is Linux here. Pitfalls: /mnt/c is slow and loses the exec bit (check_install_dir), and a Windows binary of the
  # same name earlier on PATH can shadow the install (path_hint).
}

# The install receipt lists every path this installer put a ${bin} at. It is what proves a copy on PATH is ours.
receipt_file() {
  rbase="${XDG_STATE_HOME:-}"
  if [ -z "$rbase" ]; then
    [ -n "${HOME:-}" ] || return 1
    rbase="${HOME}/.local/state"
  fi
  printf '%s\n' "${rbase}/${bin}-install/receipt"
}

record_receipt() {
  rfile="$(receipt_file)" || return 0
  if [ -f "$rfile" ] && grep -qxF -- "$dir/$bin" "$rfile"; then return 0; fi
  { mkdir -p "${rfile%/*}" && printf '%s\n' "$dir/$bin" >> "$rfile"; } 2>/dev/null || true
}

# existing_install_dir: prints the folder of the ${bin} on PATH when it is proven ours: listed in the install receipt,
# a regular file (not a symlink: Homebrew and friends link), in a folder we can write to, and, when identity_pattern is
# set, its version output matches. Anything else (danobi/prr vs ianwijma/prr, a package-manager copy) fails, so the
# default dir is used and path_hint warns about the other copy.
existing_install_dir() {
  found="$(command -v "$bin" 2>/dev/null)" || return 1
  case "$found" in
    /*) ;;
    *) return 1 ;;
  esac
  [ -f "$found" ] && [ ! -L "$found" ] || return 1
  rfile="$(receipt_file)" || return 1
  [ -f "$rfile" ] && grep -qxF -- "$found" "$rfile" || return 1
  if [ -n "$identity_pattern" ]; then
    said="$("$found" "$version_arg" 2>/dev/null)" || return 1
    printf '%s\n' "$said" | grep -E -- "$identity_pattern" >/dev/null || return 1 # no -q: it races with pipefail
  fi
  edir="${found%/*}"
  [ -n "$edir" ] && [ -w "$edir" ] || return 1
  printf '%s\n' "$edir"
}

# installed_version <file>: the version that binary reports, e.g. "0.1.1"; fails when it cannot be read.
installed_version() {
  out="$("$1" "$version_arg" 2>/dev/null)" || return 1
  v="$(printf '%s\n' "$out" | sed -n 's/^[^0-9]*\([0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*[0-9A-Za-z.+-]*\).*/\1/p' | head -n 1)"
  [ -n "$v" ] || return 1
  printf '%s\n' "$v"
}

check_install_dir() {
  case "$dir" in
    /mnt/[a-z]/*) say "Warning: ${dir} is on a Windows drive (WSL). Linux binaries there can be slow or lose their executable bit. Prefer a path under your Linux home." ;;
  esac
  mkdir -p "$dir" 2>/dev/null || die "cannot create ${dir}. Pass --dir PATH to a folder you can write to."
  [ -w "$dir" ] || die "${dir} is not writable. Pass --dir PATH to a folder you can write to (no sudo needed for ~/.local/bin)."
}

# add_to_path <dir>: appends one PATH line to the startup file of the user's shell, once. Needs HOME.
add_to_path() {
  ap_dir="$1"
  ap_shell="${SHELL:-}"
  ap_shell="${ap_shell##*/}"
  # Only the "$HOME/" prefix (or HOME itself) becomes $HOME; /home/ian2/bin must stay as it is when HOME=/home/ian.
  ap_shown="$ap_dir"
  if [ "$HOME" != "/" ]; then
    # shellcheck disable=SC2016 # the literal text $HOME is wanted, it is written to the startup file
    case "$ap_dir" in
      "$HOME") ap_shown='$HOME' ;;
      "${HOME%/}"/*) ap_shown="\$HOME/${ap_dir#"${HOME%/}"/}" ;;
    esac
  fi
  ap_line="export PATH=\"${ap_shown}:\$PATH\""
  ap_now="export PATH=\"${ap_dir}:\$PATH\""
  case "$ap_shell" in
    zsh) ap_rc="${ZDOTDIR:-$HOME}/.zshrc" ;;
    bash)
      ap_rc="$HOME/.bashrc"
      # macOS terminals start bash as a login shell, which reads ~/.bash_profile instead.
      if [ -f "$HOME/.bash_profile" ]; then
        if [ "$os" = darwin ] || [ ! -f "$ap_rc" ]; then ap_rc="$HOME/.bash_profile"; fi
      fi
      ;;
    fish)
      ap_rc="${XDG_CONFIG_HOME:-$HOME/.config}/fish/config.fish"
      ap_line="fish_add_path \"${ap_shown}\""
      ap_now="fish_add_path \"${ap_dir}\""
      ;;
    *) ap_rc="$HOME/.profile" ;;
  esac
  if [ -f "$ap_rc" ] && grep -qF -- "$ap_line" "$ap_rc"; then
    say "${ap_dir} is already set up in ${ap_rc}. Open a new terminal to use ${bin}."
  elif mkdir -p "${ap_rc%/*}" 2>/dev/null && printf '\n# Added by the %s installer\n%s\n' "$bin" "$ap_line" >> "$ap_rc"; then
    say "Added ${ap_dir} to your PATH in ${ap_rc}."
    say "Open a new terminal, or run this now:  ${ap_now}"
  else
    # PATH stays as it is, so the PATH hint that follows prints the line to add by hand.
    say "Could not write ${ap_rc}."
    return 0
  fi
  # New terminals now have the directory first on PATH. Use the same PATH for the checks that follow.
  PATH="${ap_dir}:${PATH:-}"
}

path_hint() {
  case ":${PATH:-}:" in
    *":${dir}:"*) ;;
    *) say "${dir} is not on your PATH. Add this to your shell startup file:  export PATH=\"${dir}:\$PATH\"" ;;
  esac
  # command -v can return a different copy first (another program, an older install, or a Windows .exe via WSL's PATH).
  found="$(command -v "$bin" 2>/dev/null || true)"
  if [ -n "$found" ] && [ "$found" != "$dir/$bin" ]; then
    say "Note: another ${bin} is first on your PATH: ${found}. It was left alone. Run ${dir}/${bin}, or put ${dir} earlier in PATH."
  fi
}

# fetch <url> <file>: https only, TLS 1.2+, retries. curl first, wget as fallback.
fetch() {
  if command -v curl >/dev/null 2>&1; then
    curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --tlsv1.2 \
      --retry 3 --retry-delay 1 --output "$2" "$1"
  elif command -v wget >/dev/null 2>&1; then
    wget --quiet --https-only --tries=3 --output-document="$2" "$1"
  else
    die "curl or wget is required"
  fi
}

# latest_version: newest full release, read from the github.com /releases/latest redirect (no API, no rate limit).
# It lands on .../releases/tag/<tag>; with no full release it lands on .../releases and we fail.
latest_version() {
  url="https://github.com/${repo}/releases/latest"
  if command -v curl >/dev/null 2>&1; then
    final="$(curl --fail --silent --show-error --location --head --proto '=https' --proto-redir '=https' --tlsv1.2 \
      --retry 3 --retry-delay 1 --output /dev/null --write-out '%{url_effective}' "$url")" || return 1
  elif command -v wget >/dev/null 2>&1; then
    final="$(wget --spider --server-response --max-redirect=0 --https-only "$url" 2>&1 | sed -n 's/^ *[Ll]ocation: *//p' | head -n 1 | tr -d '\r')" || true
  else
    die "curl or wget is required"
  fi
  case "$final" in
    */releases/tag/*) tag="${final##*/releases/tag/}" ;;
    *) return 1 ;;
  esac
  [ -n "$tag" ] || return 1
  printf '%s\n' "${tag#"$tag_prefix"}"
}

# latest_prerelease: newest version including pre-releases (--pre). Only the API lists them, and it allows 60 anonymous
# requests an hour per IP (403 after). GITHUB_TOKEN, when set, goes to api.github.com only. On any failure it explains
# and fails: the caller stops, it never installs stable instead.
latest_prerelease() {
  api="https://api.github.com/repos/${repo}/releases?per_page=30"
  status=""
  json=""
  if command -v curl >/dev/null 2>&1; then
    set -- --header 'Accept: application/vnd.github+json' --header "User-Agent: ${bin}-install"
    if [ -n "${GITHUB_TOKEN:-}" ]; then set -- "$@" --header "Authorization: Bearer ${GITHUB_TOKEN}"; fi
    out="$(curl --silent --location --proto '=https' --proto-redir '=https' --tlsv1.2 --retry 3 --retry-delay 1 "$@" \
      --write-out '\n%{http_code}' "$api" 2>/dev/null)" || out=""
    status="$(printf '%s\n' "$out" | tail -n 1)"
    json="$(printf '%s\n' "$out" | sed '$d')"
  elif command -v wget >/dev/null 2>&1; then
    set -- --header='Accept: application/vnd.github+json'
    if [ -n "${GITHUB_TOKEN:-}" ]; then set -- "$@" --header="Authorization: Bearer ${GITHUB_TOKEN}"; fi
    if json="$(wget --quiet --https-only --tries=3 "$@" --output-document=- "$api" 2>/dev/null)"; then status=200; fi
  fi
  case "$status" in
    200) ;;
    403 | 429)
      printf '%s\n' "install.sh: GitHub's API rate limit was hit while listing releases for --pre. Wait an hour, set GITHUB_TOKEN, or pass --version X.Y.Z. Nothing was installed." >&2
      return 1
      ;;
    *)
      printf '%s\n' "install.sh: could not list the releases of ${repo} for --pre (HTTP ${status:-none}). If you are rate limited, set GITHUB_TOKEN; or pass --version X.Y.Z. Nothing was installed." >&2
      return 1
      ;;
  esac
  # Tags look like v1.2.3 or v1.2.3-rc.0: take the highest version, not the most recently created one.
  newest="$(printf '%s\n' "$json" | tr ',' '\n' | sed -n "s/.*\"tag_name\": *\"${tag_prefix}\\([0-9][^\"]*\\)\".*/\\1/p" | sort_versions | tail -n 1)"
  if [ -z "$newest" ]; then
    printf '%s\n' "install.sh: no release found for ${repo}. Nothing was installed." >&2
    return 1
  fi
  printf '%s\n' "$newest"
}

# sort_versions: semver lines ascending, a pre-release before its release (1.3.0-rc.1 < 1.3.0). Not `sort -V`: BSD sort on
# macOS orders 1.3.0-rc.1 after 1.3.0. A zero-padded key built in awk and a plain C-locale sort work everywhere.
sort_versions() {
  awk '{ v = $0; core = v; pre = ""; i = index(v, "-"); if (i) { core = substr(v, 1, i - 1); pre = substr(v, i + 1) }
         split(core, p, "."); key = sprintf("%09d.%09d.%09d", p[1], p[2], p[3])
         if (pre == "") key = key " 1"
         else { n = split(pre, ids, "."); o = ""
                for (j = 1; j <= n; j++) o = o "." (ids[j] ~ /^[0-9]+$/ ? sprintf("0%09d", ids[j]) : "1" ids[j])
                key = key " 0" o }
         print key "\t" v }' | LC_ALL=C sort -t "$(printf '\t')" -k1,1 | awk -F '\t' '{ print $2 }'
}

# sha256_of <file>: sha256sum on Linux, shasum on macOS, openssl as a last resort.
sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{ print $1 }'
  elif command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | awk '{ print $1 }'
  elif command -v openssl >/dev/null 2>&1; then openssl dgst -sha256 -r "$1" | awk '{ print $1 }'
  else die "sha256sum, shasum or openssl is required to verify the download"; fi
}

main "$@"
