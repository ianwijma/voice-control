#!/usr/bin/env bash
# Release workflow, `plan` job: checks for blockers and writes the release plan to the job summary.
# Exits non-zero (after writing the summary) on a blocker, so nothing is pushed or released.
#
# Environment:
#   VERSION, TAG, PRERELEASE     from scripts/next-version.mjs (PRERELEASE: true|false)
#   BUMP, RELEASE_TYPE, DRY_RUN  the workflow inputs
#   GH_TOKEN                     for the gh CLI
#   GITHUB_STEP_SUMMARY, GITHUB_REF_NAME  set by GitHub Actions
set -euo pipefail

: "${VERSION:?}" "${TAG:?}" "${PRERELEASE:?}" "${BUMP:?}" "${RELEASE_TYPE:?}" "${DRY_RUN:?}"
cd "$(dirname "$0")/../.."
summary="${GITHUB_STEP_SUMMARY:-/dev/stdout}"
# shellcheck source=scripts/release/targets.sh
source scripts/release/targets.sh

current="$(node --input-type=module -e 'import { readFileSync } from "node:fs"; import { packageVersion } from "./scripts/next-version.mjs"; console.log(packageVersion(readFileSync("package.json", "utf8")))')"
desktop="$(node --input-type=module -e 'import { readFileSync } from "node:fs"; import { packageVersion } from "./scripts/next-version.mjs"; console.log(packageVersion(readFileSync("apps/desktop/package.json", "utf8")))')"

# The lookups below tell "not there" apart from a failed query (network, auth, API errors): a failed query stops the plan,
# so it never reports a blocker as absent.

# Prints the tag of a release, or "none" when there is no such release.
# Without arguments: the release marked latest (never a prerelease or draft).
# stdout (the value) and stderr (the error text) are kept apart, so a gh warning cannot change the value.
err_file="$(mktemp)"
trap 'rm -f "$err_file"' EXIT
release_tag() {
  local out
  if out="$(gh release view "$@" --json tagName --jq .tagName 2> "$err_file")"; then
    echo "$out"
  elif grep -qxF "release not found" "$err_file"; then
    echo none
  else
    echo "::error::Could not look up GitHub Releases: $(cat "$err_file")" >&2
    return 1
  fi
}

gh_latest="$(release_tag)"
gh_newest="$(gh release list --limit 1 --json tagName --jq '.[0].tagName // "none"')"
# Local only: fails when no `v*` tag exists yet.
last_tag="$(git describe --tags --abbrev=0 --match 'v*' 2>/dev/null || echo none)"
gh_release="$(release_tag "$TAG")"

# Asked through the API with GH_TOKEN (contents: read): the checkout keeps no git credentials, so `git ls-remote` cannot
# reach a private repository. matching-refs returns [] when there is no such tag and fails only on a real error; it
# matches by prefix, so keep the exact ref only (v0.1.0 must not match v0.1.0-rc.0).
if ! tag_count="$(gh api "repos/{owner}/{repo}/git/matching-refs/tags/${TAG}" --jq "map(select(.ref == \"refs/tags/${TAG}\")) | length" 2> "$err_file")"; then
  echo "::error::Could not check the remote for the tag ${TAG}: $(cat "$err_file")"
  exit 1
fi

# Each check is a blocker: the run stops here and nothing is pushed or released.
blockers=()
if ((tag_count > 0)); then
  blockers+=("The tag \`${TAG}\` already exists.")
fi
if [[ "$gh_release" != none ]]; then
  blockers+=("A GitHub Release for \`${TAG}\` already exists.")
fi
if [[ "$PRERELEASE" != "true" && "$gh_latest" != "none" ]] && ! node scripts/next-version.mjs gt "$VERSION" "${gh_latest#v}"; then
  blockers+=("\`${VERSION}\` is not newer than the latest GitHub Release (\`${gh_latest}\`).")
fi
if [[ "$current" != "$desktop" ]]; then
  blockers+=("The versions differ: \`package.json\` is \`${current}\`, \`apps/desktop/package.json\` is \`${desktop}\`.")
fi

if [[ "$PRERELEASE" == "true" ]]; then
  latest_after="\`${gh_latest}\` (\`${TAG}\` as a prerelease)"
else
  latest_after="\`${TAG}\`"
fi
if [[ "$last_tag" == none ]]; then range=HEAD; else range="${last_tag}..HEAD"; fi

{
  echo "## Release plan: \`${current}\` → \`${VERSION}\`"
  if [[ "$DRY_RUN" == "true" ]]; then
    echo "> **Dry run:** nothing will be pushed or released. The packaged builds are kept as a workflow artifact."
  fi
  echo
  echo "| | Now | After this release |"
  echo "|---|---|---|"
  echo "| \`package.json\` on \`${GITHUB_REF_NAME:-HEAD}\` | \`${current}\` | \`${VERSION}\` |"
  echo "| \`apps/desktop/package.json\` | \`${desktop}\` | \`${VERSION}\` |"
  echo "| Latest GitHub Release | \`${gh_latest}\` | ${latest_after} |"
  echo "| Newest GitHub Release (incl. prereleases) | \`${gh_newest}\` | \`${TAG}\` |"
  echo "| Git tag | \`${last_tag}\` | \`${TAG}\` |"
  echo
  echo "- **Version bump:** \`${BUMP}\`, **release type:** \`${RELEASE_TYPE}\`"
  echo "- **Commit:** \`$(git rev-parse --short HEAD)\` on \`${GITHUB_REF_NAME:-HEAD}\`"
  echo "- **Attached to the release:**"
  for t in "${TARGETS[@]}"; do
    while IFS= read -r name; do echo "  - \`${name}\`"; done < <(asset_names "$VERSION" "$t")
  done
  echo "  - \`SHA256SUMS\`"
  echo
  echo "### Blockers"
  if ((${#blockers[@]})); then
    for b in "${blockers[@]}"; do echo "- ❌ ${b}"; done
  else
    echo "- ✅ None."
  fi
  echo
  echo "### Changes since \`${last_tag}\`"
  # shellcheck disable=SC2016 # backticks are markdown for the summary, not a command substitution
  git log --no-merges -n 50 --format='- %s (`%h`)' "$range"
} >> "$summary"

for b in "${blockers[@]}"; do echo "::error::${b//\`/}"; done
((${#blockers[@]} == 0))
