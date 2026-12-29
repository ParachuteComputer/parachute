#!/usr/bin/env bash
# The Linux build checked as it ships, and started and used as a person would (linux.yml; docs/INSTALL-LINUX.md):
#  1. the .deb: its package fields, Ubuntu/Debian's dependencies, the program, the launcher entry (the parachute:// handler,
#     with %u so a clicked link reaches the app), the icons;
#  2. the AppImage: the AppImage mark, and inside it (--appimage-extract) the same entry and icon, and a program whose
#     libraries all resolve;
#  3. the AppImage started in a throwaway home with a keyring (gnome-keyring, as on Omarchy), driven through AT-SPI
#     (scripts/linux-ax.py): the first screen shows (the shell loaded, and answered the page: no key yet), a recovery key
#     pasted is kept, and is an item in the Secret Service; then a parachute:// link opened while it runs goes to the
#     running copy (one copy at a time, src-tauri/src/lib.rs), which opens it, instead of starting a second.
#   scripts/linux-smoke.sh <Parachute_…_amd64.AppImage> <Parachute_…_amd64.deb> [<folder for screenshots and notes>]
# Run it with an X display (xvfb-run; the AppImage takes Wayland on a Wayland session, which this doesn't cover) inside a
# D-Bus session (dbus-run-session), with gnome-keyring, secret-tool, the AT-SPI bus (at-spi2-core) and python3-gi's
# Atspi. PARACHUTE_SMOKE_INSTALLED=<binary> also starts an installed copy (the .deb's /usr/bin/parachute-app) to its first screen.
set -euo pipefail
appimage=$(realpath "$1") deb=$(realpath "$2") out=${3:-linux-smoke}
mkdir -p "$out" && out=$(realpath "$out")
here=$(cd "$(dirname "$0")" && pwd)
say() { echo "== $*"; }
work=$(mktemp -d)
pids=()
cleanup() { for p in "${pids[@]}"; do kill "$p" 2>/dev/null || true; done; rm -rf "$work"; }
trap cleanup EXIT
fail() {
  echo "FAIL: $*" >&2
  ax dump > "$out/failed-ui.txt" 2>&1 || true
  shot failed
  exit 1
}
# the program is parachute-app on Linux (src-tauri/tauri.linux.conf.json): `parachute` is the hub's command line
ax() { python3 "$here/linux-ax.py" parachute-app "$@"; }
# a screenshot of the X display, when there is one to take
shot() { if [ -n "${DISPLAY:-}" ] && command -v import >/dev/null 2>&1; then sleep 1; import -window root "$out/$1.png" 2>/dev/null || true; fi; }

# the launcher entry, as both bundles carry it
check_entry() {
  local f=$1 where=$2
  [ -f "$f" ] || fail "$where: no launcher entry"
  cat "$f" > "$out/$(basename "$where").desktop"
  grep -qx 'Exec=parachute-app %u' "$f" || fail "$where: the entry doesn't hand the app the link (Exec … %u): $(grep '^Exec' "$f")"
  grep -q '^MimeType=.*x-scheme-handler/parachute' "$f" || fail "$where: the entry doesn't handle parachute://"
  grep -qx 'Icon=parachute-app' "$f" || fail "$where: the entry names no icon"
  grep -q '^Categories=..*' "$f" || fail "$where: the entry has no category (it'd sit in no launcher section)"
  if command -v desktop-file-validate >/dev/null 2>&1; then desktop-file-validate "$f" || fail "$where: the entry isn't valid"; fi
}

say "the .deb"
mkdir -p "$work/deb/control" "$work/deb/data"
ar p "$deb" control.tar.gz | tar -xz -C "$work/deb/control"
ar p "$deb" data.tar.gz | tar -xz -C "$work/deb/data"
cat "$work/deb/control/control" | tee "$out/deb-control.txt"
field() { sed -n "s/^$1: //p" "$work/deb/control/control"; }
[ "$(field Package)" = parachute ] || fail "the package isn't called parachute"
[ "$(field Architecture)" = amd64 ] || [ -n "${PARACHUTE_SMOKE_ANY_ARCH:-}" ] || fail "the .deb is for $(field Architecture), not amd64"
for d in libwebkit2gtk-4.1-0 libgtk-3-0 gstreamer1.0-plugins-good; do field Depends | tr ',' '\n' | sed 's/^ *//' | grep -q "^$d" || fail "the .deb doesn't depend on $d"; done
[ -x "$work/deb/data/usr/bin/parachute-app" ] || fail "no /usr/bin/parachute-app in the .deb"
check_entry "$work/deb/data/usr/share/applications/Parachute.desktop" "deb"
ls "$work"/deb/data/usr/share/icons/hicolor/*/apps/parachute-app.png > /dev/null 2>&1 || fail "no icon in the .deb"
echo "ok: $(field Package) $(field Version) ($(field Architecture)), Depends: $(field Depends)"

say "the AppImage"
magic=$(od -An -tx1 -N11 "$appimage" | tr -d ' \n')
[ "${magic:0:8}" = 7f454c46 ] && [ "${magic:16:6}" = 414902 ] || fail "$appimage isn't a type 2 AppImage"
chmod +x "$appimage"
( cd "$work" && "$appimage" --appimage-extract > /dev/null ) || fail "the AppImage doesn't extract"
root=$work/squashfs-root
[ -x "$root/AppRun" ] && [ -x "$root/usr/bin/parachute-app" ] || fail "no AppRun or usr/bin/parachute-app inside"
check_entry "$root/Parachute.desktop" "appimage"
[ -f "$root/parachute-app.png" ] && [ -f "$root/usr/share/icons/hicolor/128x128/apps/parachute-app.png" ] || fail "no icon inside the AppImage"
missing=$(LD_LIBRARY_PATH="$root/usr/lib" ldd "$root/usr/bin/parachute-app" | grep 'not found' || true)
[ -z "$missing" ] || fail "libraries the program can't find: $missing"
echo "ok: $(du -h "$appimage" | cut -f1), its entry, icon and libraries in place"
# WebKit's web process aborts on a sound without autoaudiosink, is silent without pulsesink, and plays a Mac's or an
# iPhone's voice note with faad: they must load from the AppImage's own plugins, with its own GStreamer
LD_LIBRARY_PATH="$root/usr/lib" GST_PLUGIN_SYSTEM_PATH_1_0="$root/usr/lib/gstreamer-1.0" GST_PLUGIN_PATH_1_0="" \
  GST_REGISTRY_1_0="$work/gst-registry" GST_REGISTRY_FORK=no python3 "$here/linux-gst.py" "$root/usr/lib/libgstreamer-1.0.so.0" \
  autoaudiosink pulsesink playbin scaletempo opusdec faad || fail "the AppImage's GStreamer can't play a sound"

say "start it, fresh (a throwaway home, a keyring as on Omarchy)"
home=$work/home && mkdir -p "$home"
export HOME=$home XDG_DATA_HOME=$home/.local/share XDG_CONFIG_HOME=$home/.config XDG_CACHE_HOME=$home/.cache
mkdir -p "$XDG_DATA_HOME" "$XDG_CONFIG_HOME" "$XDG_CACHE_HOME"
# the keyring's control socket here too, never beside a keyring this machine's own session runs
export XDG_RUNTIME_DIR=$work/run && mkdir -m 700 "$XDG_RUNTIME_DIR"
[ -n "${DBUS_SESSION_BUS_ADDRESS:-}" ] || fail "no D-Bus session: run it in dbus-run-session"
# a keyring as Omarchy's login leaves it (gnome-keyring, a default keyring, unlocked), in the throwaway home: the Secret
# Service the app keeps its key in
eval "$(printf '' | gnome-keyring-daemon --replace --unlock --daemonize --components=secrets)"
python3 "$here/linux-keyring.py" || fail "no default keyring in the Secret Service"
# accessibility on, so linux-ax.py can read and press what the person would: the accessibility bus started here, as a
# desktop session starts it (D-Bus activation through systemd isn't there in a bare dbus-run-session)
export NO_AT_BRIDGE=0 GTK_A11Y=atspi
for l in /usr/libexec/at-spi-bus-launcher /usr/lib/at-spi-bus-launcher /usr/lib/at-spi2-core/at-spi-bus-launcher; do
  if [ -x "$l" ]; then "$l" --launch-immediately > "$out/at-spi.log" 2>&1 & pids+=("$!"); break; fi
done
sleep 1
# and its registry, which lists the apps on it (activated on the accessibility bus where it can be; a second one leaves)
for r in /usr/libexec/at-spi2-registryd /usr/lib/at-spi2-registryd /usr/lib/at-spi2-core/at-spi2-registryd; do
  if [ -x "$r" ]; then "$r" >> "$out/at-spi.log" 2>&1 & pids+=("$!"); break; fi
done
sleep 1
gsettings set org.gnome.desktop.interface toolkit-accessibility true 2>/dev/null || true
# WebKit on a virtual display: no GPU (docs/INSTALL-LINUX.md says when a person needs it)
export WEBKIT_DISABLE_DMABUF_RENDERER=1
"$appimage" > "$out/app.log" 2>&1 &
app=$!
pids+=("$app")
ax wait "Bring your key" 90 || { cat "$out/app.log" >&2; fail "the first screen didn't show (the shell, and its answer about the key)"; }
kill -0 "$app" 2>/dev/null || fail "the app exited"
shot 01-first-screen
echo "ok: the first screen, Bring your key"

say "paste a recovery key: kept in the Secret Service"
# a throwaway key (a secp256k1 secret, 32 bytes as hex)
sk=$(od -An -tx1 -N32 /dev/urandom | tr -d ' \n')
ax press "Bring your key" || fail "no Bring your key"
ax press "Use an existing key" || fail "no Use an existing key"
ax type "Your recovery key" "$sk" || fail "no recovery key field"
shot 02-key-pasted
ax press "Use this key" || fail "no Use this key"
ax wait "Sign in with your key" 30 || fail "the key wasn't kept"
shot 03-key-kept
kept=$(secret-tool lookup service computer.parachute.app username nostr-key || true)
[[ $kept == nsec1* ]] || fail "the key isn't an item in the Secret Service (computer.parachute.app / nostr-key)"
echo "ok: the key is in the keyring (secret-tool finds computer.parachute.app / nostr-key)"

say "a parachute:// link while it runs: to the running copy"
"$appimage" 'parachute://open?url=https%3A%2F%2Fhub.example.invalid%2Fnotes%2Fa' > "$out/second.log" 2>&1 &
second=$!
pids+=("$second")
for _ in $(seq 60); do kill -0 "$second" 2>/dev/null || break; sleep 0.5; done
if kill -0 "$second" 2>/dev/null; then fail "a second copy started and stayed for the link, beside the running one"; fi
kill -0 "$app" 2>/dev/null || fail "the running copy exited when the link came"
# the running copy opens it: this link's address is no note's, which it says
ax wait "open this link" 20 || fail "the running copy didn't open the link"
shot 04-after-link
echo "ok: the second copy handed the link over and left; the running copy opened it"
kill "$app" 2>/dev/null || true
wait "$app" 2>/dev/null || true

if [ -n "${PARACHUTE_SMOKE_INSTALLED:-}" ]; then
  say "the installed copy ($PARACHUTE_SMOKE_INSTALLED)"
  missing=$(ldd "$PARACHUTE_SMOKE_INSTALLED" | grep 'not found' || true)
  [ -z "$missing" ] || fail "the installed program's libraries aren't all there: $missing"
  rm -rf "$XDG_DATA_HOME/computer.parachute.app"
  secret-tool clear service computer.parachute.app username nostr-key || true
  "$PARACHUTE_SMOKE_INSTALLED" > "$out/installed.log" 2>&1 &
  inst=$!
  pids+=("$inst")
  ax wait "Bring your key" 90 || { cat "$out/installed.log" >&2; fail "the installed copy's first screen didn't show"; }
  shot 05-installed
  kill "$inst" 2>/dev/null || true
  echo "ok: the installed copy starts to its first screen"
fi

echo "ok: the Linux build installs, starts, keeps a key in the keyring and takes a link"
