# The keyring, approvals in applets, and what else an applet may ask of the shell

SERVICES.md let an applet reach servers with the shell signing for it, and kept one thing out: "an applet never
approves". Aaron's steer (11-17) turns that over: the only way to talk with Buzz will be inside applets, so approving
must happen there too, as a separate permission the person grants knowingly, with the device unlock in front of the
powerful ones. This note says how, and adds the shell capabilities the Uni app's rooms need (voice, notifications while
closed, links, files, a little storage). It extends SERVICES.md; everything there still holds unless said here.

## Three keys

**Decided 11-18 (Aaron): one personal key.** No separate approval key is made any more (Settings no longer offers
it); a device that made one before can still remove it. Risky actions take a level instead: nothing, or confirm (the
device unlock, or a typed Parachute PIN on a device that confirms with it: [APP-RECORD.md](APP-RECORD.md) "Security levels"); approving code always takes the
unlock, or the PIN on a device that confirms with it ("The Parachute PIN" below). The root key is recovery only. The table below is how the roles are kept apart in Rust, which still holds.

| Key | Where | Signs |
|---|---|---|
| **everyday key** | this device (the key Parachute has today: Keystore / OS keyring) | sign-ins, chat, reactions, edits, NIP-98, media, private notes: everything SERVICES.md lists |
| **approval key** | this device, its own secure-storage slot; every use is behind the grant and, for powerful answers, the device unlock | answers to Uni's sealed cards (seal of rumor 46042), secret deliveries and forgets (seals of 46040/46041), NIP-98 for the approval ops an http service names; later the second signature #systems uses for root actions and mesh device-adds |
| **root key** | offline. Never in the app | nothing here |

**Without a separate approval key, the approval key is the everyday key**, and cards say "with your key". The roles stay
separate in Rust even then:
`Role::Everyday` signs only what SERVICES.md lists (never a kind 13 seal); `Role::Approval` signs only the seals and
approval requests below. So a missing approval grant means no approval signature, whatever the bytes of the key.

**Making a separate approval key** (Settings → Keys → "Make a separate approval key"): Rust makes it and keeps it in its
own slot (Android: the same Keystore-wrapped store as the everyday key, entry `approval`; desktop keyring entry
`approval`). Settings shows its npub and offers **"Copy the enrollment for Uni"**: the Uni app's own enrollment event
(kind 9, `["t","uni-sealed-enroll"]`, `{"v":1,"seal_pub","for"}`, `h` = the room the person names, `for` = the trusted
key named "Uni" below), **signed by the approval key**, for `sealed enroll` on the box Uni runs on. It goes there
outside the rooms, never as a message here: anything allowed to post as you could post a fake one, which is the gap a
separate key closes (and the approval key need not be a member of the relay). Settings says plainly what switching
costs: every credential Uni holds is sealed to the old sealing key, so each must be sealed again to the new one (Uni's
side, uni-ops owns that migration); until then Uni's cards can't be opened here; and answers signed by the new key are
accepted only once Uni and Hermes check for it (changed separately; nothing here changes them).

**Losing it.** The approval key has no backup and no pairing in this step: a lost phone or a removed key means
re-sealing every credential from source. "Use the everyday key again" removes the separate key only after the device
unlock and a warning that says exactly that.

**The precondition for "no change on Uni's side"**: Parachute's everyday key is the same key as the Uni app's identity
key (paired or pasted from it). Settings shows the sealing public key, so the person can compare it with the Uni
app's.

**The sealing key** is derived from the approval key exactly as the Uni app derives it from its identity key (Uni
app `crates/uni-core/src/sealed.rs`: HMAC-SHA256 "uni-sealed/v1" over the secret, then "uni-sealed-credentials/v1 seal
key" with a counter until a valid scalar). With the default (same key) it is the same sealing key the Uni app already
enrolled, so Uni's cards open here with no change on Uni's side.

## What a grant may say (additions to `fields.services`)

```yaml
services:
  - id: rooms
    kind: nostr-relay
    url: wss://relay.example
    publish: [9, 7, 40003, 5, 20002]
    media: true
    rooms:                          # optional: only these rooms (NIP-29 h), at most 12
      - { id: 3f2a…, name: Garden } # name: the applet's word for it, shown quoted and marked as its own
    approvals:                      # optional, high risk: answer cards and secret requests from these keys
      from: [<Uni's pubkey hex>]    # at most 4; each must be one the person trusts on this device (below)
    notify:                         # optional: notifications while Parachute is closed
      mentions: true                # a message there that names you
      from: [<Uni's pubkey hex>]    # and every message from these keys (at most 4)
  - id: mail
    kind: http
    url: https://mail.example/mail/
    auth: nip98
    approve: { field: op, ops: [send.approve] }  # a JSON body whose "op" is one of these is signed with the approval key
```

And beside the manifest:

- `reach: [voice]` in the manifest (the Uni app's own word, contract 2) now means the microphone: the shell records on
  its own sheet and hands the applet the recording. `reach: [{room, …}]` stays refused: rooms are named on the relay
  service (above), where the posting rights are; one place says "this room".
- `app` gains `links`, `save`, `attach`, `storage` (with `recent`, `pins`, `open`).

Every addition is in the grant's key (only when present, so older grants hold) and on the card.

## Trusted for approvals: a list on this device

Who may ask for an approval or a secret is not the applet's to say. The shell keeps one list on this device, **Settings
→ Keys → Trusted for approvals**: a name and a key each ("Uni"), added by the person (pasting the npub, behind the
device unlock) and removed the same way; Aaron's README says which key is Uni's. Rust keeps it (app data,
`approvers.json`) and the web side only reads it. An applet's `approvals.from` and `notify.from` name keys; the card
shows each by the list's name ("Uni"), and a key not on the list as "a key you haven't trusted on this device
(npub1…): nothing from it is answered until you add it in Settings". Rust answers a card or a secret request only
when its author is in `from` **and** on the list, so a hostile applet that declares its own key gets nothing: no card
of its making shows buttons, and the shell's secret sheet never opens for it.

A fresh install's list is empty. A card from a key the grant names in `approvals.from` but the list doesn't have yet
says so ("This device doesn't trust the key that signed this card yet.", not "Not signed by Uni.") and the Rooms
applet offers **Trust Uni's key…** (`services.trust`): the person's tap, then the shell's own sheet over the applet
(which applet asks, the whole npub, and a name the person types: never the applet's word), then the device unlock
("Let Uni (npub1…) ask this device for approvals and secrets"), adds it to the list (Rust's `svc_card_trust`). It is
offered only for a key the grant names, which the person saw on the grant's card; a card from any other key still
reads "Not signed by Uni." with nothing to tap. A name another key already has is refused (no second "Uni"), here and
in Settings. Which keys sign Uni's cards: Uni's own Buzz key alone (DAY1 notes, 11-18).

## The card

On the card's face ([PERMISSIONS.md](PERMISSIONS.md)) the server's line names the everyday key, and `approvals` is its
own line: "**High risk, with your approval key:** answers approval cards and secret requests from Uni there…". The
lines below are the details. Each relay line now names the key: "**With your everyday key:** sign in to relay.example as you; post as you there:
messages, reactions…". With `rooms`: "…only in «Garden» (3f2a1b…), named by the applet". The id is what is
enforced; the name is the applet's word and marked so, because before Allow the shell has no connection to the relay
to read the room's own name (signing in there is part of what the card asks).
`approvals` is its own line, in bold words, not colour alone:

> **High risk. With your key:** answer approval cards and secret requests there from Uni. Powerful ones ask for your
> device unlock.

("Uni" is the trusted list's name for the key; a key not on the list reads "a key you haven't trusted on this device
(npub1…)".)

`notify`: "Tell you about messages there that name you (and every message from Uni), even when Parachute is closed".
http `approve`: "**High risk. With your key:** sign its send.approve requests to mail.example with your approval key";
each one's unlock prompt says "Approve this request to mail.example (send.approve), signed with your approval key." With `approvals`,
a note under it: "It sees what each card asks (the job, never a key), and that could reach the servers it uses".
`reach: voice`: "Record from your microphone when you press record, until you stop it (the app shows that it is recording)". `links`: "Open
web addresses in your browser: what it reads could leave in an address it opens" (stressed). `save`: "Save files to
your device's Downloads". `attach`: "Ask you to take or pick a photo or a file to give it (a photo goes without where and when it was taken, unless you keep them)". `storage`: "Keep up to 256 KB on
this device for itself (drafts, what it last showed), and files it holds until they are sent (up to 100 MB)".

## Approving inside an applet

Every approve, and every secret sheet, needs **a tap in that applet** (the shell's `useTaps` check, as `app.open`:
live user activation with the focus in its own frame, while its screen is in front). This check is the web side's, as
SERVICES.md accepts. So an applet can't approve on its own, and can't raise unlock prompts out of nowhere. No tap at
all is refused at once ("needs your tap").

**One tap pays for one approval, and the next one is one more press, not a wait** (T-765). A browser's activation lasts
about 5 seconds, so within them a second call can't be told from the first tap. It is not refused: the shell asks on
its own sheet, over the applet, and the person's press there pays for it.

- **Parachute's approval sheet** (T-765 Phase 1, `views/ShellSheets.tsx` `ApprovalSheet`): one sheet for every
  per-action approval (a sealed card, a held send, a join, a bot's `/approve` or `/deny`) and for the Vault applet's own
  asks (publish, revoke, read only). It says "«Applet» asks" with the applet's glyph, as the shell's record names it.
  What it is never comes from the applet: for a sealed card, Rust's summary of the checked card and exactly the rows
  named (`svc_card_summary`, the same words as the device unlock's prompt, read before `answer` runs and changing
  nothing); for a held send or a join, the op as the applet named it and the host; for a Vault ask, the shell's own
  words with the names cleaned (`sheetText`). The applet's own words (a bot's message) are quoted and labelled
  "«Applet» says:", and only a message the sheet can show whole: up to 280 characters with nothing unseen in it;
  another is refused until a tap of its own. The scrim covers the whole app, its bars too, so neither the frame nor the
  app's own chrome reads as part of the sheet. The focus starts on Cancel; Approve (and Approve all) count only for a
  press begun 0.7 s after the sheet showed, and look held until then (a line fills under them). Its buttons are one
  height. The normal gate follows: the device unlock or the Parachute PIN, as this device's level and Confirm with say.
- **When it shows**: on a spent tap (above); when Rust refuses a silent pass (below); when other cards from the same
  applet wait (the queue, below). A single approval on a fresh tap at the unlock level stays "tap in the applet, then
  the device unlock": no sheet in between.
- **No silent pass without a press** (T-765 Phase 1, closes T3): where an approval would go through with nothing on
  screen (this device's level `none`, or inside a grace), Rust refuses it with the code `needs_press` unless the call
  says the sheet's Approve was pressed (`pressed`, `levels.rs` `gate`). The shell then opens the sheet and asks again
  once with the press. Rust decides at the two silent points themselves (`levels.rs` `pass` at `none`, `keyring.rs`
  `ask` in a grace), so a grace can't start or end between a web-side check and the gate. A Parachute PIN typed on
  the shell's sheet counts as the press. A sheet already pressed (a spent tap, the queue) is told to Rust at once: never
  two sheets.
- **The card queue and Approve all** (T-765 Phase 1): the shell keeps the cards an applet hands it this session
  (`services.card`, the newest 50 with rows still open; one answered or refused is let go). On an approve while others
  are open, Rust says which still are, with their words and whether each is routine (`svc_card_queue`, read only), and
  the sheet shows "1 of N". When this card and at least one other are routine, it offers **Approve all M**, listing
  each other card in Rust's words; it answers them under one gate (`svc_card_answer_all`: every card checked again, the
  whole batch refused before anything is asked if one is refused, not open, named twice, or **powerful**; then this
  device's level once, then each card's answer). A powerful card is never in it: it goes by itself, with its own fresh
  unlock, and on a spent tap one more press, never a wait. The other cards answered come back to the applet in
  `answer`'s `also` (`applets/parachute.d.ts`), so it can draw them answered.
- **Trusting a key and giving a secret** open a shell sheet of their own already, so a spent tap goes straight to it.
- **A card's deny has its own allowance.** One tap pays for one approve and one deny: a deny neither uses up the
  tap's approve nor waits behind one. A second deny inside the 5 seconds asks on the sheet, as a second approve does.
  A deny asks no unlock. A bot's `/deny` message and a held send's ops use the approve allowance (the shell can't tell
  what an op means).
- **Every press on a shell sheet starts the 5 seconds again** (the approval, trust, secret and PIN sheets,
  Approve and Cancel alike), and so does a cancelled unlock: the press is a new activation of the page, which must
  not pass as a fresh tap in the applet.
- **After a no, nothing asks again for 5 seconds.** A Cancel on a shell sheet, or a cancelled unlock, shuts the sheet
  for that window: a call inside it reads "Tap again in a moment: one tap pays for one approval." (not "needs your
  tap"), and asks nothing. So an applet can't nag right after a no. Rust keeps its own cooldown beside it: after a
  cancelled unlock the same card can't ask again for 5 seconds ("That was just cancelled. Try again in a moment.").
  (A Vault ask keeps its rule: any live tap opens it.)
- **One sheet at a time**: a call that arrives while a sheet is open is refused ("Answer the question on screen
  first: one approval at a time."), and no sheet shows for an applet whose screen is hidden.

One call may still answer several rows of one morning card.

1. The applet finds a card in a room (a kind 9 with a `uni-sealed-approval`, `uni-sealed-morning` or
   `uni-secret-request` block) and hands the **signed event** to the shell: `services.card(id, event)`.
2. Rust checks it as the Uni app does (ported `sealed_card.rs`, `secret.rs`, `sealed.rs`, with their tests): signed,
   kind 9, **author in the grant's `approvals.from` and on the device's trusted list**, the card's `h` in the
   service's `rooms` when it has them, every field, expiry, digests, the box opens with this device's sealing key, the
   class and caps, replay against the answers ledger. It answers with a view: rows (action, credential, class, scope,
   window, uses, payload, request digest, expires, `always_unlock`), or the one-line refusal. Never the data key.
3. The applet draws it and its buttons: Approve is a plain tap on every row (no hold since 12-01, PERMISSIONS.md "Allow
   is a tap"); a powerful row (`always_unlock`) is confirmed by the device unlock that follows, outside the frame.
4. `services.answer(id, event, decision, rids)`: Rust checks the card again; for an approve, **the device unlock**
   unless a grace covers it (routine only, and only after a press on the shell's sheet: above); records each answer in the ledger (on disk before anything goes out), builds
   the gift wrap (rumor 46042 `[["e", card]]` `{dek?, v, rid, request_digest, decision}`, seal signed by the approval
   key, both layers NIP-44 v2 to the request's `rpk`, wrap `p` = the card's author, `expiration` = the card's), and
   hands back only the wrap. The wrap never enters the frame: the shell's web side publishes it on the applet's relay
   connection (Buzz takes a 1059 whose signer isn't the signed-in key; the wrap carries no `h` and is not an applet
   event) and tells Rust it was taken on the relay's OK. A retry sends the same wrap while it is under 10 minutes old.
   One answers ledger per approval key, shared by every applet on this device.
5. Secret requests: `services.secret(id, event)` opens a **shell sheet** (outside the frame) showing who asks, the
   label, purpose, where it is kept and for how long, with a masked field. The value is typed there and sealed by Rust
   (rumor 46040 `{value, v, rid, name}`, tags `e`, `p`); the applet learns only "sent" or "cancelled". "Ask Uni to
   forget it" is 46041 to the requester's own key. The requester must be in `approvals.from` and on the trusted list
   (the Uni app's pin, made explicit).

**Unlock**, decided natively and never from a flag the web side sends: Android BiometricPrompt with
`BIOMETRIC_STRONG | DEVICE_CREDENTIAL` (a PIN, pattern or password counts; a phone with no screen lock can't approve a
card that needs the unlock, and the card says to set one); macOS LocalAuthentication `DeviceOwnerAuthentication`;
Linux and Windows a native OK/Cancel dialog (as the Uni app: a click, not a biometric). **What an approval asks** is
this device's level for approvals ([APP-RECORD.md](APP-RECORD.md) "Security levels", `src-tauri/src/levels.rs`): the
tap and a press on the shell's approval sheet, or the unlock (the default); the PIN, where a device confirms with it, is typed on the shell's
own sheet over the applet, never in its frame. A device set to confirm with the Parachute PIN asks the PIN alone
wherever this paragraph says unlock (below). A powerful row asks at least the unlock, fresh. **Grace**: 300 seconds
after a passing unlock, for routine approvals only, **for the applet that earned it** (its grant), ended when the
screen goes off (Android's screen-off broadcast; Aaron, 11-18: "ends on screen lock"), by the idle lock, and when the
app is swiped away; it never stands in for a PIN, and a device confirming with the PIN gets none. (Android 14 may hold the screen-off broadcast back from an app
frozen in the background; the app also counts a stop with the screen off, and getting back into a locked phone takes
its unlock anyway.) A grace covers an approval only once the person pressed Approve on the shell's sheet (Rust refuses
`needs_press` until then, above). Never granted on desktop (the Uni app watches the screen lock
there; this step asks every time instead, said in PARITY.md). Each approval that a grace let through shows the shell's
own line over the applet ("Approved: cloudflare-dns · 1 h") and is written to the signing log. `always_unlock` (the Uni
app's rule: a powerful key unless a small one; any `mint.` or long-lived child) always asks. Deny never asks. While the
idle lock covers the app, every unlock-gated call is refused.

**Held sends** (mail): `approve: {field, ops}` on an http service. A request whose body is a JSON object with `field`
one of `ops` is signed with the approval key, behind the same level, unlock and grace (and a tap). Everything else that service
is sent (no body; JSON without that field, or with another op) is the everyday key's. What a gateway might read
differently is refused, so the split fails closed: a body that isn't plain JSON (a byte-order mark, NaN, another
encoding), a key named twice, or the field holding anything but a string. The mail gateway still decides by the key it
maps; the separation is complete once it is told the approval key (with Uni and Hermes, outside this repo).

An approve op's NIP-98 event carries **`["parachute", "approve", <the op>]`** (`services.rs` `APPROVE_MARK`, T-676),
as a join op's carries `["parachute", "join", <the op>]` (below). Rust adds it only on the approve path, after this
device's approvals level and unlock (or grace) passed, with the approval key signing; an everyday request never has
it, whatever its body says, and a join op has its own mark and never this one (`services.rs` tests, over a real
request to a server on this device). A server can require the tag, with `op` the body's op, to know the request came
through that gate rather than as an everyday request; as with join, it is the app's promise, not a proof, while other
software holds the same key.

## The Parachute PIN and Confirm with

T-765 Phase 2. The passcode is now the **Parachute PIN** on screen, and each device chooses what confirms there.

**Confirm with** (Settings → This device → Security; `src-tauri/src/pin.rs`, kept in `confirm.json` in the app's data
folder, never in the setup record): **This device's unlock** (the default: everything above, unchanged) or **Parachute
PIN**. With the unlock, every gate asks the device unlock alone: a PIN kept here is asked only to change it, remove it,
or choose it here, never in front of the unlock (T-765: the synced level `passcode`, "PIN + unlock", is gone; see
APP-RECORD.md "Security levels"). With the PIN, the PIN is typed on Parachute's own sheet every time and the device's screen lock (fingerprint,
face, its PIN or pattern) is never asked: not for a card, Approve all, a held send, a join, approving or stopping an
applet's code, showing the recovery key, removing the key from this device, pairing, trusting or untrusting a key,
removing the approval key, changing or removing the PIN, lowering a level or turning the idle lock off, and not to
open the idle lock. No grace is given in this mode. Rust enforces it at the two places a device unlock is asked:
`levels.rs` `pass` (the level `unlock` is the PIN alone; `pin_gate` for managing the PIN itself) and `keyring.rs` `ask` (refused with the code
`passcode` before any grace or platform prompt), and a test reads the source and fails on any device unlock not behind
a gate that knows Confirm with (`levels.rs` `every_device_unlock_is_behind_a_gate_that_knows_confirm_with`). The web
side's PIN sheet (`src/shell/pin.tsx`) only collects the PIN when Rust answers `passcode`; it decides nothing.
The sheet, the idle-lock cover and the PIN's own Set / Change / Remove sheet (Settings → Security; set twice to
confirm, and set from Confirm with → Parachute PIN it confirms with the new PIN on Save) default to **Numbers only**
(dots over a hidden `inputMode="numeric"` `pattern="[0-9]*"` box and a 0–9 keypad, with the phone's keyboard kept down
on touch screens; a hardware keyboard, a screen reader and the tests type into the hidden box), and also offer
**Letters & numbers** for a passphrase (plain password box, `inputMode="text"`, no 0–9 keypad). Settings has no PIN box
of its own but the recovery-key form's new PIN (Forgot PIN?): switching Confirm with, or loosening a level while the
PIN confirms, asks the PIN on the sheet. Every other numeric PIN box (an approval card's, the recovery-key form's) is a masked `tel` box with
`inputMode="numeric"` and `pattern="[0-9]*"`, since Android's WebView opens its full keyboard for a password box. A
letters & numbers PIN (`pin_numeric: false`) or a legacy short passcode (`pin_short`) gets a plain password box and no
keypad.
Switching to the PIN needs one of 6 characters or more kept here and asks it (from the unlock, the unlock too); switching
back asks the PIN. No fingerprint shortcut in this phase (a biometric-bound key is later work).

**The PIN itself.** 6 to 32 digits (Numbers only, default) or 6 to 64 printable characters (Letters & numbers) for a
new or changed one. Kept in `passcode.json` (the name stays) as **scheme 2** along with a `numeric` boolean (telling
unlock/confirm prompts whether to open the numeric keypad without leaking the PIN):
120,000 rounds of salted SHA-256, then HMAC-SHA256 keyed with a 32-byte **pepper** made on first use and kept in the
platform's secure store, never in the data folder, so the file copied off the device can't be tried offline without
that secret. Where the pepper lives:

| Platform | Pepper kept in | Said plainly |
|---|---|---|
| Android | the app's Keystore-wrapped store (AES-GCM key in Android Keystore, non-exportable), slot `pin_pepper` | the same store as the everyday key; not tested on a device in this change |
| macOS, iOS | the Keychain, through the `keyring` crate (account `pin-pepper`) | not tested on a device in this change |
| Linux desktop | the Secret Service (account `pin-pepper`) | a session without a Secret Service can't keep a pepper: setting a PIN refuses with the store's words |
| Windows | the Credential Manager (account `pin-pepper`) | not tested on a device in this change |

A test seam (`PinState::with_pepper`; and an in-memory key store under `cfg(test)`) keeps unit tests off the real
store. If the pepper is gone (the store wiped, the app's keys reset), the PIN can't be checked: the gate refuses
(`pin_lost`) and the person sets a new one with the recovery key. A store that doesn't answer refuses (`storage`);
nothing ever falls back to an unkeyed check. A `confirm.json` or PIN file that can't be read refuses every gate, and
shows in Settings and on the idle lock as confirming with a PIN with none kept, so their screens still draw and offer
the recovery key; its reset mends both (after the recovery key checks: the new PIN first, then `confirm.json` kept as the PIN). A device
with no key held has no recovery key to check: there, a PIN lost while the PIN confirms means signing out and in again.

**A passcode kept before** (scheme 1: the same rounds, no pepper, often 4 digits) still opens. Choosing it as what confirms
refuses one typed that is under 6 characters before anything is checked. On its first right try at any gate it is kept again as scheme 2 (the pepper is made then, if this device has none yet), marked `short` when it
isn't 6 characters or more (and `numeric` when it is 6 to 32 digits); until that try it counts as short. A short one can't be made what confirms: Settings asks for a
PIN of 6 or more first. The command `passcode_set`, the file `passcode.json` and the refusal code `passcode` don't
change. The level word `passcode` is still read (as `unlock`) in `levels.json`, a record and a signed `levels:v1:`, and
never written.

**Wrong tries.** 5 free, then a wait of 1 minute that doubles with each wrong one after (2, 4, … up to 24 hours),
counted until a right one. The count and the wait left are kept on disk beside the PIN and held in memory too (a file
removed meanwhile changes nothing this run). The wait is measured on the time since the device started, which nothing
in the app can set (CLOCK_BOOTTIME on Android and Linux, CLOCK_MONOTONIC on Apple's), and only forward: a reading lower
than the last one (a restart, a clock set back) counts no time, so it never shortens a wait; after a device restart
the wait left starts again from where it was. A count that can't be written refuses the try. Said plainly: Windows has
no such clock here, so it uses the wall clock (set back, it still counts nothing; set forward while the app is closed,
it shortens the wait); and a person who can write the app's data folder (root, a backup restored) can remove the file
between runs. A wait file from before (wall-clock `until`) is read as at most the first wait.

**Forgot your PIN?** (Settings, and the idle lock's cover in PIN mode; `pin_reset`, `src/key/PinReset.tsx`): the
**recovery key** sets a new PIN. Rust takes it only when it is the secret of the key this device holds; nothing else
is asked, and the device unlock can't do this, in either mode. "Another paired device" means reading the recovery key
there (Settings → You → Your key → Back up your key, behind that device's own gate) and typing it here; there is no signed reset message yet. A
device with no key held can't reset a forgotten PIN: sign out and sign in again (said in the PR).

## Joining a network

"To get onto my personal wireguard, I want a key plus a passcode" (Aaron, 11-18; on screen now the Parachute PIN). The WireGuard side is #systems'
(the mesh's signed member list, `~/Code/mesh`); the app builds only the signing. An http service may name **join ops**
beside (or instead of) approve ops:

```yaml
services:
  - id: mesh
    kind: http
    url: https://enroll.mesh.example/
    auth: nip98
    join: { field: op, ops: [mesh.join] }
```

A request whose body is a JSON object with `op` one of the join ops is sent only after **a tap in the applet**, then
this device's `join` level: by default **what confirms here**, the device unlock (confirming with the PIN: the
Parachute PIN alone, typed on the shell's own sheet), every time, never a grace. It is signed with the person's key as NIP-98: an `Authorization: Nostr <base64 event>`
header whose event is kind 27235 with `["u", <the full URL>]`, `["method", "POST"]`, `["payload", <sha256 hex of the
body>]`, a nonce, and **`["parachute", "join", <the op>]`**, `pubkey` the person's key. Only a join op's event carries
that last tag: the same key signs the service's everyday requests (and any applet's that names the enroller's address
without a `join` line), and those never have it; no applet signs kind 27235 itself (a `services.rs` test). The body is the applet's (#systems'
choice; for example `{"op":"mesh.join","mesh":"home","device":"phone","wg":"<the phone's WireGuard public key>"}`).
The same field can't name an op as both approve and join, and the split fails closed as held sends do. The card says
"High risk, joins a network as you: asks enroll.mesh.example to let this device join (mesh.join), each time after you
confirm it on this device (Settings → This device → Security)."
That row in Settings → This device → Security shows only once an applet here declares a `join` line, or once the person set it away
from its default (T-616); the shell asks the same level whether or not the row is shown.

**What #systems calls and checks.** An applet of theirs declares the service above and calls
`parachute.services.fetch({service: "mesh", path: "join", method: "POST", body: JSON.stringify({op: "mesh.join", …})})`
from a button. Their enroller checks the NIP-98 event as NIP-98 says (signature, kind 27235, `u` and `method` equal
to the request, `payload` equal to the body's hash, `created_at` within a minute, the nonce once) and that its
`pubkey` is the owner's personal key, **and that the event has `["parachute", "join", op]` with `op` the body's op and
one of its join ops**; a request without the tag is refused (it went out as an everyday request, with no PIN
asked). Then it adds the device to the member list it signs. A passing request means Parachute on one of the person's
devices sent it after that device's join level (what confirms on that device, unless the person lowered it, which is
itself signed). That is the app's promise, not a proof: other software holding the same key (Uni's tools) could sign
the same tag; making the key on the phone with no export is the rotation step (#systems, T-487).

**Hermes's command prompts** (a plain kind 9 `/approve` or `/deny` today) stay as they are until Hermes moves to sealed
answers (separately). Meanwhile the everyday key signs a kind 9 whose text, leading whitespace trimmed and case ignored, starts with
`/approve` or `/deny` only for an applet holding the `approvals` grant, during a tap; SERVICES.md's "Left, said plainly" is updated to say so.

## Room scope

With `rooms`: every event the applet publishes carries exactly one `h` tag, in the list (checked in the web side and
again in Rust); a reaction, edit or deletion's target is read first and must be in one of those rooms (web side: Rust
sees no relay reads). A card's `h` must be one of them too. Every filter the applet sends must carry `#h` within the list, or be a room-metadata read (kinds
39000–39003 with `#d` within the list), or a profile read (kind 0 only, by `authors`); `search`, `ids` and `authors`
alone are refused. Not room-scoped, said on the card's notes: media on that relay's media server, and private notes.

## Voice, files, links, storage

- **Voice, long** (`reach: voice`): `voice.start()` and the calls beside it record for any length, kept on the device
  as it is heard, with the shell's own line saying so on every screen: [RECORDER.md](RECORDER.md).
- **Voice** (`reach: voice`): `voice.record()`, during the person's tap in the applet, opens the shell's recorder at
  the foot of its screen, already recording, as the Uni app's microphone button does: a running time, Cancel, Pause and
  Send on one row, the shape of what it hears; nothing pulses. It rests beside the applet, never over it: the frame above gets
  shorter, so the applet still scrolls under a finger while it records (the message being answered can be read) and its
  foot stays in sight. Pause holds it (the time and the shape stop) and Resume goes on in the same recording; Send works
  paused too. Another tab or window in front, in a computer's browser or the Mac app, doesn't stop it (a microphone the
  browser mutes meanwhile pauses it, and its unmute goes on). Going to the background where the device can't record
  there (a phone's browser; Android's recorder goes on with the screen off), closing the page, reaching the applet's own
  `max_s` if it asked one, or the microphone going stops it and keeps what was recorded, for Send or Cancel. Leaving the
  screen while it records (the top bar's Back, a tab on the bar, the phone's Back) keeps it going: the screen is kept
  running, and the shell's line above the bar says it, with the applet's name, Pause, Return and Send (once stopped,
  "Your recording is kept", with Return and Send); nothing is sent by leaving, and the screen isn't let go for another
  while it waits. If the screen itself goes (it isn't kept running, or its frame is made again) the recording is held
  for that applet's screen, with Save a copy and Discard: the frame that asked is gone, so it can't be sent. A second mic or attach tap while one sheet is open changes nothing (no recording, no files). The shell records on the device's recorder (Android's service, Ogg Opus; else the page's
  MediaRecorder, WebM Opus, 24 kbit/s) in its own document, never the frame; Send hands the applet `{bytes, type,
  duration}` (a long one also `parts`, each of which Rooms sends as a voice note of its own). The applet cleans it with
  `services.cleanImage` (the Opus comes back as AAC in an MP4, the form stock Buzz takes), uploads it with
  `services.upload` and posts a kind 9 with an audio `imeta` and an empty
  body, as the Uni app. Rooms aren't transcribed by the app (Uni transcribes on its side, as now). A voice journal entry
  goes to the vault as an attachment with `transcribe: true` (`vault.attach`), as the Uni app's journal does; the hub
  transcribes.
- **Links** (`links`): `app.openLink(url)`: http, https and mailto only, at most one a second, opened in the browser by
  Rust.
- **Pictures** (`pictures`): `app.picture(url)`: a web picture the shell fetches (Rust in the app: public addresses only,
  resolved there; 10 MB; PNG, JPEG, GIF or WebP by its first bytes), 120 a minute; no tap needed, so stressed on the
  card.
- **Save** (`save`): `app.save(name, bytes, type)`: Android MediaStore Downloads; desktop the Downloads folder, a free
  name. At most 25 MB.
- **Attach** (`attach`): `app.pick({accept, multiple, camera?})` shows Parachute's own Attach sheet (**Take photo** on a phone, **Choose photo**, **Choose file**); the applet never reaches the camera or the device's picker itself. A photo loses where and when it was taken (EXIF/XMP/IPTC, losslessly: `src/applet/stripExif.ts`) unless the person turns on **Keep where and when it was taken** on the sheet (off by default). The applet gets the files the person picked (`{name, type, bytes}`, at most 25 MB each; 200 MB for sound or video, or an open pick, in an applet that declared `media` on a relay, for `services.upload`: 3 hours of 128 kbps AAC is about 173 MB). With `bytes: false` it gets no bytes: `{name, type, size, file}`, `file` a handle only the shell resolves (up to 2 GB), for `vault.upload` ([UPLOADS.md](UPLOADS.md)).
- **Storage** (`storage`): `storage.get(key)` / `storage.set(key, value)`, kept by the shell per applet on this device,
  256 KB in all; a value goes as JSON text in bytes (`params.bytes`, read only once it is within the 256 KB), so one
  call keeps a whole list. Why not the two places that already keep an applet's state: drafts are written at every pause in
  typing, belong to this device, and shouldn't sync; a relay's private note is a signed event per write, and a vault
  note would show up as a note and sync everywhere. Beside it, files it holds until they are sent
  (`storage.setFile(key, bytes)`, `getFile(key)`, `fileKeys()`; null removes one): 25 MB each, 100 MB in all, in the
  app's data folder (a browser: IndexedDB), gone with the rest on Revoke. Rooms keeps a recording or a picture there
  from the moment it is sent until the relay has it (T-476), so a dropped connection never loses it. An applet allowed
  `storage` before this holds files too without a new Allow: its card says so, marked New, the next time it shows (its
  next code change shows it anyway).
- **Vault attachments** (new call `vault.attach(noteId, bytes, type, {transcribe})`): adds a file to a note the applet
  may `update` (its access rule governs it), through the hub's own upload and attach routes; `transcribe` asks the hub
  to transcribe audio.
- **Vault uploads** (`vault.upload(noteId, file, {onProgress})`): a file picked with `bytes: false`, carried by the
  shell onto a note it may `update` (judged as `vault.attach`), in 8 MiB pieces, resumable, with progress
  ([UPLOADS.md](UPLOADS.md)). The applet never holds the bytes.
- **Save** names are reduced to a bare file name (no separators, no leading dot, at most 100 characters); one file a
  second.
- As built: `voice.record({max_s})` (no length unless `max_s` asks one, up to a day; it records on the device's
  recorder, docs/design/RECORDER.md "No ten minutes"); `app.pick` gives at most 10 files; `storage.keys()` lists
  the applet's keys. A voice note's `imeta` carries no `duration`: the relay refused it on audio ("only valid for
  video/mp4"), as the Uni app found. A cleaned voice note is now an MP4 with its length in it, where `duration` is
  valid; adding it is Rooms' change (T-815). Linux desktop can't record: the shell turns media off for the whole webview there (`seal_webview`), and the
  sheet says so. The microphone goes only to the shell's own page: frames get `allow="microphone 'none'"`, and Android's
  webview grants audio capture to the shell's origin alone.

## Notifications while closed

`notify` on a relay service. The shell keeps one list of what granted applets asked for (relay, your public key, the
service's `rooms` or none, `mentions`, the `from` keys on the trusted list, its push `gateway`, which applet) and hands
it to Rust, which checks it and has the native side keep it in the app's private preferences.

**The main path is push** (SERVICES.md, "Notifications through an open push service"): the applet's push gateway
watches the relay and sends a sealed push (room and message ids, no words) through the person's UnifiedPush
distributor (ntfy from F-Droid, or another); `PushService.kt` shows "A message for you in <room>". Rust signs the
gateway registration; on the push path the phone holds no relay connection of its own.

**The fallback**, on unless the person turns it off in Settings ("Parachute's own connection, for what no push service
delivers"), for a phone without a working distributor (GrapheneOS with nothing installed yet, or ntfy removed, noticed the next time Parachute opens): a foreground service (type `remoteMessaging`, with its quiet ongoing line "Listening for
your rooms") that holds its own relay connection (Kotlin, OkHttp), and signs the relay's NIP-42 challenge through one
JNI entry point in the app's Rust library, which it loads itself (so it works after Android restarts the service
without the app): the service opens the everyday key from the Keystore-wrapped store as the app does, hands it to that
entry point, and gets back only a kind 22242 for the relay it names. It serves only what no push registration serves.
Rooms: the service's `rooms` when the grant has them, else the person's rooms read from the relay (kind 39002 `#p`
you), read again on reconnect and every 15 minutes. It subscribes one room at a time, and posts a notification for a
new kind 9 that names you (`p`) or comes from a `from` key, never your own. It shows who and the first words. The newest
message shown per room is kept, so a restarted service doesn't show it again.

**Doors and vault homes** (T-668 1.3; SERVICES.md "Senders: doors and vault homes") push payload v2 to their own
instances, from a **senders** list kept apart from this one (the fallback listener's list keeps its shape).
`PushService.kt` reads them through `PushV2.kt`.

**How much a notification says** is the person's choice on each device (Settings → Notifications: **None**, **Sender
only**, **Sender & preview**; "Sender only" until they pick), kept on the phone and sent in each registration. A sender
may say less, never more: the device's choice is capped by what the sender declared (a door's `notify.detail`). None
shows "Mail · Something new"; sender only shows who ("Mail · Ana"), no words of the message; preview shows who and the
first words. The fallback listener follows it too (none: "Rooms · Something new"; sender: the author; preview: "Ana in
Garden" and up to 140 characters). Every notification has a lock-screen public version (`VISIBILITY_PRIVATE` with
`setPublicVersion`): a locked phone shows only "<app> · New notification".

Both paths post through `MessageNotices.kt`: one notification per room, a group summary with the count (the launcher's
badge). A signal push (APP-RECORD.md "Signals") is one more notification per applet's signal, "Ideas · 2 new", sounding
only when the count rises (a relay's never: its message already did), gone when the count is 0; its tap opens the applet, not a message. Tapping opens `parachute://notify?…`: the applet's screen at that message. The applet waits stopped there, with
its Open button (one more tap): a link from outside the app never starts an applet by itself, and the shell can't yet
tell its own notification's link from any other app's. What was shown is cleared, and the badge with it, when the app
comes back to the front (not when that applet opens). Nothing is shown while the app is in front. "Closed" means swiped
away from recents; Force stop kills any service and stops a distributor's deliveries, as Android means it to. Nothing
is shown when no grant asks or the key is removed. Android asks for the notification permission once, when the first
such grant is allowed, and never again by itself (notify.rs `take_ask`; asking on each return to the front looped a
denial until Android removed the app). While they are off, Settings → Notifications while closed says so, and
**Turn them on** opens the phone's notification settings for Parachute. Desktop: no system notifications yet, closed or running; while the app runs, the bar shows each applet's count (SERVICES.md).

## Threat model, additions

| Threat | What stops it |
|---|---|
| A hub's page (a sign-in, an invite's hub) calls the key's or the approvals' commands | Refused by Tauri's ACL before they run: they answer the app's own origin only (SERVICES.md threat model, T-576). |
| An applet declares its own key as an approver | `from` counts only for keys on the device's trusted list, added by the person behind the unlock. |
| An applet approves on its own | Every approve needs a tap in its frame; the grace belongs to the applet that earned it and each use shows the shell's line. |
| An applet posts Hermes's `/approve` | Only an applet with the `approvals` grant, during a tap (each time it is sent: `services.sign` won't sign one to hold, and one handed back signed needs a fresh tap), until Hermes takes sealed answers. The text is read as leniently as Hermes reads it (white space, controls, invisible characters and leading mentions such as `@Uni` dropped first). **Not closed:** while Hermes waits on a prompt it also takes bare words ("yes", "ok", "approve", 👍) as an approval, and refusing those would stop ordinary chat; any applet that may post in that room can say them. This ends when Hermes takes only sealed answers from the approval key. |
| A "tap" that isn't one | A tap is the browser's user activation in the applet's frame: a keystroke counts too, so a hostile applet with the grant can spend the person's typing on an answer (one per activation, and a powerful one still asks for the unlock). |
| An applet without the grant gets an approval signature | `Role::Approval` signs only through `services.answer`/`secret` and http `approve` ops, each refused without the grant line; tested with a separate key (its pubkey never appears) and with the same key (no kind 13 is ever signed). |
| An applet asks to join a network on its own | A tap in its frame, then the device's join level (what confirms there by default: its unlock, or its Parachute PIN) on the shell's own sheet and prompt, every time; the applet never sees the PIN. An applet that only names the enroller's address gets everyday requests, without the join tag the enroller requires. |
| Someone holding the phone, set to confirm with the Parachute PIN, uses its screen lock | No gate asks it: every device unlock in Rust is behind a gate that knows Confirm with, and in PIN mode each asks the PIN (`levels.rs`, `keyring.rs`, `pin.rs` tests; `levels.spec.ts`, `approvalqueue.spec.ts`). |
| The same person resets the PIN they don't know | Only the recovery key of this device's key sets a new one; the screen lock can't (`pin.rs`). |
| Guessing the PIN | 5 free tries, then waits that double up to 24 h, timed on the since-boot clock and kept on disk and in memory; the file copied off the device is useless without the pepper in the OS store (`pin.rs`). |
| A vault writer lowers the levels | A record only raises; lowering is a signed approval from an unlocked device (APP-RECORD.md "Security levels"). |
| An applet approves a card the person didn't see | The grant says it may; the card says "high risk". Powerful ones need the device unlock, which shows the shell's own words (credential, action, window, uses, the job's digest), not the applet's. |
| A forged card (another key, a replayed real box) | Author must be in the grant's `from` and on the device's trusted list; the request digest binds every field; the ledger refuses a replayed `rid` or `rpk`. |
| The data key or a secret reaches the applet | The view never carries `dek`; secrets are typed on the shell's sheet and sealed in Rust. |
| An applet scoped to one room posts or reads elsewhere | `rooms`: one `h` in the list on every event (web side and Rust), targets checked, filters refused without an in-scope `#h`. |
| Posting rights approve a held send | The everyday key never signs a body whose `field` is an approve op, and a body read two ways is refused (fails closed); full separation needs the gateway to know the approval key (said). |
| A notification leaks a message | Pushed by a relay gateway: no words reach the gateway's push, the push server or the screen ("A message for you in <room>"; with the device's detail None, only the applet and "Something new": no room, and no count in a signal's words). A door's or a vault home's push carries only what the device's detail lets through (capped by the sender's), sealed. Fallback listener: as the device's detail lets it. A locked screen shows only the app's name, whatever the detail. |
| A push is forged or sent in someone's name | Sealed to the phone's push keys (RFC 8291): one that doesn't open is dropped; the gateway takes a registration only signed by the key it registers. |
| An applet exfiltrates through a link or a saved file | `links` is stressed on the card; a saved file goes where the person's own files are. |
| An applet exfiltrates through a web picture's address, or reaches the local network with one | `pictures` is its own word, stressed on the card, 120 a minute; Rust dials only public addresses (each name resolved there, redirects too), never this device, the LAN or the tailnet. |

## Testing

- **cargo**: the ported card, secret and seal tests; roles (no seal by the everyday role; no approval signature without
  the grant, with a separate and with the same key); a wrap opened by Uni's own verifier (`uni-ops/sealed`, run from its
  path locally, never copied here); room scope on `svc_sign_event`; http approve ops refused with the everyday key; the
  approve and join marks, each only on its own op's request (read back from what a server on this device received);
  the Parachute PIN (`pin.rs`: the 6-digit rule, the legacy upgrade, the pepper binding, the waits across a restart
  and a clock set back, the recovery reset, every settings gate in PIN mode on a mock app).
- **Playwright** (web build, test signer): the rooms applet answers a card (the flow and the wire shape), the secret
  sheet, a scoped applet refused elsewhere, voice recorded (Chromium's fake microphone), sent and played back, a link
  opened, a file saved, a file attached; Confirm with the Parachute PIN over every gate, the idle lock and the
  recovery reset (`levels.spec.ts`), and a card, Approve all and a powerful card asking the PIN (`approvalqueue.spec.ts`).
- **Emulator** (the real app): a powerful card approved with the PIN asked; the answer opened and checked by Uni's
  verifier; with ntfy as the distributor and the push gateway on the host, a mention while the app is swiped away posts
  a notification, and tapping it opens the room.

## Subtract

This replaces SERVICES.md's "an applet never approves" and the rooms applet's "answer it in the Uni app" lines; nothing
in Parachute did approvals before. It is the second home of the Uni app's sealed cards and secret desk; the Uni app's
goes when Aaron has approved from Parachute for two weeks of daily use (target 2026-12-08, his call). One way each: rooms are named on the relay service only (the manifest's `reach: room` stays
refused); the microphone is the manifest's `reach: voice` only.
