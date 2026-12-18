# The setup record, signed approvals and saved state

Built from the design in draft PR #50, with Aaron's answers of 11-18, which change it in three places: **one personal
key** (no separate approval key), **a level per action** (nothing, the device unlock, or a typed Parachute PIN), and **an
org's setup is live** (its changes show; its code still waits for his approval). The root key is recovery only: written
down, it signs the key list and nothing else. Made-up names in examples.

```
 YOUR HOME VAULT                                         EACH DEVICE WITH YOUR KEY
 Parachute/Setups/<id>     what a setup offers ───────▶  shows it (listing never runs anything)
 Parachute/Approvals/…     this exact code,     ──────▶  checks the signature, hashes the code itself, runs it
                           signed by your key
 Parachute/Keys            which keys count,    ──────▶  only with a root key's public half on the device
                           signed by your root key
```

## Setups (docs/NAVIGATION.md "Setups")

On a schema-34 vault these records are typed (`parachute/setup`, `parachute/approval`, …) with their fields flat; the
app reads either shape, one per vault (docs/design/SHAPES.md).

A setup (called a bundle until T-734) is `Parachute/Setups/<id>` (typed `parachute/setup` with flat fields on schema 34; else tagged `parachute-setup`, under `fields.setup`). Still read until 2026-12-20: `Parachute/Bundles/<id>` (`parachute-bundle`, `fields.bundle`, or the type `parachute/bundle`) and the "app record" at
`Parachute/Apps/<id>` (`parachute-app`, `fields.app`); the newest name wins. A core that doesn't declare `parachute/setup` yet refuses it (422 `reserved_namespace`), and then the app writes `parachute/bundle` at `Parachute/Bundles/<id>`; a record already there is changed in place under its own names. `scripts/migrate-bundles.ts` still writes the older names. It holds: where applets come from (one applet, a vault, every vault on a hub), the bar, the
home, what opens which kind of note, how many applets stay running, how careful it is (`security`). The
starting layout (id `start`) is a record the app ships, read like any other, and so are `simple` and `everything`, read until 2027-01-31 for people already on them. Each device opens one (Settings → **Your setup**, a chooser only when there are two or more); a new device opens the one the settings
note names, else the starting layout: no setup is written at sign-in. An org's setup is followed live (`live`): read from their vault each time. A record made for a newer
Parachute says so with `needs`, and an older one then opens the next setup it can and says to update; a key it doesn't
know in a place is left out (docs/design/VERSIONS.md).

## Running needs a signed approval

On a device that holds the person's key, **Allow is an approval for every device**. The app asks the Parachute PIN (when
this device's level for approving code says so, "Security levels" below), then the device unlock (or, confirming with
the Parachute PIN, the PIN alone), then the native side (`src-tauri/src/approve.rs`) signs a kind 30479
event with the person's key and the app writes it to `Parachute/Approvals/<host>/<vault>/<record id>` (tagged
`parachute-approval`). The Allow holds on this device from the signature (Allow reads "Signing…" until then): the
write to the main vault goes on behind the applet opening, and when it fails a line over the applet says so
("Allowed on this device. Your other devices will ask for themselves…"). Its content:

```json
{ "v": 1, "subject": { "hub": "https://box.example", "vault": "home", "record": "01ROOMS", "applet": "rooms" },
  "n": 1794994200, "approved": true, "code": "tsx:<hash of the code and what it imports>", "scope": "<hash of its asks>",
  "at": "2026-11-18T09:30:00.000Z", "expires": "2027-11-18T09:30:00.000Z", "face": ["…what its card said…"], "device": "Android" }
```

**The rule** (`src/applet/approvals.ts` `decide`): code runs from an approval only when its signature holds, its signer
is a key that counts, it names this record and applet, its number is the highest this device has seen for it, it isn't
dated ahead of the clock or past its year, and its two hashes are the ones this device computes now. The asks' hash is
of the applet's fields as written, with the hub, vault name and record id, never a device's own name for the vault, so
every device gets the same one; and of what that device left out of its card (an applet in a vault that is someone else's
there gets no server; a server at one of its own hubs is refused), so a device that reads more into the note than the
one that approved asks for itself.

**Which keys count.** Without a root key (most people, and Aaron today): the person's key this device holds. With the
root key's public half already on the device (Settings → Approving code → Root key; since T-625 the form to add one is
hidden, and a device that keeps one can still remove it): the keys on the newest list in `Parachute/Keys` that the root
signed (kind 30480), never the root itself (it signs only the list), and none until a list is read and checks. Rotating
keys is #systems' (T-487); the app only reads and checks the list.

**On each device.** A device that finds an approval for the exact code it is about to run allows it there too (its own
grant, which ends when the approval does), when it already holds what the applet needs at the hub; otherwise its card
says "You approved this exact version on …", and **Continue** asks the hub, as on the first device. Changed code finds
no approval for its hash, so its card shows on every device until one approves the new version. **Revoke** on any
device (the applet's menu, or Settings → Applets) signs a taking back (`"approved": false`), and every device that reads
it stops the applet.

**What stays as it was.** A device without the person's key (a browser tab) has no approvals: its own Allow, for
itself, as before. The grants already on a device keep working; they are signed for every device the next time the
applet asks (changed code, its year, Revoke and Allow). Kinds 30479 and 30480 are on no applet's signing path: an
applet signs only the kinds its service declares, never one on the shell's deny list (SERVICES.md "Kinds the shell
never signs"), and a Rust test says the two are on it and refused even when declared.

### What it holds against

| Who | Tries | Result (test) |
|---|---|---|
| Someone who can write the vault (a token, an agent, the hub) | New code, approval left alone | Doesn't run: the hash differs (`signed.spec.ts`, `approvals.test.ts`) |
| | The hash in the approval edited to match | Doesn't run: the signature breaks (both) |
| | Approved with a key of their own | Doesn't run: not a key that counts (both) |
| | Same code, wider asks | Doesn't run: the asks' hash differs (`approvals.test.ts`) |
| | One applet's approval moved onto another | Refused: it names its record (`approvals.test.ts`) |
| | Last month's approval put back, or one taken back put back | Refused on a device that saw the newer one (`approvals.test.ts`) |
| | A key list naming their key | Refused: not signed by the root (`approvals.test.ts`) |
| A device's clock, or a thief | An approval dated far ahead, to block later ones | Refused (`approvals.test.ts`) |
| An applet | Asks the shell to sign kind 30479 or 30480 | Refused (`services.rs` test) |

**Gaps, said plainly.** A device can't know of a taking back the vault hides from it (it keeps running what was
approved until its year ends). A device that already allowed an applet checks it against the signed approvals as this
device last read them (the copy kept of that read, `src/vault/readCache.ts`), at once, and asks the home vault behind
it: a taking back made on another device stops it as soon as that read answers (and on the next open, or when a kept
screen is shown again). With no copy yet (the first open on a device) it waits up to 1.5 s for the read
(`APPROVALS_WAIT_MS`, `src/views/AppletScreen.tsx`), and past that starts on what this device allowed. So a taking back
lets the applet run for about one read of the home vault on a device that already ran it (review finding 16; T-476
"Parachute feels slow" chose this over a vault read before every open).
A brand-new device served last month's code with last month's approval runs it: code
the person approved, never new code. And the person's key has copies in other software (Uni's tools): anything that
holds it can sign an approval. Making the key on the phone with no export, and other devices signing through it, is
the rotation step (#systems, T-487).

## What an unsigned record can change

Anyone who can write the home vault (the person's agent, a token, the hub) can change a setup record without a
signature. So the app reads it for three things only: **the home** (`start`), **the pins** (`bar`, and `groups`, which
only says how they are drawn together) and **the list**
(`sources`, `hide`, `opens`, `keep`, `look`). Everything else in it is read as nothing (`src/shell/bundles.ts` `bundleOf`
keeps only those fields), and none of the three runs code:

- the home opens on its card, or waits for Open, until the person allowed that exact code and chose it as home on this
  device (`start.ts`); a pin or an applet in the list asks on its card the first time, and again when its code changes;
- a record can't grant: a word like `grants`, `approved` or `code` in it is not read;
- a record can raise the security levels, never lower them ("Security levels" below): each device keeps its own
  natively and takes from the open setup's record only what is stricter, so a record that later says less, breaks, goes,
  or is replaced by another setup that says less (named in the settings note) leaves them as they are; a setup someone
  else offers, followed live, asks each level as the stricter of theirs and the person's own record for it. Lowering is
  the person's signed approval from an unlocked device.

Tests: `src/shell/bundleTrust.test.ts` (each field, raised never lowered, the live merge) and `e2e/thinshell.spec.ts` (a hostile
record opens the home on its card, its pin asks, nothing is granted). A record that doesn't load leaves the plain list
with *Your setup didn't load* and Settings ([NAVIGATION.md](../NAVIGATION.md#a-way-back)).

## Security levels

Aaron (11-18): "the app itself should be able to have specified levels of security… require a password to do anything
if I haven't touched it for X many minutes", and "for some things the key + a passcode would be nice… to get onto my
personal wireguard". One small gate the shell keeps natively (`src-tauri/src/levels.rs`), not a policy engine: a level
per action, the idle lock, and the grace. The web side never says which level holds or that the person unlocked.

| Action | Choices | Default | What it covers |
|---|---|---|---|
| `approvals` | none, unlock | unlock | Uni's routine approval cards and held sends (KEYRING.md). A powerful card always asks at least the unlock, fresh |
| `code` | unlock | unlock | approving an applet's code (above). Never below the unlock; taking an approval back asks only the unlock |
| `join` | none, unlock | unlock | asking to join a private network: an http service's `join` op (KEYRING.md "Joining a network") |
| `idle` | minutes, 0 = off | off | untouched this long, Parachute is covered until the device unlock |

Two levels (T-765): **none** is the tap and a press on the shell's approval sheet (Rust refuses the approval until that
press: KEYRING.md "Approving inside an applet"); **unlock** is *confirm*: what this device's **Confirm with** says (below),
its own unlock (KEYRING.md "Unlock") or the Parachute PIN alone. The levels sync; how a device confirms never does.
The Parachute PIN is a secret of the person's own, 6 digits or more (or, chosen so, 6 or more letters and numbers), not
the phone's screen lock, set in Settings → This device → Security, kept only as a slow hash tied to this device and
checked natively (KEYRING.md "The Parachute PIN").

**The third level is gone.** An earlier build had `passcode` ("PIN + unlock": the PIN, then the device unlock). It
synced like the others, so a PIN chosen for the Daylight put the PIN in front of the fingerprint on the phone and the
laptop too, then asked the unlock after it (Aaron, 12-18). Wherever `passcode` still stands (`levels.json`, a setup
record's `security`, a signed lowering's `levels:v1:` text) it reads as `unlock`: confirm, the way this device confirms.
Never a tap, never an error, never the PIN and the unlock both, and no signed lowering is needed for it (`levels.rs`
`a_legacy_pin_plus_unlock_level_confirms_once_the_way_this_device_does`, `levels.test.ts`). A device writes `unlock` the
next time it keeps its levels.

**Confirm with** (T-765 Phase 2, per device, Settings → This device → Security): **This device's unlock** (the
default) or **Parachute PIN**. With the unlock, every gate asks the device unlock alone; a PIN kept here is not asked
for anything but changing it, removing it, or choosing it here. With the PIN, every gate that would ask the device
unlock asks the PIN instead, typed on Parachute's own sheet every time; the device's screen lock is never asked and no
grace is given. `none` stays the tap and the press. Switching to the PIN needs a PIN of 6 characters or more kept here,
and asks it (then, from the unlock, the unlock too, once); switching back asks the PIN. It is kept in `confirm.json`
beside `levels.json`, never in the record: the record says how careful, each device says with what. On screen the
levels read "Tap only / Unlock" or "Tap only / Parachute PIN"; approving code, which always confirms, is a plain line
("Always unlock", "Always Parachute PIN").

**The grace**: 5 minutes after an unlock, routine approvals in the applet that earned it go through without another
(each one says so over the applet). It ends when the screen goes off (Android), when the idle lock engages, and when
the app is swiped away. Desktop gives none yet (PARITY.md).

**The idle lock**: the native side keeps the last touch: the shell's own input, an applet's call while the browser
says the person is acting (that activation reaches the shell's window from any frame, and a page can't make it up),
and on Android every touch the activity gets, scrolling inside an applet included, with the longest quiet gap between
two. Past the minutes, a cover goes over everything (applets kept below, untouchable) and the device unlock opens it;
a touch never does, every unlock-gated call refuses meanwhile, and any grace ends. The last touch is kept on disk, so
a restart past the minutes starts locked. **Lock now** (Settings → Security, `levels.rs` `idle_lock_now`) puts the same
cover on at once, with the idle lock off too; with Confirm with the PIN and none kept here it refuses (nothing but the
recovery key could open it). Locked is kept on disk with the last touch, so a restart doesn't open it. No polling: one
timer to the moment it would lock, and a check when the app comes back to the front. A browser tab has no idle lock (it
has no key and no unlock to ask).

**In the setup record**, `security` names any of them:

```json
"security": { "approvals": "unlock", "code": "unlock", "join": "none", "idle": 10 }
```

**A record only raises.** Each device keeps its own levels (`levels.json` in the app's data folder). Reading the open
setup's record, it takes what is stricter (a shorter idle lock is stricter; off is the loosest) and nothing else. An
unknown word is left out, never read as "none"; the record's older `approve` means `code`, and its older `passcode`
means `unlock`.

**Lowering takes the person's signed approval from an unlocked device**, the same as approving code. Settings →
Security: a stricter choice is a tap (kept on the device at once and written to the record, so the person's other
devices follow). A looser one (`unlock` to `none`), or the idle lock turned off, asks what confirms here (the device
unlock; confirming with the PIN, the PIN alone), never a tap; then the key signs a kind 30479 approval of exactly the new levels (subject `security-<app id>`, applet
`security`, `code` = `levels:v1:approvals=…,code=…,join=…,idle=…`), kept at `Parachute/Approvals/<host>/<vault>/security-<app id>`,
and the record's `security` is written. Another device whose levels are stricter than its record takes the record's
only when that approval checks (`decide`, then Rust again: signed with the key this device holds, newer than its own
last change, levels exactly the record's). So someone who can write the vault can raise a device, never lower it
(`levels.rs` and `levels.test.ts`: an unsigned edit, an edited or foreign signature, an older approval put back,
another setup's moved over).

| Who | Tries | Result (test) |
|---|---|---|
| A vault writer (a token, an agent, the hub) | `security` edited looser | Nothing changes (`levels.test.ts`, `levels.spec.ts`) |
| | With an approval of their own key, or an edited one | Refused (`levels.rs`, `levels.test.ts`) |
| | With the person's approval for another app | Not taken: the web side's `decide` checks the record names this app (`levels.test.ts`); Rust checks it is a lowering's record signed by the person |
| | An old lowering put back after a raise | Refused on a device that applied the raise: dated before its last change (`levels.rs`). A device that never saw the raise (offline, or new) takes it: the person's older choice, said below |
| | `approval_sign` (code's gate) used to sign a lowering | Refused: an applet's approval never names a `security-` record or levels (`approve.rs`); a lowering counts only with that record (`levels.rs`) |
| Someone holding the unlocked phone | Turns the idle lock off, or a level down | Needs what confirms here (`levels.rs` `lowering_still_confirms_and_still_takes_a_signed_approval`, `pin.rs`) |
| | On a device confirming with its unlock, approves with the unlock | Passes: the unlock is what this device confirms with; for more, choose Confirm with the PIN there (T-765 dropped the synced "PIN + unlock") |
| | With Confirm with set to the PIN, uses the phone's own screen lock anywhere | Never asked: every gate wants the PIN (`levels.rs` `confirm_with_the_pin_never_asks_the_device_unlock_at_any_level`, `every_device_unlock_is_behind_a_gate_that_knows_confirm_with`, `pin.rs`, `levels.spec.ts`) |
| | Resets a forgotten PIN with the phone's screen lock | Refused: only the recovery key sets a new one (`pin.rs` `a_forgotten_pin_is_set_again_with_the_recovery_key_and_nothing_else`) |
| Someone picking up the phone later | Uses the app past the idle lock | Covered; a touch doesn't open it (`levels.rs`, `levels.spec.ts`) |

**Gaps, said plainly.** A device that never read a raise (offline, or installed since) can take an older lowering of
the person's that the vault serves it: a vault writer can put back an older signed choice, never make one. Signing
raises too would not close it (the vault can hold back the newer signature as well) and would make every stricter tap
ask the unlock. A device with a root key and a key list takes only lowerings signed with its own key (lower there
too). Desktop and the web side see touches the shell's window sees: reading in an applet for longer than the idle
lock without a tap or a key can lock it on a computer (Android counts scrolling).

## Saved state (docs/WRITE-AN-APPLET.md "Saved state")

What an applet gives the kit (`useSaved`, `parachute.saved`) reaches the shell 250 ms after the last change and is
written to a file of its own on the device (synced, then renamed); it comes back in `ready` before the first paint,
after a hide, an unload, the app closing or a reboot. Revoke, and signing out of its vault, remove it. Keep-alive is then speed only: 6 on a phone, 12 on a computer, or
the app's `keep`.

## Signals: badges and notifications (docs/WRITE-AN-APPLET.md "Something for the person")

Aaron, 11-18: "are there ways that things can change on the backend and it leads to little badges in the app to show
there's something from that applet?" An applet declares in `fields.signals` what counts as something for the person
(on its card, and in its key and the asks' hash only when declared). The count is the badge on the bar; on a phone the
same count is the notification while Parachute is closed. Nothing of the applet runs to count it.

| Signal | Example | Who counts it | When |
|---|---|---|---|
| a relay service's `notify` | Rooms: mentions and Uni's messages | its push gateway (services/push-gateway): each message it would push adds one | always, the app closed or not |
| notes in its own vault | Ideas: notes someone else adds to `Ideas/` | the app, from the vault's own live subscription (`others`: a note whose `createdBy` isn't this sign-in's) | while the app is open on some device |
| an http service's feed | Mail: unread mail | the applet itself, `signal("unread", n)` while it runs and is allowed (a number said in the moment before its signal is listed here, right after Allow, is kept 10 s for it) | while Mail runs |
| none | Journal | nobody | never |

**The count lives in the push gateway** when the signal names one (`via`; a relay's goes through its `notify.gateway`):
one number per person, applet and signal. Devices tell it the counts they move (`POST <gateway>signals`, signed NIP-98
by the shell: the applet as an opaque id, a hash of its hub, vault and record; the signal's id; the number) and read
back what it holds, at start, on every change and when the app comes to the front. A change is pushed to the person's
phones, sealed: `{v, kind: "signal", subject, signal, count, to}`. The phone shows "Ideas · 2 new" over the signal's
name; a 0 (opened on another device) takes it away. Opening the applet makes its counts 0 everywhere.

Why the gateway and not somewhere simpler: it already holds the person's push endpoints and watches the relay, so the
relay signal is counted where the messages are already matched, and one place holds the number every device and the
closed phone read. The hub would be the simpler home for a vault signal (it has the notes and the matcher), but today
it can only tell another server about a note by sending the note itself (core's webhook triggers, admin only) or its
preview (the live subscription): either would put words in the gateway. So a vault signal is counted by the open
app and only the number reaches the gateway. **Gap, said plainly:** while every device is closed, a new idea is
counted when one opens, not before; Rooms is counted all the time. The fix is a count-only hub hook (core: a trigger
that sends `{trigger, event}` and nothing of the note, registrable with read scope to a gateway the hub's operator
lists); the gateway then adds one per event. A mail server reporting its own count would close the same gap for Mail.

| Who | Learns | Never |
|---|---|---|
| The gateway | Which of its registered keys have signals, an opaque id per applet, the signal ids, the counts and when they move | Any note, message or mail. Which applet, vault or hub, unless the gateway's operator also reads the hub (the id is an unsalted hash of hub, vault and record, so known records match it; T-476) |
| The push server | That ~200 sealed bytes arrived | Anything in them |
| The hub | Nothing new: the app's subscription is the person's own sign-in reading a folder it may read | |

## Subtract

| Old | Replaced by | Goes |
|---|---|---|
| A device-only Allow on a device with the key | the signed approval (the grant stays as each device's copy) | now |
| "Make a separate approval key" (KEYRING.md) | one personal key (Aaron, 11-18) | now: not offered; one made before can still be removed |
| `KEEP = 3`, `parachute.applet-storage.v1:*` | `keep`, the saved store | now (copied once) |
| "The launcher is for everything" | the open app | now |
| The launcher's vault chapters, masthead (the week's line, its tally, the hills) and "Lately in" | the list of the app's applets; the home applet for the first page; Settings for vaults | now (11-19, T-476 thin shell) |
| The launcher and the home placed on the bar by the app | the record's pins, then Applets and Settings | now (11-19; Settings on every screen 11-22) |
| `bar` and `start` in `Parachute/Settings` | the setup record only: never written to the note (11-20); the note's are read while the open setup has no record | read until 2026-12-20; `scripts/migrate-bundles.ts` copies them into the chosen setup (the note keeps them for a device on another bundle) |
| Simple and Everything as shell code (`BUILT_IN_APPS`, `builtInApp`, the bar's `SimplePlaces`, the `everything`-only `everywhere`, `look: notes` offering every applet) | two records the app ships (`src/shell/default-bundles.json`), read like any other | now (11-20) |
| `simple` set at a new Cloud person's sign-in, `simple-here`, `more=1`; Simplified and Everything offered to everyone | one starting layout (`start`), nothing written at sign-in; the old ids read, offered to nobody new | now (11-30); the old ids are read until 2027-01-31 |
| Draft PR #50 | this note | closed 11-19, when #66 merged |
| `security.approve` in a record, and "a passcode set here means approving code asks it" | `security.code` and the levels | now: `approve` is still read as `code` until no record says it (Uni to check Aaron's, then drop the alias) |
| The passcode under Settings → Approving code | Settings → Security | now |
| "Passcode" on screen, 4 digits, a plain salted hash, a minute's wait after five wrong | the Parachute PIN: 6 to 32 digits, or 6 to 64 letters and numbers, for a new or changed one, a hash keyed by a secret in the OS store, a wait that doubles (T-765 Phase 2) | now; a 4-digit passcode kept before still opens and is rehashed on its first right try, and Settings asks for one of 6 or more before the PIN can confirm alone; the wire names (`passcode`, `passcode.json`, `passcode_set`) stay |
| The grace ending when the app leaves the screen | ending when the screen goes off (Aaron, 11-18) | now |
| The level `passcode` ("PIN + unlock"), synced across devices | two levels, `none` and `unlock`; the PIN only where a device's own Confirm with says so (T-765, Aaron 12-18) | now; `passcode` in `levels.json`, a record or a signed lowering reads as `unlock` (the wire word stays readable, never written) |
| `src/shell/appFloor.ts` (#73: a web-side, per-home floor for `security.approve`, raised by every setup record in the home) | the native levels (device-wide, raise-only, lowered only by a signed approval), raised by the app a device opens: a record of an app this device doesn't open raises nothing here | now (its `parachute.app.floor.v2` key is no longer read; #73 was in no release) |
| The app record (`Parachute/Apps/<id>`, `parachute-app`, `fields.app`) and the settings note's `app` | the bundle record (`Parachute/Bundles/<id>`, `parachute-bundle`, `fields.bundle`) and `bundle` (Aaron, 11-20: the Parachute app is the app) | read until 2026-12-20; the app writes the names the vault already uses (an older record stays older; a new one is older until a record is under the newer), and the settings note says both `bundle` and `app` (`app` read first), so builds from before 11-20 keep working; `scripts/migrate-bundles.ts` moves them all once none runs |
| The bundle record (`Parachute/Bundles/<id>`, `Parachute/Apps/<id>`, `fields.bundle` / `fields.app`, and the settings note's `bundle` / `app`) | the setup record (`Parachute/Setups/<id>`, `parachute/setup` or `parachute-setup`, `fields.setup`) and `setup` (T-734: on screen the word is setup) | read until 2026-12-20; the app writes `parachute/setup`, and where the core refuses it (422 `reserved_namespace`) the older `parachute/bundle`, changing an existing record under its own names; the settings note says `setup`, `app` and `bundle`, read in that order; `scripts/migrate-bundles.ts` and `scripts/install-applets.ts` still write the older names |
| Rooms' message notifications as the only thing heard while closed | signals (the message push stays: it opens the room) | nothing removed; `notify` stays the relay's declaration a signal points at |
