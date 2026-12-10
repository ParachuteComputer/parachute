#!/usr/bin/env bash
# Tests scripts/install-linux.sh end to end, in a throwaway HOME: install from a file and from a release (a local
# stand-in for GitHub, its SHA256SUMS checked), the launcher entry and the parachute:// handler (a link opened through
# the entry reaches the app), reinstall, refusals (no file, not an AppImage, a download that doesn't match its sum), and
# --uninstall. Every install runs in bubblewrap with the whole system read-only but the throwaway HOME: a write anywhere
# else fails the run. linux.yml also runs it against the real AppImage it built.
#   scripts/install-linux.test.sh [<a real Parachute AppImage>]
# Needs cc (a stand-in AppImage), python3 (the release server) and bwrap (PARACHUTE_TEST_NO_BWRAP=1 runs without it,
# losing the check that nothing is written outside HOME).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
installer=$here/install-linux.sh
real=${1:-}

T=$(mktemp -d)
server_pid=""
cleanup() { [ -z "$server_pid" ] || kill "$server_pid" 2>/dev/null || true; rm -rf "$T"; }
trap cleanup EXIT

pass=0
ok() { pass=$((pass + 1)); printf 'ok %d - %s\n' "$pass" "$*"; }
fail() { printf 'FAIL: %s\n' "$*" >&2; exit 1; }

if command -v bwrap >/dev/null 2>&1 && bwrap --ro-bind / / --dev /dev true 2>/dev/null; then
  sandbox=1
elif [ -n "${PARACHUTE_TEST_NO_BWRAP:-}" ]; then
  sandbox=""
  echo "# no bubblewrap: writes outside HOME aren't caught in this run"
else
  fail "bubblewrap (bwrap) is needed to check nothing is written outside HOME (or set PARACHUTE_TEST_NO_BWRAP=1)"
fi

# The installer, as a person runs it, in a fresh HOME: the system read-only, only HOME (and /dev, /proc) writable.
# XDG variables unset, so the defaults under HOME are what's tested.
run() {
  local home=$1; shift
  local env=(env -i "HOME=$home" "PATH=$PATH" "LANG=C.UTF-8")
  [ -z "${PARACHUTE_GITHUB:-}" ] || env+=("PARACHUTE_GITHUB=$PARACHUTE_GITHUB" "PARACHUTE_GITHUB_API=$PARACHUTE_GITHUB_API" "PARACHUTE_REPO=$PARACHUTE_REPO")
  if [ -n "$sandbox" ]; then
    bwrap --ro-bind / / --dev /dev --proc /proc --tmpfs /tmp --bind "$home" "$home" --ro-bind "$T/files" "$T/files" \
      --die-with-parent "${env[@]}" bash "$installer" "$@"
  else
    "${env[@]}" bash "$installer" "$@"
  fi
}
# /tmp is a fresh tmpfs inside the sandbox, so a write there wouldn't fail: it is checked to stay empty instead
run_checked() {
  local home=$1; shift
  if [ -n "$sandbox" ]; then
    local env=(env -i "HOME=$home" "PATH=$PATH" "LANG=C.UTF-8")
    [ -z "${PARACHUTE_GITHUB:-}" ] || env+=("PARACHUTE_GITHUB=$PARACHUTE_GITHUB" "PARACHUTE_GITHUB_API=$PARACHUTE_GITHUB_API" "PARACHUTE_REPO=$PARACHUTE_REPO")
    bwrap --ro-bind / / --dev /dev --proc /proc --tmpfs /tmp --bind "$home" "$home" --ro-bind "$T/files" "$T/files" \
      --die-with-parent "${env[@]}" T="$T" bash -c '"$@"; s=$?; left=$(find /tmp -mindepth 1 \( -type f -o -type l \) -not -path "$T/*" | head -5); [ -z "$left" ] || { echo "wrote outside HOME: $left" >&2; exit 99; }; exit $s' _ bash "$installer" "$@"
  else
    run "$home" "$@"
  fi
}
fresh() { local h; h=$(mktemp -d "$T/home.XXXXXX"); echo "$h"; }

# ── a stand-in AppImage: an ELF program with the AppImage type 2 mark, which extracts an icon as the runtime does and
# otherwise writes the arguments it was started with to $HOME/started (the link the launcher handed it)
mkdir -p "$T/files" "$T/build"
cat > "$T/build/fake.c" <<'EOF'
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
static const unsigned char png[] = {0x89,'P','N','G','\r','\n',0x1a,'\n'};
int main(int argc, char **argv) {
  if (argc > 1 && strcmp(argv[1], "--appimage-extract") == 0) {
    const char *d[] = {"squashfs-root", "squashfs-root/usr", "squashfs-root/usr/share", "squashfs-root/usr/share/icons",
      "squashfs-root/usr/share/icons/hicolor", "squashfs-root/usr/share/icons/hicolor/128x128",
      "squashfs-root/usr/share/icons/hicolor/128x128/apps", "squashfs-root/usr/share/icons/hicolor/32x32",
      "squashfs-root/usr/share/icons/hicolor/32x32/apps"};
    for (unsigned i = 0; i < sizeof d / sizeof *d; i++) mkdir(d[i], 0755);
    const char *f[] = {"squashfs-root/usr/share/icons/hicolor/128x128/apps/parachute-app.png",
      "squashfs-root/usr/share/icons/hicolor/32x32/apps/parachute-app.png"};
    for (unsigned i = 0; i < 2; i++) { FILE *o = fopen(f[i], "wb"); fwrite(png, 1, sizeof png, o); fclose(o); }
    return 0;
  }
  char p[4096]; snprintf(p, sizeof p, "%s/started", getenv("HOME"));
  FILE *o = fopen(p, "w");
  for (int i = 1; i < argc; i++) fprintf(o, "%s\n", argv[i]);
  fclose(o);
  return 0;
}
EOF
cc -O1 -o "$T/files/Parachute_1.2.3_amd64.AppImage" "$T/build/fake.c"
# bytes 8-10: "AI" 2 (ELF's ABI-version and padding, which Linux ignores)
printf 'AI\002' | dd of="$T/files/Parachute_1.2.3_amd64.AppImage" bs=1 seek=8 conv=notrunc status=none
fake=$T/files/Parachute_1.2.3_amd64.AppImage
printf 'not an appimage\n' > "$T/files/notes.txt"
head -c 4096 /dev/urandom > "$T/files/random.bin"

check_installed() {
  local h=$1 label=$2
  local app=$h/.local/share/parachute/Parachute.AppImage desktop=$h/.local/share/applications/parachute.desktop
  [ -x "$app" ] || fail "$label: the AppImage isn't at $app, executable"
  [ -f "$desktop" ] || fail "$label: no launcher entry at $desktop"
  grep -qx "Exec=\"$app\" %u" "$desktop" || fail "$label: the entry doesn't start the AppImage with the link (%u): $(grep Exec "$desktop")"
  grep -qx 'MimeType=x-scheme-handler/parachute;' "$desktop" || fail "$label: the entry doesn't handle parachute://"
  grep -qx 'Icon=parachute-app' "$desktop" || fail "$label: no icon named in the entry"
  # the window's class is the program's name: the dock matches the window to this entry by it
  grep -qx 'StartupWMClass=parachute-app' "$desktop" || fail "$label: the entry's window class isn't the program's"
  [ -f "$h/.local/share/icons/hicolor/128x128/apps/parachute-app.png" ] || fail "$label: no icon installed"
  [ "$(readlink "$h/.local/bin/parachute-app")" = "$app" ] || fail "$label: ~/.local/bin/parachute-app doesn't link to the app"
  if command -v desktop-file-validate >/dev/null 2>&1; then desktop-file-validate "$desktop" || fail "$label: the entry isn't valid"; fi
  if command -v xdg-mime >/dev/null 2>&1; then
    # set as the default (mimeapps.list), not only listed by the entry's MimeType
    grep -q '^x-scheme-handler/parachute=parachute.desktop' "$h/.config/mimeapps.list" 2>/dev/null || fail "$label: parachute:// isn't set as the default in ~/.config/mimeapps.list"
    local d; d=$(env -i HOME="$h" PATH="$PATH" xdg-mime query default x-scheme-handler/parachute 2>/dev/null || true)
    [ "$d" = parachute.desktop ] || fail "$label: parachute:// isn't handled by parachute.desktop (xdg-mime says '$d')"
  fi
  [ -z "$(find "$h/.local/share/parachute" -name '.install.*')" ] || fail "$label: the work folder was left behind"
}

# ── from a file
h=$(fresh)
run_checked "$h" --file "$fake" > "$T/out" || fail "install --file: $(cat "$T/out")"
check_installed "$h" "--file"
cmp -s "$fake" "$h/.local/share/parachute/Parachute.AppImage" || fail "--file: the installed AppImage isn't the file given"
ok "installs a given AppImage: the app, the entry with parachute:// and %u, the icon, the link, nothing outside HOME"

# a link opened through the entry, as the desktop opens one, reaches the app
if command -v gio >/dev/null 2>&1; then
  env -i HOME="$h" PATH="$PATH" XDG_DATA_HOME="$h/.local/share" gio launch "$h/.local/share/applications/parachute.desktop" 'parachute://open?url=https%3A%2F%2Fhub.example%2Fn' 2>/dev/null
  for _ in $(seq 50); do [ -f "$h/started" ] && break; sleep 0.1; done
  [ "$(cat "$h/started" 2>/dev/null)" = 'parachute://open?url=https%3A%2F%2Fhub.example%2Fn' ] || fail "the link opened through the entry didn't reach the app: '$(cat "$h/started" 2>/dev/null)'"
  ok "a parachute:// link opened through the launcher entry reaches the app"
else
  echo "# skip: no gio to open a link through the entry"
fi

# reinstall over it (a newer file), and the app's own data is never touched
mkdir -p "$h/.local/share/computer.parachute.app" && echo keep > "$h/.local/share/computer.parachute.app/state"
cp "$fake" "$T/build/newer.AppImage" && printf 'newer' >> "$T/build/newer.AppImage"
cp "$T/build/newer.AppImage" "$T/files/newer.AppImage"
run_checked "$h" --file "$T/files/newer.AppImage" > "$T/out" || fail "reinstall: $(cat "$T/out")"
cmp -s "$T/files/newer.AppImage" "$h/.local/share/parachute/Parachute.AppImage" || fail "reinstall didn't replace the app"
check_installed "$h" "reinstall"
ok "reinstalls over an existing install"

# ── refusals: nothing installed
for bad in "$T/files/missing.AppImage" "$T/files/notes.txt" "$T/files/random.bin"; do
  h2=$(fresh)
  if run "$h2" --file "$bad" > "$T/out" 2>&1; then fail "installed $bad"; fi
  [ ! -e "$h2/.local/share/parachute/Parachute.AppImage" ] && [ ! -e "$h2/.local/share/applications/parachute.desktop" ] || fail "$bad left an install behind"
  grep -q -E "no file at|isn't an AppImage" "$T/out" || fail "$bad: refused without saying why: $(cat "$T/out")"
done
ok "refuses a missing file, a text file and random bytes, and installs nothing"

# ── --uninstall: exactly what it installed; the app's data and someone else's ~/.local/bin/parachute-app stay
run_checked "$h" --uninstall > "$T/out" || fail "uninstall: $(cat "$T/out")"
[ ! -e "$h/.local/share/parachute" ] || fail "uninstall left $(ls -A "$h/.local/share/parachute")"
[ ! -e "$h/.local/share/applications/parachute.desktop" ] || fail "uninstall left the entry"
[ -z "$(find "$h/.local/share/icons" -name parachute-app.png)" ] || fail "uninstall left an icon"
[ ! -e "$h/.local/bin/parachute-app" ] && [ ! -L "$h/.local/bin/parachute-app" ] || fail "uninstall left the link"
! grep -q 'x-scheme-handler/parachute' "$h/.config/mimeapps.list" 2>/dev/null || fail "uninstall left the parachute:// handler in mimeapps.list"
[ "$(cat "$h/.local/share/computer.parachute.app/state")" = keep ] || fail "uninstall touched the app's data"
grep -q 'keyring' "$T/out" || fail "uninstall doesn't say the key stays"
ok "--uninstall removes what it installed, keeps the app's data, and says so"

# someone else's parachute-app: a file, or a link elsewhere (a tool installed with npm's prefix in ~/.local); and the hub's
# own command line, `parachute`, is never touched
for kind in file link; do
  h=$(fresh)
  mkdir -p "$h/.local/bin" "$h/.local/lib/other"
  printf '#!/bin/sh\necho mine\n' > "$h/.local/lib/other/tool" && chmod +x "$h/.local/lib/other/tool"
  if [ "$kind" = file ]; then cp "$h/.local/lib/other/tool" "$h/.local/bin/parachute-app"; else ln -s "$h/.local/lib/other/tool" "$h/.local/bin/parachute-app"; fi
  ln -s "$h/.local/lib/other/tool" "$h/.local/bin/parachute"
  run "$h" --file "$fake" > "$T/out" || fail "install beside another parachute-app ($kind): $(cat "$T/out")"
  grep -q "isn't a link this installer made" "$T/out" || fail "($kind) the install didn't say it left ~/.local/bin/parachute-app alone"
  run "$h" --uninstall > /dev/null
  [ "$("$h/.local/bin/parachute-app")" = mine ] || fail "($kind) someone else's ~/.local/bin/parachute-app was replaced or removed"
  [ "$(readlink "$h/.local/bin/parachute")" = "$h/.local/lib/other/tool" ] || fail "($kind) the hub's parachute command was touched"
  if [ "$kind" = link ]; then [ -L "$h/.local/bin/parachute-app" ] || fail "(link) someone else's link was made a file"; fi
done
ok "never replaces or removes a ~/.local/bin/parachute-app it didn't make (a file or a link), nor the hub's parachute"

# a mimeapps.list kept as a link (a dotfiles manager) stays a link through --uninstall
h=$(fresh)
run "$h" --file "$fake" > /dev/null
mkdir -p "$h/dotfiles" && mv "$h/.config/mimeapps.list" "$h/dotfiles/mimeapps.list" && ln -s "$h/dotfiles/mimeapps.list" "$h/.config/mimeapps.list"
run "$h" --uninstall > /dev/null
[ -L "$h/.config/mimeapps.list" ] || fail "--uninstall turned the linked mimeapps.list into a file"
! grep -q 'x-scheme-handler/parachute' "$h/dotfiles/mimeapps.list" || fail "--uninstall left the handler in the linked mimeapps.list"
ok "--uninstall keeps a linked mimeapps.list a link"

# ── from a release: a local stand-in for GitHub (the API's answers and the release's files)
rel=$T/files/srv
mkdir -p "$rel/api/repos/o/r/releases" "$rel/gh/o/r/releases/download/v1.2.3" "$rel/gh/o/r/releases/download/v1.2.4-beta.1"
cp "$fake" "$rel/gh/o/r/releases/download/v1.2.3/Parachute_1.2.3_amd64.AppImage"
( cd "$rel/gh/o/r/releases/download/v1.2.3" && sha256sum Parachute_1.2.3_amd64.AppImage > SHA256SUMS && echo "0000  Parachute_1.2.3_arm64.apk" >> SHA256SUMS )
cp "$T/build/newer.AppImage" "$rel/gh/o/r/releases/download/v1.2.4-beta.1/Parachute_1.2.4-beta.1_amd64.AppImage"
# a sum that doesn't match the file
echo "$(printf '0%.0s' $(seq 64))  Parachute_1.2.4-beta.1_amd64.AppImage" > "$rel/gh/o/r/releases/download/v1.2.4-beta.1/SHA256SUMS"
port=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])')
cat > "$rel/api/repos/o/r/releases/latest" <<EOF
{
  "tag_name": "v1.2.3",
  "assets": [
    { "name": "Parachute_1.2.3_aarch64.dmg", "browser_download_url": "http://127.0.0.1:$port/gh/o/r/releases/download/v1.2.3/Parachute_1.2.3_aarch64.dmg" },
    { "name": "Parachute_1.2.3_amd64.AppImage", "browser_download_url": "http://127.0.0.1:$port/gh/o/r/releases/download/v1.2.3/Parachute_1.2.3_amd64.AppImage" }
  ]
}
EOF
python3 -m http.server "$port" --bind 127.0.0.1 --directory "$rel" > "$T/server.log" 2>&1 &
server_pid=$!
for _ in $(seq 50); do curl -fs "http://127.0.0.1:$port/api/repos/o/r/releases/latest" > /dev/null 2>&1 && break; sleep 0.1; done
export PARACHUTE_GITHUB="http://127.0.0.1:$port/gh" PARACHUTE_GITHUB_API="http://127.0.0.1:$port/api" PARACHUTE_REPO=o/r

if [ "$(uname -m)" = x86_64 ]; then
  h=$(fresh)
  run_checked "$h" > "$T/out" || fail "install the latest release: $(cat "$T/out")"
  check_installed "$h" "latest"
  grep -q 'Checked against the release' "$T/out" || fail "latest: no word of the SHA256SUMS check"
  ok "installs the newest release, checked against its SHA256SUMS"

  h=$(fresh)
  run_checked "$h" --version 1.2.3 > "$T/out" || fail "install --version: $(cat "$T/out")"
  check_installed "$h" "--version"
  ok "installs a named release (--version 1.2.3)"

  h=$(fresh)
  if run "$h" --version 1.2.4-beta.1 > "$T/out" 2>&1; then fail "installed a download that doesn't match its SHA256SUMS"; fi
  grep -q "doesn't match the release's SHA256SUMS" "$T/out" || fail "a bad sum was refused without saying so: $(cat "$T/out")"
  [ ! -e "$h/.local/share/parachute/Parachute.AppImage" ] || fail "a download that doesn't match its sum was installed"
  [ -z "$(find "$h" -name '*.AppImage')" ] || fail "the refused download was left in HOME"
  ok "refuses a download that doesn't match the release's SHA256SUMS, and leaves nothing"

  h=$(fresh)
  if run "$h" --version 'v1.2.3; rm -rf ~' > "$T/out" 2>&1; then fail "took a version that isn't one"; fi
  ok "refuses a --version that isn't a release's version"
else
  h=$(fresh)
  if run "$h" > "$T/out" 2>&1; then fail "downloaded an x86_64 AppImage on $(uname -m)"; fi
  grep -q 'built for x86_64' "$T/out" || fail "refused on $(uname -m) without saying why: $(cat "$T/out")"
  echo "# skip: the release downloads (this is $(uname -m); the AppImage is x86_64): checked it refuses instead"
  ok "refuses to download the x86_64 AppImage on $(uname -m)"
fi

# ── the real AppImage, when given (linux.yml): its own icon, extracted by its own runtime
if [ -n "$real" ]; then
  cp "$real" "$T/files/real.AppImage"
  h=$(fresh)
  run_checked "$h" --file "$T/files/real.AppImage" > "$T/out" || fail "install the real AppImage: $(cat "$T/out")"
  check_installed "$h" "real AppImage"
  file "$h/.local/share/icons/hicolor/128x128/apps/parachute-app.png" | grep -q 'PNG image' || fail "the real AppImage's icon isn't a PNG"
  ok "installs the real AppImage ($(basename "$real")), its icon from inside it"
fi

echo "all $pass passed"
