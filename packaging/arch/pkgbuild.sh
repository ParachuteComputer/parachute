#!/usr/bin/env bash
# Write the Arch package's PKGBUILD (packaging/arch/PKGBUILD) for one .deb: its version and sha256 filled in.
#   packaging/arch/pkgbuild.sh <Parachute_<version>_amd64.deb> [--url <the folder it is downloaded from>] [--out <dir>]
# --url: a release's (release.yml: https://github.com/<repo>/releases/download/<tag>/), so the PKGBUILD downloads it;
# without it, the PKGBUILD takes the .deb from beside it, for a build you have: a build of next from the Linux workflow's
# artifact, on your Omarchy laptop (docs/INSTALL-LINUX.md):
#   packaging/arch/pkgbuild.sh ~/Downloads/Parachute_0.9.712_amd64.deb --out /tmp/parachute-pkg
#   cp ~/Downloads/Parachute_0.9.712_amd64.deb /tmp/parachute-pkg/ && cd /tmp/parachute-pkg && makepkg -si
# The PKGBUILD goes in --out (default: this folder's PKGBUILD is left alone and it prints to stdout).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
deb=${1:-}; [ -n "$deb" ] && [ -f "$deb" ] || { echo "usage: pkgbuild.sh <Parachute_<version>_amd64.deb> [--url <folder>] [--out <dir>]" >&2; exit 2; }
shift
url="" out=""
while [ $# -gt 0 ]; do
  case "$1" in
    --url) url=${2%/}; shift ;;
    --out) out=$2; shift ;;
    *) echo "unknown: $1" >&2; exit 2 ;;
  esac
  shift
done
name=$(basename "$deb")
[[ $name =~ ^Parachute_([0-9]+\.[0-9]+\.[0-9]+(-(beta|rc)\.[0-9]+)?)_amd64\.deb$ ]] \
  || { echo "pkgbuild.sh: $name isn't named as the Linux workflow names the .deb (Parachute_<version>_amd64.deb)" >&2; exit 2; }
version=${BASH_REMATCH[1]}
pkgver=${version//-/}
sum=$(sha256sum "$deb" | cut -d' ' -f1)
if [ -n "$url" ]; then
  [[ $url =~ ^https:// ]] || { echo "pkgbuild.sh: --url must be https" >&2; exit 2; }
  source="$name::$url/$name"
else
  source="$name"
fi
pkgbuild=$(sed \
  -e "s|^_version=.*|_version=$version|" \
  -e "s|^pkgver=.*|pkgver=$pkgver|" \
  -e "s|^source_x86_64=.*|source_x86_64=(\"$source\")|" \
  -e "s|^sha256sums_x86_64=.*|sha256sums_x86_64=('$sum')|" \
  "$here/PKGBUILD")
# each line it changes must be there to change
for want in "_version=$version" "pkgver=$pkgver" "sha256sums_x86_64=('$sum')"; do
  grep -qxF "$want" <<< "$pkgbuild" || { echo "pkgbuild.sh: PKGBUILD has no line to set $want" >&2; exit 1; }
done
if [ -n "$out" ]; then mkdir -p "$out" && printf '%s\n' "$pkgbuild" > "$out/PKGBUILD"; echo "$out/PKGBUILD: parachute-bin $pkgver"; else printf '%s\n' "$pkgbuild"; fi
