#!/usr/bin/env bash
# The desktop app's version: the Mac's (mac.yml) and Linux's (linux.yml), which update the same way. Two kinds of build,
# two versions:
#   scripts/mac-version.sh            a build of next (the update feed): tauri.conf.json's major.minor, and the commit
#                                     count (scripts/play-version-code.sh) as the patch: <major>.<minor>.<count>, e.g.
#                                     0.9.<count>. The Mac updates itself in place (src-tauri/src/updates.rs), and Tauri's
#                                     updater takes a build only when its version is higher (semver) than the running
#                                     one's, so each build of next must read higher than the one before. tauri.conf.json's
#                                     own patch (0.9.0, 0.9.1, …) is left out: the count keeps rising across it, so a Mac
#                                     on 0.9.<count> keeps updating when the app's version moves to 0.9.1. (Not
#                                     0.9.1-next.<count>: semver puts a pre-release below its release, and below 0.9.<count>.)
#   scripts/mac-version.sh --release [<tag>]
#                                     a release (release.yml): the tag's version, which must be tauri.conf.json's
#                                     (v0.9.1 → 0.9.1), or a pre-release of it (v0.9.1-beta.2 → 0.9.1-beta.2, v0.9.1-rc.1
#                                     → 0.9.1-rc.1), so betas are cut without touching tauri.conf.json. Semver orders them
#                                     0.9.0 < 0.9.1-beta.1 < 0.9.1-beta.2 < 0.9.1-rc.1 < 0.9.1, so a Mac on the beta channel
#                                     takes each in turn. Releases have their own feeds on GitHub (src-tauri/src/updates.rs),
#                                     never next's, so nothing compares them with 0.9.<count>. No tag (a dry run): 0.9.1.
# tauri.conf.json's version is <major>.<minor>.<patch>, numbers only. A pre-release's Mac app still says numbers only to
# macOS (CFBundleShortVersionString 0.9.1: mac.yml), while Tauri's updater and the signature read the whole version. mac.yml
# builds with it; the updater's signature names it, and the feed announces it (scripts/update-feed.sh --mac-update). The
# count keeps its guards: no shallow clone; HEAD on origin/next unless PARACHUTE_PLAY_UNCHECKED_BRANCH=1 (a build nobody
# is offered: a pull request's).
set -euo pipefail
cd "$(dirname "$0")/.."
release= tag=
case "${1:-}" in
  --release) release=1; tag=${2:-}; [ $# -le 2 ] || { echo "mac-version: --release takes one tag at most" >&2; exit 2; } ;;
  "") ;;
  *) echo "mac-version: unknown argument $1 (none, or --release [<tag>])" >&2; exit 2 ;;
esac
base=$(node -p "require('./src-tauri/tauri.conf.json').version")
[[ $base =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] \
  || { echo "mac-version: tauri.conf.json's version is $base: it must be <major>.<minor>.<patch>, numbers only (0.9.1)" >&2; exit 1; }
major=${BASH_REMATCH[1]} minor=${BASH_REMATCH[2]}
if [ -n "$release" ]; then
  [ -n "$tag" ] || { echo "$base"; exit 0; }
  [[ $tag =~ ^v((0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*))(-(beta|rc)\.([1-9][0-9]*))?$ ]] \
    || { echo "mac-version: tag $tag: a release is v<major>.<minor>.<patch>, or a pre-release v<major>.<minor>.<patch>-beta.<n> or -rc.<n> (v0.9.1, v0.9.1-beta.2)" >&2; exit 1; }
  [ "${BASH_REMATCH[1]}" = "$base" ] \
    || { echo "mac-version: tag $tag, but tauri.conf.json says $base: move tauri.conf.json to ${BASH_REMATCH[1]} first" >&2; exit 1; }
  echo "${tag#v}"
  exit 0
fi
n=$(scripts/play-version-code.sh)
echo "$major.$minor.$n"
