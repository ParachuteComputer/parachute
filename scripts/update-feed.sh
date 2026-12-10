#!/usr/bin/env bash
# Write the update feed (src/shell/updates.ts) beside the builds it names, so every Parachute built with
# PARACHUTE_UPDATE_FEED=<that folder's address>/latest.json offers them. Run it last, after the files are in place:
# the feed is what moves people to a build. Each file's sha256 goes in too: the Android app checks its download against it.
#   scripts/update-feed.sh <folder> [--android <apk>] [--mac <dmg>] [--linux <AppImage>]
#                                   [--mac-update <app.tar.gz>] [--linux-update <AppImage>] [--base <folder's address>]
# (the build's commit: HEAD, or PARACHUTE_BUILD_*)
# --mac-update: the Mac's in-place update (src-tauri/src/updates.rs), in Tauri's updater format beside the app's own keys:
# "version", "pub_date" and "platforms": {"darwin-aarch64": {"url", "signature"}}. Its signature is <app.tar.gz>.sig in the
# folder (mac.yml signs it with the updater key); the version is the one the signature names, so the feed announces what
# was signed. --base: the folder's https address (http to this machine for a dry run), as Tauri wants the file's whole
# address. A release (release.yml) writes one into the GitHub release too, beside its files: --base is the release's download
# folder (https://github.com/<repo>/releases/download/<tag>/), and a pre-release's version (0.9.1-beta.2) is announced as
# signed.
# --linux: the AppImage, the file a Linux app downloads in the browser (`files.linux`). --linux-update: the same AppImage
# as a Linux AppImage's in-place update (T-670), Tauri's "linux-x86_64" entry, its signature <AppImage>.sig (linux.yml).
# With both updates, both signatures must name the same version: the feed announces one.
set -euo pipefail
cd "$(dirname "$0")/.."
dir=$1; shift
[ -d "$dir" ] || { echo "no folder $dir" >&2; exit 2; }
at=${PARACHUTE_BUILD_AT:-$(git log -1 --format=%ct)} commit=${PARACHUTE_BUILD_COMMIT:-$(git rev-parse --short=7 HEAD)}
files="{}" sums="{}" updates="{}" base=""
while [ $# -gt 0 ]; do
  case "$1" in
    --android|--mac|--linux) [ -f "$dir/$2" ] || { echo "$2 is not in $dir" >&2; exit 2; }
      files=$(node -e 'const f=JSON.parse(process.argv[1]);f[process.argv[2]]=process.argv[3];console.log(JSON.stringify(f))' "$files" "${1#--}" "$2")
      sums=$(node -e 'const f=JSON.parse(process.argv[1]);f[process.argv[2]]=require("crypto").createHash("sha256").update(require("fs").readFileSync(process.argv[3])).digest("hex");console.log(JSON.stringify(f))' "$sums" "${1#--}" "$dir/$2"); shift ;;
    # Tauri's updater targets: the Mac's (Apple Silicon) and Linux's (the x86_64 AppImage)
    --mac-update|--linux-update) [ -f "$dir/$2" ] && [ -f "$dir/$2.sig" ] || { echo "$2 and $2.sig are not both in $dir" >&2; exit 2; }
      target=$([ "$1" = --mac-update ] && echo darwin-aarch64 || echo linux-x86_64)
      updates=$(node -e 'const f=JSON.parse(process.argv[1]);f[process.argv[2]]=process.argv[3];console.log(JSON.stringify(f))' "$updates" "$target" "$2"); shift ;;
    --base) base=$2; shift ;;
    *) echo "unknown: $1" >&2; exit 2 ;;
  esac; shift
done
[ "$files" != "{}" ] || { echo "name at least one file (--android, --mac, --linux)" >&2; exit 2; }
# https, or http to this machine (a dry run's server), as the app takes its feed (src-tauri/src/updates.rs feed_url)
[ "$updates" = "{}" ] || [[ $base =~ ^(https://|http://(127\.0\.0\.1|localhost)(:[0-9]+)?(/|$)) ]] || { echo "--mac-update and --linux-update need --base <the folder's https address>" >&2; exit 2; }
node -e '
const [at, commit, files, sums, updates, base, dir] = process.argv.slice(1);
const feed = { v: 1, at: Number(at), commit, files: JSON.parse(files), sha256: JSON.parse(sums) };
const platforms = {};
let announced;
for (const [target, update] of Object.entries(JSON.parse(updates))) {
  const signature = require("fs").readFileSync(`${dir}/${update}.sig`, "utf8").trim();
  // the trusted comment (signed with the file): "timestamp:…\tfile:…\tversion:0.9.620" (a pre-release: 0.9.1-beta.2)
  const comment = Buffer.from(signature, "base64").toString("utf8").split("\n").find((l) => l.startsWith("trusted comment: ")) ?? "";
  const version = /(?:^|\t)version:(\d+\.\d+\.\d+(?:-(?:beta|rc)\.\d+)?)(?:\t|$)/.exec(comment.slice("trusted comment: ".length))?.[1];
  if (!version) { console.error(`${update}.sig names no version: sign it with the version (tauri signer sign --app-version, or tauri build)`); process.exit(2); }
  // one feed, one version: every app on it compares itself with the same number
  if (announced && version !== announced) { console.error(`${update}.sig names ${version}, the other update ${announced}: build both at one version`); process.exit(2); }
  announced = version;
  platforms[target] = { url: new URL(update, base.endsWith("/") ? base : base + "/").toString(), signature };
}
if (announced) {
  feed.version = announced;
  feed.pub_date = new Date(Number(at) * 1000).toISOString().replace(/\.000Z$/, "Z");
  feed.platforms = platforms;
}
console.log(JSON.stringify(feed, null, 2));
' "$at" "$commit" "$files" "$sums" "$updates" "$base" "$dir" > "$dir/latest.json.new"
mv "$dir/latest.json.new" "$dir/latest.json"
cat "$dir/latest.json"
