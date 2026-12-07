#!/usr/bin/env bash
# The Mac app's version. Two kinds of build, two versions:
#   scripts/mac-version.sh            a build of next (the update feed): tauri.conf.json's major.minor, and the commit
#                                     count (scripts/play-version-code.sh) as the patch: <major>.<minor>.<count>, e.g.
#                                     0.9.<count>. The Mac updates itself in place (src-tauri/src/updates.rs), and Tauri's
#                                     updater takes a build only when its version is higher (semver) than the running
#                                     one's, so each build of next must read higher than the one before. tauri.conf.json's
#                                     own patch (0.9.0, 0.9.1, …) is left out: the count keeps rising across it, so a Mac
#                                     on 0.9.<count> keeps updating when the app's version moves to 0.9.1. (Not
#                                     0.9.1-next.<count>: semver puts a pre-release below its release, and below 0.9.<count>.)
#   scripts/mac-version.sh --release  a release (release.yml, a v<version> tag or its dry run): tauri.conf.json's version
#                                     as it is, e.g. 0.9.1, the same as the tag and the APK. A release has no update feed,
#                                     so nothing compares it with the builds of next.
# Either way tauri.conf.json's version is <major>.<minor>.<patch>: a pre-release (0.9.1-rc.1) is refused, as the Mac's
# CFBundleShortVersionString takes numbers only. mac.yml builds with it; the updater's signature names it, and the feed
# announces it (scripts/update-feed.sh --mac-update). The count keeps its guards: no shallow clone; HEAD on origin/next
# unless PARACHUTE_PLAY_UNCHECKED_BRANCH=1 (a build nobody is offered: a pull request's).
set -euo pipefail
cd "$(dirname "$0")/.."
release=
case "${1:-}" in
  --release) release=1 ;;
  "") ;;
  *) echo "mac-version: unknown argument $1 (none, or --release)" >&2; exit 2 ;;
esac
base=$(node -p "require('./src-tauri/tauri.conf.json').version")
[[ $base =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] \
  || { echo "mac-version: tauri.conf.json's version is $base: it must be <major>.<minor>.<patch>, numbers only (0.9.1)" >&2; exit 1; }
if [ -n "$release" ]; then echo "$base"; exit 0; fi
major=${BASH_REMATCH[1]} minor=${BASH_REMATCH[2]}
n=$(scripts/play-version-code.sh)
echo "$major.$minor.$n"
