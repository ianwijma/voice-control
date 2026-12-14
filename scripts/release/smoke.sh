#!/usr/bin/env bash
# Headless checks on the electron-builder output for TARGET (run by scripts/release/package.sh after the build).
#
#   - all targets: the native modules (both sherpa-onnx versions, uiohook-napi) load from the packaged app's unpacked
#     node_modules, using the packaged Electron as plain Node (ELECTRON_RUN_AS_NODE=1).
#   - linux: the .deb holds what it must (sandbox helper, AppArmor profile, .desktop, icon, every native file) and its
#     postinst installs the profile and the /usr/bin link. Then the unpacked app starts under xvfb and runs the
#     `bundle-check` dev task (the @pva/* packages are bundled, the externals resolve, uiohook-napi loads).
#
# Environment:
#   TARGET   a target from scripts/release/targets.sh
#   VERSION  the version being released (finds the .deb in dist/)
set -euo pipefail

: "${TARGET:?}" "${VERSION:?}"
cd "$(dirname "$0")/../.."
# shellcheck source=scripts/release/targets.sh
source scripts/release/targets.sh

out=apps/desktop/dist
case "$TARGET" in
  linux-x86_64)
    app="$out/linux-unpacked"
    exe="$app/voice-control"
    unpacked="$app/resources/app.asar.unpacked"
    ;;
  macos-arm64 | macos-x86_64)
    if [[ "$TARGET" == macos-arm64 ]]; then app="$out/mac-arm64/voice-control.app"; else app="$out/mac/voice-control.app"; fi
    exe="$app/Contents/MacOS/voice-control"
    unpacked="$app/Contents/Resources/app.asar.unpacked"
    ;;
  *)
    echo "::error::Unknown target: ${TARGET}"
    exit 1
    ;;
esac
[[ -x "$exe" ]] || { echo "::error::${exe} is missing or not executable."; exit 1; }
[[ -d "$unpacked/node_modules" ]] || { echo "::error::${unpacked}/node_modules is missing: asarUnpack did not apply."; exit 1; }
[[ -f "$(dirname "$unpacked")/app.asar" ]] || { echo "::error::app.asar is missing."; exit 1; }
if [[ "$TARGET" == macos-* ]]; then
  # Informational: the ad-hoc signature electron-builder applied (identity "-").
  codesign -dv "$app" 2>&1 | head -n 5 || true
fi

# 1. The native modules load from the unpacked app. uiohook-napi may need a display to load on Linux, hence xvfb.
# shellcheck disable=SC2016 # JavaScript for node, `${...}` must not expand in bash
node_check='
const path = require("node:path");
// Load through the asar, as the app does: the JS is read from inside it and the native files from app.asar.unpacked.
const nm = path.join(path.resolve(process.argv[1]), "node_modules");
const load = (name) => {
  const mod = require(path.join(nm, name));
  const version = require(path.join(nm, name, "package.json")).version;
  console.log(`ok: ${name} ${version} (${typeof mod}, ${Object.keys(mod).length} exports)`);
  return mod;
};
for (const name of ["sherpa-onnx-node", "sherpa-onnx-node-v1"]) {
  const mod = load(name);
  if (typeof mod.OfflineRecognizer !== "function") throw new Error(`${name}: no OfflineRecognizer`);
}
if (typeof load("uiohook-napi").uIOhook !== "object") throw new Error("uiohook-napi: no uIOhook");
'
runner=()
if [[ "$TARGET" == linux-* ]]; then runner=(xvfb-run -a); fi
ELECTRON_RUN_AS_NODE=1 ${runner[@]+"${runner[@]}"} "$exe" -e "$node_check" "$(dirname "$unpacked")/app.asar"

[[ "$TARGET" == linux-* ]] || exit 0

# 2. The .deb contents.
deb="dist/voice-control-${VERSION}-linux-x86_64.deb"
[[ -f "$deb" ]] || { echo "::error::${deb} is missing."; exit 1; }
contents="$(dpkg-deb -c "$deb")"
r=opt/voice-control/resources/app.asar.unpacked/node_modules
required=(
  "opt/voice-control/voice-control"
  "opt/voice-control/chrome-sandbox"
  "opt/voice-control/resources/apparmor-profile"
  "usr/share/applications/com.voicecontrol.VoiceControl.desktop"
  # sizes the hicolor theme lists; a 1024x1024 directory is not one of them and shows no icon
  "usr/share/icons/hicolor/48x48/apps/voice-control.png"
  "usr/share/icons/hicolor/256x256/apps/voice-control.png"
  "usr/share/icons/hicolor/512x512/apps/voice-control.png"
  # sherpa-onnx-node 2.0.4 and its own platform package
  "${r}/sherpa-onnx-node/package.json"
  "${r}/sherpa-onnx-linux-x64/sherpa-onnx.node"
  "${r}/sherpa-onnx-linux-x64/libsherpa-onnx-c-api.so"
  "${r}/sherpa-onnx-linux-x64/libonnxruntime.so"
  # sherpa-onnx-node-v1 (1.13.8) with ITS platform package, nested
  "${r}/sherpa-onnx-node-v1/package.json"
  "${r}/sherpa-onnx-node-v1/node_modules/sherpa-onnx-linux-x64/sherpa-onnx.node"
  "${r}/sherpa-onnx-node-v1/node_modules/sherpa-onnx-linux-x64/libsherpa-onnx-c-api.so"
  "${r}/sherpa-onnx-node-v1/node_modules/sherpa-onnx-linux-x64/libsherpa-onnx-cxx-api.so"
  "${r}/sherpa-onnx-node-v1/node_modules/sherpa-onnx-linux-x64/libonnxruntime.so"
  # the key hook
  "${r}/uiohook-napi/prebuilds/linux-x64/uiohook-napi.node"
  # the sherpa helpers (worker thread, forked child) must be real files
  "opt/voice-control/resources/app.asar.unpacked/out/main/worker.mjs"
  "opt/voice-control/resources/app.asar.unpacked/out/main/chunks/worker.mjs"
  "opt/voice-control/resources/app.asar.unpacked/out/main/engine-host.mjs"
)
missing=0
for path in "${required[@]}"; do
  if grep -q -- " \./${path}\$" <<< "$contents"; then
    echo "ok: deb has ${path}"
  else
    echo "::error::${deb} does not contain ${path}"
    missing=1
  fi
done
# The dev launcher must not ship: platform/wayland.ts would run it instead of `voice-control` from PATH.
if grep -q "app.asar.unpacked/bin/\| opt/voice-control/resources/bin" <<< "$contents"; then
  echo "::error::${deb} contains a bin/ launcher"
  missing=1
fi
((missing == 0)) || exit 1

postinst="$(dpkg-deb -I "$deb" postinst)"
for needle in "/etc/apparmor.d/voice-control" "apparmor_parser" "/usr/bin/voice-control"; do
  grep -qF -- "$needle" <<< "$postinst" || { echo "::error::The postinst of ${deb} does not mention ${needle}"; exit 1; }
done
echo "ok: postinst installs the AppArmor profile and the /usr/bin/voice-control link"
dpkg-deb --fsys-tarfile "$deb" | tar -xO ./usr/share/applications/com.voicecontrol.VoiceControl.desktop | grep -q "^StartupWMClass=com.voicecontrol.VoiceControl$" \
  || { echo "::error::The .desktop file has no StartupWMClass=com.voicecontrol.VoiceControl"; exit 1; }
echo "ok: .desktop has StartupWMClass=com.voicecontrol.VoiceControl"

# 3. The unpacked app starts and finds its bundled and external dependencies. Temp data dirs, no GNOME shortcut writes.
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/user" "$tmp/settings" "$tmp/models"
log="$tmp/app.log"
status=0
VC_SETTINGS_DIR="$tmp/settings" VC_MODELS_DIR="$tmp/models" VC_TEST_NO_GNOME_BINDINGS=1 \
  timeout 120 xvfb-run -a "$exe" --no-sandbox --user-data-dir="$tmp/user" --dev-task bundle-check > "$log" 2>&1 || status=$?
grep -F "bundle-check" "$log" || true
if ((status != 0)); then
  tail -n 30 "$log"
  echo "::error::The packaged app exited with ${status}."
  exit 1
fi
if [[ "$(grep -cE "bundle-check .*: (function|object)$" "$log")" != 5 ]]; then
  tail -n 30 "$log"
  echo "::error::bundle-check did not report five working modules."
  exit 1
fi
echo "ok: the packaged app ran bundle-check (5 of 5 modules)"
