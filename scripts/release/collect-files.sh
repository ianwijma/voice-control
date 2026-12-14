#!/usr/bin/env bash
# Release workflow, `release` job: checks that dist/ holds every release file and nothing else, then writes
# dist/SHA256SUMS (`<hex>  <name>`, checked with `sha256sum -c SHA256SUMS --ignore-missing`).
#
# Environment:
#   VERSION   the version being released (file names contain it)
set -euo pipefail

: "${VERSION:?}"
cd "$(dirname "$0")/../.."
# shellcheck source=scripts/release/targets.sh
source scripts/release/targets.sh

expected=()
for t in "${TARGETS[@]}"; do
  while IFS= read -r name; do expected+=("$name"); done < <(asset_names "$VERSION" "$t")
done

rm -f dist/SHA256SUMS
for name in "${expected[@]}"; do
  [[ -s "dist/${name}" ]] || { echo "::error::dist/${name} is missing or empty."; exit 1; }
done

# Nothing else may be attached to the release.
for file in dist/*; do
  name="${file#dist/}"
  found=0
  for e in "${expected[@]}"; do [[ "$name" == "$e" ]] && found=1; done
  ((found)) || { echo "::error::Unexpected file in dist/: ${name}"; exit 1; }
done

# sha256sum on Linux, shasum on macOS. Same output format either way.
if command -v sha256sum > /dev/null; then sums=(sha256sum); else sums=(shasum -a 256); fi
(cd dist && "${sums[@]}" "${expected[@]}" > SHA256SUMS)
cat dist/SHA256SUMS
ls -l dist
