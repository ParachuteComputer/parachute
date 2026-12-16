#!/usr/bin/env bash
# Sign in on the Mac app as a person would, driven through accessibility (scripts/mac-ax.swift): paste a recovery key,
# check it went into the login Keychain, add a throwaway hub on loopback (two vaults) as the person's Parachute and sign
# in to it with the key (the shell lists the key's vaults, the hub's key door, one consent page, back into the app with
# both vaults: docs/design/ONE-SIGN-IN.md); then check Remove asks this Mac's unlock, take the key out and make a new
# one; then the same again and pair a key in from a stand-in for the Uni app (examples/pair_send.rs), pasting its link.
# Run after scripts/mac-smoke.sh installed the app. Needs PARACHUTE_CORE (a parachute-core binary), PAIR_SEND (the
# built pair_send example) and node.
#   scripts/mac-signin.sh [<folder for screenshots>]
set -euo pipefail
# it replaces /Applications/Parachute.app's key in the login Keychain with throwaway ones: CI only, or say so
[ "${CI:-}" = true ] || [ "${PARACHUTE_MAC_DRIVE:-}" = yes ] || { echo "This removes the Parachute key in your Keychain. On a machine of your own, set PARACHUTE_MAC_DRIVE=yes." >&2; exit 2; }
out=${1:-mac-smoke}
mkdir -p "$out"
here=$(cd "$(dirname "$0")" && pwd)
app=/Applications/Parachute.app
exe=$(defaults read "$app/Contents/Info" CFBundleExecutable)
say() { echo "== $*"; }
fail() { echo "FAIL: $*" >&2; ax dump > "$out/failed-ui.txt" 2>&1 || true; screencapture -x "$out/failed.png" || true; exit 1; }
ax() { "$axbin" "$exe" "$@"; }
shot() { sleep 1; screencapture -x "$out/$1.png" || true; }
: "${PARACHUTE_CORE:?set PARACHUTE_CORE to a parachute-core binary}"
: "${PAIR_SEND:?set PAIR_SEND to the built pair_send example (cargo build --example pair_send)}"
keychain() { security find-generic-password -s computer.parachute.app -a nostr-key > /dev/null 2>&1; }
to_you() {
  ax press "Settings" || fail "no Settings"
  # (Settings is a list; the key is on its page You, the first row: T-476 coherence)
  ax press-row "You" || fail "no You in Settings"
}
# Remove asks what confirms on this device first (T-765 Phase 2): on a Mac its own unlock, Touch ID or the login
# password on the system's sheet, which nothing on a runner can answer (this driver reaches only the app's windows). So:
# Remove, check the unlock is pending (macOS's sheet says it is to remove the key, the key stays, the app says no refusal,
# Remove and Keep still wait), then quit the
# app (its pending unlock goes with it), take the key out of the Keychain as a person could without the app, and open
# the app again with none. The Keychain's own clear is cargo's on this runner (key.rs
# the_mac_keeps_the_key_in_its_keychain); the app's Remove finishing end to end is the web e2e's (keyswhen.spec.ts).
# The refusals the app would say if the unlock failed at once instead of waiting (keyring.rs, key.rs, levels.rs).
REFUSED='device unlock|Set a password on this Mac|Parachute is locked|can.t be read|unlock failed|timed out'
remove_key() {
  to_you
  ax press "Remove from this device" || fail "no Remove from this device"
  ax press "Remove" || fail "no Remove"
  sleep 3
  shot "$1-remove-asks-unlock"
  keychain || fail "Remove took the key without asking this Mac's unlock"
  ax dump > "$out/$1-remove-ui.txt" 2>&1 || true
  if grep -E "$REFUSED" "$out/$1-remove-ui.txt"; then fail "Remove was refused at once instead of asking this Mac's unlock"; fi
  ax wait "Keep" 1 || fail "Remove isn't waiting on the unlock"
  # the system's own unlock sheet, saying what it is for (coreautha on the runner's macOS; SecurityAgent on older ones)
  sheet() { for p in coreautha SecurityAgent; do "$axbin" "$p" dump 2>/dev/null | grep -qi "remove your key" && { echo "$p"; return 0; }; done; return 1; }
  where=$(sheet) || fail "no unlock sheet from macOS says it is to remove the key"
  echo "(the unlock sheet, in $where)"
  echo "Remove asks this Mac's unlock; unanswered, the key stays in the Keychain"
  pkill -x "$exe" || true
  for _ in $(seq 20); do pgrep -x "$exe" > /dev/null || break; sleep 0.25; done
  if pgrep -x "$exe" > /dev/null; then pkill -9 -x "$exe" || true; sleep 1; fi
  pgrep -x "$exe" > /dev/null && fail "the app didn't quit"
  for _ in $(seq 20); do sheet > /dev/null || break; sleep 0.25; done
  sheet > /dev/null && echo "(the unlock sheet outlived the app)"
  # bounded: an item the app made could, on some Macs, ask before another program deletes it
  perl -e 'alarm 20; exec @ARGV' security delete-generic-password -s computer.parachute.app -a nostr-key > /dev/null \
    || fail "the key couldn't be taken out of the Keychain"
  keychain && fail "the key is still in the Keychain"
  open "$app"
  ax wait "Applets" 40 || fail "the app didn't open again"
  to_you
  ax wait "Add your key" 10 || fail "Settings still shows a key after it left the Keychain"
  echo "removed: no longer in the Keychain; Settings offers Add your key"
}

say "build the accessibility driver"
axbin="${RUNNER_TEMP:-$(mktemp -d)}/mac-ax"
swiftc -O -o "$axbin" "$here/mac-ax.swift"

say "a throwaway hub on loopback"
hub=$(mktemp -d)
printf 'correct horse battery staple 1' > "$hub/pw"
export PARACHUTE_HOME="$hub/home"
"$PARACHUTE_CORE" bootstrap --embedded --home "$PARACHUTE_HOME" --username owner --password-file "$hub/pw" --vault recipes --json > /dev/null
# two free ports at once (both held until both are known, so they differ)
read -r port vport < <(node -e 'const n=require("net");const a=n.createServer().listen(0,"127.0.0.1",()=>{const b=n.createServer().listen(0,"127.0.0.1",()=>{console.log(a.address().port,b.address().port);a.close();b.close()})})')
PARACHUTE_HUB_ORIGIN="http://127.0.0.1:$port" "$PARACHUTE_CORE" serve --embedded --home "$PARACHUTE_HOME" \
  --listen "127.0.0.1:$port" --vault-listen "127.0.0.1:$vport" > "$hub/serve.log" 2>&1 &
hubpid=$!
trap 'kill $hubpid 2>/dev/null || true; rm -rf "$hub"' EXIT
for _ in $(seq 120); do grep -q "ready: hub" "$hub/serve.log" && break; sleep 0.25; done
grep -q "ready: hub" "$hub/serve.log" || { cat "$hub/serve.log"; fail "the hub didn't start"; }
# a second vault: one sign-in brings both
PORT=$port "$PARACHUTE_CORE" vault create work --json --no-mirror > /dev/null

say "a throwaway key, linked to the hub's owner"
# a Nostr key is a secp256k1 secret; its public key is the point's x coordinate (the secret never leaves this shell)
read -r sk pk < <(node -e 'const e=require("crypto").createECDH("secp256k1");e.generateKeys();console.log(e.getPrivateKey("hex").padStart(64,"0"),e.getPublicKey("hex","compressed").slice(2))')
PORT=$port "$PARACHUTE_CORE" auth link-pubkey --user owner "$pk" > /dev/null

say "the app, fresh"
pkill -x "$exe" 2>/dev/null || true
security delete-generic-password -s computer.parachute.app -a nostr-key >/dev/null 2>&1 || true
open "$app"
ax wait "Bring your key" 30 || fail "the first screen didn't show"
shot 10-key-start

say "paste a recovery key"
# the first screen offers no key (T-570): the quiet line at its foot, then Use an existing key
ax press "Bring your key" || fail "no Bring your key"
ax press "Use an existing key" || fail "no Use an existing key"
ax type "Your recovery key" "$sk" || fail "no recovery key field"
ax press "Use this key" || fail "no Use this key"
# a kept key goes straight on to signing in to a Parachute
ax wait "Sign in with your key" 20 || fail "the key wasn't kept"
keychain || fail "the key isn't in the login Keychain"
echo "the key is in the login Keychain (computer.parachute.app / nostr-key)"

say "sign in to the Parachute with the key: one Approve, to read the home"
ax type "Your Parachute's address" "http://127.0.0.1:$port" || fail "no Parachute address field"
# Add a Parachute asks whose it is, every time (docs/OTHER-PARACHUTES.md)
ax press "Mine" || fail "no Mine on Add a Parachute"
shot 12-add-parachute
ax press "Sign in with your key" || fail "no Sign in with your key"
# the key is the hub owner's: it reaches every vault, so the app asks which are theirs (all ticked) and which is home
# (the first by name) before the consent (docs/design/SCOPES.md)
ax wait "Which vaults on 127.0.0.1:$port are yours?" 30 || fail "no pick of the person's own vaults"
shot 12b-pick
ax press "Continue" || fail "no Continue on the pick"
ax wait "Approve Parachute?" 30 || fail "the hub's Approve page didn't open"
shot 13-hub-consent
ax press "Approve" || fail "no Approve on the hub's page"
# Vault first (the starting layout, T-476 11-30), and beside it on the bar Applets, the list of the app's applets
# (Parachute's own under From Parachute: docs/design/PARACHUTE-SOURCE.md); in Settings, the home (recipes, the first by
# name, chosen on the pick) to open, and the other vault counted on one line, to open (the sign-in read the home only)
# (Vault has an Applets of its own, first in the window: Applets on the bar is pressed from Settings, where Vault is
# hidden, as a link: Settings has a section called Applets too)
ax wait "Applets" 40 || fail "the bar didn't show"
sleep 2
shot 14a-vault
ax press "Settings" || fail "no Settings on the bar"
# (Settings is a list; the vaults are on its page Vaults: T-476 coherence)
ax press-row "Vaults" || fail "no Vaults in Settings"
ax wait "Open recipes" 20 || fail "the home isn't in Settings"
# the vaults it doesn't read are counted on one line; a tap shows them (src/views/Settings.tsx VaultsToAdd)
ax press "1 more vault there, not open here" || fail "no line counting the vault it doesn't read"
ax wait "Open work" 20 || fail "the other vault isn't offered to open"
shot 14b-settings-vaults
ax dump > "$out/14-settings-ui.txt" 2>&1 || true
ax press-link "Applets" || fail "no Applets on the bar"
ax wait "write it down, say it, or record as long as you like: into Inbox/, Journal or a mode of your own" 40 || fail "the list of applets didn't open"
sleep 2
shot 14-list
# the sidebar (docs/LOOK.md): a window as wide as the screen stands the bar down the left edge; light, then dark
sysev() { osascript -e "tell application \"System Events\" to $1" > /dev/null 2>&1; }
sysev 'tell process "'"$exe"'" to set position of window 1 to {0, 25}' && sysev 'tell process "'"$exe"'" to set size of window 1 to {1024, 743}' || echo "(the window couldn't be widened)"
sleep 2
shot 14c-sidebar
ax press "Settings" && shot 14d-sidebar-settings && ax press "Back" || true
if sysev 'tell appearance preferences to set dark mode to true'; then
  sleep 2; shot 14e-sidebar-dark; sysev 'tell appearance preferences to set dark mode to false' || true
else echo "(no dark mode on this runner)"; fi
sysev 'tell process "'"$exe"'" to set size of window 1 to {900, 760}' || true

say "remove the key, make a new one"
remove_key 15a
ax press "Add your key" || fail "no Add your key"
ax press "Make your key" || fail "no Make your key"
# its backup step (T-570): shown without the unlock right after it was made, then I saved it
ax press "Show my recovery key" || fail "no backup step"
ax wait "Hide" 10 || fail "the recovery key didn't show"
ax press "I saved it" || fail "no I saved it"
ax wait "Continue" 20 || fail "no new key"
keychain || fail "the new key isn't in the login Keychain"
echo "the new key is in the login Keychain"
shot 15-new-key
ax press "Continue" || fail "no Continue"

say "remove it, pair a key from another device by pasting its link"
remove_key 16a
"$PAIR_SEND" > "$hub/pair.log" 2>&1 &
sendpid=$!
trap 'kill $hubpid $sendpid 2>/dev/null || true; rm -rf "$hub"' EXIT
line() { awk -v k="$1" '$1 == k { sub(/^[^ ]+ /, ""); print; exit }' "$hub/pair.log"; }
for _ in $(seq 40); do [ -n "$(line link)" ] && break; sleep 0.25; done
link=$(line link)
[ -n "$link" ] || { cat "$hub/pair.log"; fail "the sender gave no link"; }
ax press "Add your key" || fail "no Add your key"
ax press "Pair from another device" || fail "no Pair from another device"
ax type "Pairing link" "$link" || fail "no Pairing link field"
ax press "Start" || fail "no Start"
for _ in $(seq 80); do [ -n "$(line sas)" ] && break; sleep 0.25; done
sas=$(line sas)
[ -n "$sas" ] || { cat "$hub/pair.log"; fail "the app never answered the sender"; }
# the code as the screen reads it out ("Code 1 2 3 4 5 6")
ax wait "Code $(echo "$sas" | sed 's/./& /g; s/ $//')" 20 || fail "the app doesn't show the sender's code $sas"
echo "both show $sas"
shot 16-pair-code
ax press "The codes match" || fail "no The codes match"
for _ in $(seq 120); do grep -qx done "$hub/pair.log" && break; sleep 0.25; done
grep -qx done "$hub/pair.log" || { cat "$hub/pair.log"; fail "the app didn't say it kept the key"; }
keychain || fail "the paired key isn't in the login Keychain"
ax press "Settings" || fail "no Settings"
ax press-row "You" || fail "no You in Settings"
ax wait "$(line npub)" 10 || fail "Settings doesn't show the paired key"
echo "paired: the sender's key is the app's key, in the Keychain"
shot 17-paired-key

pkill -x "$exe" || true
say "ok: pasted, new and paired keys each kept in the Keychain; Remove asks this Mac's unlock; signed in to a Parachute with a key; both vaults in Settings"
