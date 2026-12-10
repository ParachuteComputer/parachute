#!/usr/bin/env bash
# Install the Parachute app on Linux from its AppImage, for this user only: no root, nothing written outside your home
# (docs/INSTALL-LINUX.md). Any x86_64 Linux with a desktop: Omarchy, Arch, Ubuntu, Debian, Fedora…
#
#   scripts/install-linux.sh                     the newest regular release, from GitHub
#   scripts/install-linux.sh --prerelease        the newest release, a beta included
#   scripts/install-linux.sh --version 0.9.1     that release (or 0.9.1-beta.2)
#   scripts/install-linux.sh --file <path>       an AppImage you have (a build of next from the Linux workflow's artifact)
#   scripts/install-linux.sh --uninstall         take it off again (your key and your data stay: see below)
#
# What it puts where (XDG_DATA_HOME defaults to ~/.local/share):
#   $XDG_DATA_HOME/parachute/Parachute.AppImage            the app; it updates itself in this file (src-tauri/src/updates.rs)
#   $XDG_DATA_HOME/applications/parachute.desktop          the launcher entry, and the parachute:// link handler
#   $XDG_DATA_HOME/icons/hicolor/<size>/apps/parachute-app.png  its icon, taken from the AppImage
#   ~/.local/bin/parachute-app                             a link to the app, to start it from a terminal (not
#                                                          `parachute`: that is the hub's command line)
# A download is checked against the release's SHA256SUMS before anything is installed. --uninstall removes exactly these;
# your key (in the system keyring) and the app's data ($XDG_DATA_HOME/computer.parachute.app) are left in place.
# PARACHUTE_REPO (owner/name), PARACHUTE_GITHUB and PARACHUTE_GITHUB_API point it elsewhere (its tests use a local server).
set -euo pipefail

REPO=${PARACHUTE_REPO:-ParachuteComputer/parachute}
GITHUB=${PARACHUTE_GITHUB:-https://github.com}
API=${PARACHUTE_GITHUB_API:-https://api.github.com}

say() { printf '%s\n' "$*"; }
die() { printf 'install-linux: %s\n' "$*" >&2; exit 1; }
usage() { sed -n '5,9p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2; }

mode=latest file="" version=""
while [ $# -gt 0 ]; do
  case "$1" in
    --file) [ $# -ge 2 ] || usage; mode=file file=$2; shift ;;
    --version) [ $# -ge 2 ] || usage; mode=version version=${2#v}; shift ;;
    --prerelease) mode=prerelease ;;
    --uninstall) mode=uninstall ;;
    -h|--help) usage ;;
    *) printf 'install-linux: unknown argument %s\n' "$1" >&2; usage ;;
  esac
  shift
done

[ -n "${HOME:-}" ] && [ -d "$HOME" ] || die "HOME is not set to a folder"
data=${XDG_DATA_HOME:-$HOME/.local/share}
config=${XDG_CONFIG_HOME:-$HOME/.config}
dir=$data/parachute
app=$dir/Parachute.AppImage
desktop=$data/applications/parachute.desktop
icons=$data/icons/hicolor
bin=$HOME/.local/bin/parachute-app

# a desktop file's Exec can't carry every character: keep to the ones it takes as they are
case "$app" in *[\"\`\$\\%]*|*"
"*) die "the install folder ($dir) has a character a launcher entry can't hold: set XDG_DATA_HOME to a plainer path" ;; esac

refresh() {
  # each is optional: a bare window manager may have none of them
  if command -v update-desktop-database >/dev/null 2>&1; then update-desktop-database -q "$data/applications" 2>/dev/null || true; fi
  if command -v gtk-update-icon-cache >/dev/null 2>&1 && [ -f "$icons/index.theme" ]; then gtk-update-icon-cache -q -t "$icons" 2>/dev/null || true; fi
}

if [ "$mode" = uninstall ]; then
  rm -f "$app" "$desktop"
  rmdir "$dir" 2>/dev/null || true
  for f in "$icons"/*/apps/parachute-app.png; do [ -e "$f" ] && rm -f "$f"; done
  # only our own link: a parachute-app of anyone else's stays
  if [ -L "$bin" ] && [ "$(readlink "$bin")" = "$app" ]; then rm -f "$bin"; fi
  # the link handler set by `xdg-mime default`, if it is still ours
  if [ -f "$config/mimeapps.list" ]; then
    # (a mimeapps.list kept as a link, by a dotfiles manager, stays a link)
    sed -i --follow-symlinks '/^x-scheme-handler\/parachute=parachute\.desktop;\{0,1\}$/d' "$config/mimeapps.list"
  fi
  refresh
  say "Parachute is uninstalled. Your key stays in this computer's keyring and your data in $data/computer.parachute.app;"
  say "remove them yourself if you want them gone."
  exit 0
fi

if [ "$mode" != file ]; then
  arch=$(uname -m)
  [ "$arch" = x86_64 ] || die "the Parachute AppImage is built for x86_64, and this computer is $arch: there is no Parachute for it yet"
  command -v curl >/dev/null 2>&1 || die "curl is needed to download Parachute (or pass --file with an AppImage you have)"
fi

mkdir -p "$dir"
# the download and the icon's extraction happen beside the app, not in /tmp: nothing outside your home
work=$(mktemp -d "$dir/.install.XXXXXX")
trap 'rm -rf "$work"' EXIT

# https only, redirects too (a release's files redirect to GitHub's storage); plain http only to this machine (the tests)
proto='=https'
case "$GITHUB $API" in *http://127.0.0.1[:/]*|*http://localhost[:/]*) proto='=http,https' ;; esac
fetch() { curl -fsSL --proto "$proto" --proto-redir '=https' "$@"; }

# Which release, and its AppImage's name in it
if [ "$mode" != file ]; then
  case "$mode" in
    version)
      [[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+(-(beta|rc)\.[0-9]+)?$ ]] || die "--version takes a release's version: 0.9.1, or 0.9.1-beta.2"
      tag=v$version name="Parachute_${version}_amd64.AppImage" ;;
    latest|prerelease)
      # GitHub's "latest" is the newest regular release; the list's first is the newest of all, a beta included
      if [ "$mode" = latest ]; then what="$API/repos/$REPO/releases/latest"; else what="$API/repos/$REPO/releases?per_page=1"; fi
      json=$(fetch -H 'Accept: application/vnd.github+json' "$what") || die "couldn't reach GitHub's list of releases ($what)"
      url=$(printf '%s' "$json" | grep -o '"browser_download_url": *"[^"]*_amd64\.AppImage"' | head -1 | sed 's/.*"\(http[^"]*\)"$/\1/')
      if [ -z "$url" ]; then
        [ "$mode" = latest ] && die "the newest release on $REPO has no Linux AppImage yet: try --prerelease, --version, or --file"
        die "the newest release on $REPO, a beta included, has no Linux AppImage: try --version, or --file"
      fi
      name=${url##*/} tag=${url%/*} tag=${tag##*/} ;;
  esac
  base="$GITHUB/$REPO/releases/download/$tag"
  say "Downloading $name ($tag)…"
  fetch -o "$work/$name" "$base/$name" || die "couldn't download $base/$name"
  fetch -o "$work/SHA256SUMS" "$base/SHA256SUMS" || die "couldn't download the release's SHA256SUMS ($base/SHA256SUMS)"
  want=$(awk -v n="$name" '$2 == n || $2 == "*" n { print $1 }' "$work/SHA256SUMS")
  [ -n "$want" ] || die "$name isn't in the release's SHA256SUMS"
  got=$(sha256sum "$work/$name" | cut -d' ' -f1)
  [ "$got" = "$want" ] || die "$name doesn't match the release's SHA256SUMS (got $got): not installed"
  say "Checked against the release's SHA256SUMS."
  mv "$work/$name" "$work/Parachute.AppImage"; file=$name
else
  [ -f "$file" ] || die "no file at $file"
  # a copy: the file you gave is left as it is
  cp "$file" "$work/Parachute.AppImage"
fi
new=$work/Parachute.AppImage

# An AppImage (type 2): an ELF program with "AI" and 2 at bytes 8-10. Anything else isn't installed.
magic=$(od -An -tx1 -N11 "$new" | tr -d ' \n')
[ "${magic:0:8}" = 7f454c46 ] && [ "${magic:16:6}" = 414902 ] || die "$file isn't an AppImage (a type 2 AppImage starts with ELF and AI 2)"

# Its icon, from inside it (--appimage-extract needs no FUSE). Into the work folder, which is beside the app.
chmod 755 "$new"
( cd "$work" && "$new" --appimage-extract 'usr/share/icons/hicolor/*' >/dev/null 2>&1 ) || true
found=0
if [ -d "$work/squashfs-root/usr/share/icons/hicolor" ]; then
  for f in "$work"/squashfs-root/usr/share/icons/hicolor/*/apps/parachute-app.png; do
    [ -f "$f" ] || continue
    size=$(basename "$(dirname "$(dirname "$f")")")
    mkdir -p "$icons/$size/apps" && cp "$f" "$icons/$size/apps/parachute-app.png" && found=1
  done
fi
[ "$found" = 1 ] || die "$file has no Parachute icon inside: is it Parachute's AppImage?"

# The app, in its fixed place: moved in whole from beside it, so a running copy keeps its old file
mv -f "$new" "$app"

mkdir -p "$data/applications"
cat > "$desktop.new" <<EOF
[Desktop Entry]
Type=Application
Name=Parachute
Comment=One app for your vaults and the applets that grow on them
Exec="$app" %u
TryExec=$app
Icon=parachute-app
Terminal=false
Categories=Office;
MimeType=x-scheme-handler/parachute;
StartupWMClass=parachute-app
EOF
mv -f "$desktop.new" "$desktop"

mkdir -p "$HOME/.local/bin"
# only where there is nothing, or this installer's own link: anything else there is someone else's
if { [ ! -e "$bin" ] && [ ! -L "$bin" ]; } || { [ -L "$bin" ] && [ "$(readlink "$bin")" = "$app" ]; }; then
  ln -sfn "$app" "$bin"
else
  say "(left $bin alone: it isn't a link this installer made)"
fi

refresh
# parachute:// links open Parachute (sign-in returns, links to notes)
# (xdg-mime writes ~/.config/mimeapps.list, and can't when ~/.config isn't there yet: a fresh home)
if command -v xdg-mime >/dev/null 2>&1; then mkdir -p "$config"; xdg-mime default parachute.desktop x-scheme-handler/parachute 2>/dev/null || true; fi

say "Parachute is installed: $app"
say "Start it from your launcher (Omarchy: Super + Space, then Parachute), or run: parachute-app"
case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) say "(~/.local/bin isn't on your PATH: run it as $app)";; esac
