# Releasing

The [Release workflow](../.github/workflows/release.yml) tests the repo, bumps the version in `package.json` and `apps/desktop/package.json`, tags it, builds the installers and attaches them to a GitHub Release. Same flow as pr-reviewer. Nothing is signed.

## Release files

| File | What it is |
| --- | --- |
| `voice-control-X.Y.Z-linux-x86_64.deb` | Ubuntu / Debian. Installs `.desktop`, AppArmor profile, `voice-control` on PATH |
| `voice-control-X.Y.Z-linux-x86_64.AppImage` | Any Linux x64. No AppArmor profile. Nothing on PATH: GNOME shortcuts need `ln -s "$PWD/voice-control-X.Y.Z-linux-x86_64.AppImage" ~/.local/bin/voice-control` (`~/.local/bin` on the session PATH; on Ubuntu `~/.profile` adds it at login if the folder exists) |
| `voice-control-X.Y.Z-macos-arm64.dmg` | macOS Apple silicon. Unsigned, untested |
| `voice-control-X.Y.Z-macos-x86_64.dmg` | macOS Intel. Unsigned, untested |
| `SHA256SUMS` | One `<hex>  <name>` line per file |

[`install.sh`](../install.sh) downloads the AppImage and the dmgs by these names and checks them against `SHA256SUMS`: when a name changes in `scripts/release/targets.sh`, change `asset_name` in `install.sh` too. The [Install script workflow](../.github/workflows/install.yml) runs it against the latest release.

The release body starts with the install notes from `scripts/release/notes.md`, then the generated changelog. Tags are `vX.Y.Z` only. A version with `-` (`0.2.0-rc.0`) is a GitHub prerelease.

## One-time setup

1. The workflow must be on the default branch (`main`) before **Run workflow** appears.
2. **Settings > Environments > New environment** named `release`. Under **Deployment branches and tags** allow `main`. No required reviewers on purpose; tick **Required reviewers** to add an approval step.
3. Optional: repository variable `RELEASE_ACTORS` (space or comma separated logins). Default: the repository owner. Others need write access.
4. If `main` is protected against direct pushes, add **GitHub Actions** to the bypass list. The version job pushes the release commit.
5. Workflow permissions can stay on the read-only default. No secrets are used, only `GITHUB_TOKEN`.
6. Try a dry run first.

## First release (v0.1.0)

Both `package.json` files are at `0.0.0`. Run the workflow once with:

| Input | Value |
| --- | --- |
| Version bump | `minor` |
| Release type | `release` |
| Dry run | off (after a dry run that passed) |

`0.0.0` + minor gives `0.1.0`, tag `v0.1.0`, a stable release. A release candidate would be `v0.1.0-rc.0`.

## Run a release

1. **Actions > Release > Run workflow** on `main`.
2. **Version bump** (default `patch`): `patch` 1.2.3 to 1.2.4, `minor` to 1.3.0, `major` to 2.0.0.
3. **Release type** (default `prerelease`): `prerelease` makes a candidate (`1.2.3` + minor gives `1.3.0-rc.0`, again gives `-rc.1`). `release` is stable and marked latest.
4. **Dry run** is on by default. Everything runs except commit, tag, push and release (the `version` job is skipped). The installers stay as a workflow artifact `voice-control-<version>`.
5. **Prerelease identifier** (default `rc`) applies to prereleases only.
6. Starting the run is the approval. **Plan release** fails on blockers (tag or release exists, versions differ, a stable version not newer than the latest). To stop a run, cancel it before the version job has pushed.
7. Check the new release: files, `SHA256SUMS`, the prerelease flag. Then do the manual checks below.

## What the jobs do

| Job | Does |
| --- | --- |
| plan | Allows only `RELEASE_ACTORS` (or the owner) on the default branch. Runs `pnpm test:release`, `pnpm typecheck`, `pnpm test`, `pnpm task bundle-check` under xvfb. Works out the version (`scripts/next-version.mjs`) and writes the summary (`scripts/release/plan.sh`) |
| version | Skipped on a dry run. Waits on the `release` environment. Sets the version in both `package.json` files (`scripts/release/set-version.mjs`), checks that exactly those two files changed, commits `chore(release): vX.Y.Z` as `github-actions[bot]`, creates an annotated tag, pushes both atomically |
| package | One job per target (`scripts/release/targets.sh`). electron-builder (`apps/desktop/electron-builder.yml`) via `scripts/release/package.sh`, then `scripts/release/smoke.sh`: native modules load from the packaged app, deb contents and postinst, the packaged app runs `bundle-check` under xvfb |
| release | Collects the files, writes `SHA256SUMS` (`scripts/release/collect-files.sh`), uploads the workflow artifact, creates the GitHub Release (`scripts/release/publish.sh`) |

## If it fails

| Failure | Do |
| --- | --- |
| package or release failed | **Re-run failed jobs**. It builds the tag that was already pushed and does not bump again. It uses the scripts as they are IN the tag |
| A script is broken in the tag | Merge the fix, revert the bump commit, delete the unreleased tag, start a new run |
| Push rejected (branch moved) | Run the workflow again |
| Plan says the tag or release exists | A previous run got that far. Delete the tag and release if it was a mistake, or pick the next version |
| A bad release is out | `gh release delete vX.Y.Z --cleanup-tag` |

## Test locally

```sh
pnpm install
pnpm test:release                  # version scripts
pnpm typecheck && pnpm test
pnpm --filter @voice-control/desktop dist     # deb + AppImage in apps/desktop/dist
TARGET=linux-x86_64 VERSION=0.0.0 scripts/release/package.sh   # build, copy to dist/, smoke test
shellcheck scripts/release/*.sh
```

`pnpm test` excludes two `packages/core` files (`OffThread`, `RiskLatency`: they import a `store-sqlite` package that is not in this repo; see `packages/core/vitest.config.ts`) and skips one case in `packages/agent-claude-code/test/proxyLeaks.test.ts` (it compares `redact.ts` and `leaks.ts` with `packages/llm-openai-compatible`, which is not in this repo).

Run a build without installing: `apps/desktop/dist/linux-unpacked/voice-control --no-sandbox --user-data-dir=<tmp>` with temp `VC_SETTINGS_DIR` and `VC_MODELS_DIR`, and `VC_TEST_NO_GNOME_BINDINGS=1` (otherwise the app rewrites your GNOME shortcuts).

## Manual checks (not verifiable in CI)

CI only runs Linux headless. These need a person.

### Ubuntu 24.04: deb

1. `sudo apt install ./voice-control-X.Y.Z-linux-x86_64.deb`.
2. `/etc/apparmor.d/voice-control` exists (`apparmor_status` lists the profile) and `which voice-control` is `/usr/bin/voice-control`.
3. Start the app from the app grid. In `ps aux | grep voice-control` there is **no** `--no-sandbox`, and no sandbox error in `journalctl` or the terminal when started as `voice-control`.
4. The app shows in the app grid with its icon and the `Toggle dictation`, `Toggle read aloud` and `Stop` actions.
5. `voice-control --toggle-stt` from a terminal shows the pill.
6. The GNOME shortcut from Settings starts and stops dictation.
7. Hold-to-talk: the portal dialog names "Voice Control".
8. `sudo apt remove voice-control` removes the link and the profile.

### Ubuntu 24.04: AppImage

1. `chmod +x`, run it (FUSE 2 needed: `sudo apt install libfuse2t64`; else `--appimage-extract-and-run --ozone-platform=x11`). Note whether it starts without `--no-sandbox`, and with it.
2. Settings opens, `--toggle-stt` from a second terminal (same AppImage path) shows the pill. GNOME shortcuts call `voice-control` from PATH, which an AppImage does not provide: add the symlink from the README (`ln -s ... ~/.local/bin/voice-control`) and check that `voice-control --toggle-stt` reaches the running app.

### macOS (both dmgs, never run)

1. Open the dmg, drag to Applications. Gatekeeper blocks it. On macOS 15+ open the app once, then System Settings > Privacy & Security > "Open Anyway"; or `xattr -dr com.apple.quarantine /Applications/voice-control.app`.
2. Mic permission prompt appears on the first dictation.
3. Accessibility permission is asked for typing and hold-to-talk; without it hold falls back to toggle.
4. Dictation with a local sherpa model works (both sherpa versions load; arm64 and x64 dmg each on their own CPU).
5. The ad-hoc signature (`codesign -dv /Applications/voice-control.app`) shows `Signature=adhoc`.

## Signing and notarisation (not done)

Gatekeeper accepts a Mac app without a warning only when it is signed with a Developer ID Application certificate and notarised by Apple. That needs a paid Apple Developer account, the certificate exported as `.p12` into repository secrets (`CSC_LINK`, `CSC_KEY_PASSWORD`), an app-specific password or API key for `notarytool` (`APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`), hardened runtime with entitlements for the microphone and for loading the native modules (`com.apple.security.cs.disable-library-validation`), and `notarize` in `electron-builder.yml`. The macOS jobs would then need those secrets and the least-privilege rule revisited. Linux packages are not signed either (a signed apt repository would be the next step).
