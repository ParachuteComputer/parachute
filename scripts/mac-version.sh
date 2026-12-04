#!/usr/bin/env bash
# The Mac app's version: tauri.conf.json's major.minor, and the commit count (scripts/play-version-code.sh) as the patch:
# <major>.<minor>.<count>, e.g. 0.9.<count>. The Mac updates itself in place (src-tauri/src/updates.rs), and Tauri's updater takes a build only when
# its version is higher than the running one's, so each build of next must read higher than the one before. mac.yml
# builds with it; the updater's signature names it, and the feed announces it (scripts/update-feed.sh --version).
# The same guards as the count: no shallow clone; HEAD on origin/next unless PARACHUTE_PLAY_UNCHECKED_BRANCH=1 (a build
# nobody is offered: a pull request's).
set -euo pipefail
cd "$(dirname "$0")/.."
base=$(node -p "require('./src-tauri/tauri.conf.json').version")
[[ $base =~ ^([0-9]+)\.([0-9]+)\.0$ ]] || { echo "mac-version: tauri.conf.json's version is $base: it ends in .0, the patch is the commit count" >&2; exit 1; }
n=$(scripts/play-version-code.sh)
echo "${BASH_REMATCH[1]}.${BASH_REMATCH[2]}.$n"
