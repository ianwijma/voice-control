#!/usr/bin/env bash
# Release workflow, `package` job: builds the app for TARGET with electron-builder, copies the installers to dist/ under
# the release names from scripts/release/targets.sh, then runs scripts/release/smoke.sh. Run after `pnpm install`.
#
# Environment:
#   VERSION   the version being released (must equal the version in package.json and apps/desktop/package.json)
#   TARGET    a target from scripts/release/targets.sh
set -euo pipefail

: "${VERSION:?}" "${TARGET:?}"
cd "$(dirname "$0")/../.."
# shellcheck source=scripts/release/targets.sh
source scripts/release/targets.sh

for f in package.json apps/desktop/package.json; do
  has="$(node --input-type=module -e 'import { readFileSync } from "node:fs"; import { packageVersion } from "./scripts/next-version.mjs"; console.log(packageVersion(readFileSync(process.argv[1], "utf8")))' "$f")"
  [[ "$has" == "$VERSION" ]] || { echo "::error::${f} says ${has}, expected ${VERSION}."; exit 1; }
done

# Builders by target. electron-builder names the files itself (apps/desktop/electron-builder.yml `artifactName`).
case "$TARGET" in
  linux-x86_64) builder_args=(--linux deb AppImage --x64) ;;
  macos-arm64) builder_args=(--mac dmg --arm64) ;;
  macos-x86_64) builder_args=(--mac dmg --x64) ;;
  *)
    echo "::error::Unknown target: ${TARGET}"
    exit 1
    ;;
esac

# No code signing identity is discovered: macOS builds are ad-hoc signed (electron-builder.yml `identity: "-"`).
export CSC_IDENTITY_AUTO_DISCOVERY=false

# Start clean, so the checks below see only this build.
rm -rf apps/desktop/dist
pnpm --filter @voice-control/desktop icon
pnpm --filter @voice-control/desktop exec electron-vite build
pnpm --filter @voice-control/desktop exec electron-builder --publish never "${builder_args[@]}"

mkdir -p dist
built=apps/desktop/dist
while IFS= read -r name; do
  # macOS: electron-builder writes voice-control-<version>-mac-<arm64|x64>.dmg
  src="${name/-macos-x86_64/-mac-x64}"
  src="${src/-macos-arm64/-mac-arm64}"
  matches=("$built"/"$src")
  if [[ ! -f "${matches[0]}" || ${#matches[@]} -ne 1 ]]; then
    echo "::error::Expected exactly one ${src} in ${built}/."
    ls -l "$built" >&2
    exit 1
  fi
  rm -f "dist/${name}"
  cp "${matches[0]}" "dist/${name}"
done < <(asset_names "$VERSION" "$TARGET")

# Nothing else that looks like an installer may sit next to them.
expected="$(asset_names "$VERSION" "$TARGET" | wc -l | tr -d ' ')"
found="$(find "$built" -maxdepth 1 -type f \( -name '*.deb' -o -name '*.AppImage' -o -name '*.dmg' \) | wc -l | tr -d ' ')"
if [[ "$found" != "$expected" ]]; then
  echo "::error::Expected ${expected} installer(s) in ${built}/, found ${found}."
  ls -l "$built" >&2
  exit 1
fi

scripts/release/smoke.sh
ls -l dist
