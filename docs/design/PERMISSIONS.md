# How an applet asks

One card per applet, on the screen where it would run. Nothing runs until Allow, and only a real tap counts. (On
Parachute Cloud an Allow carries to the person's other devices: "Fewer Allows on Cloud" below.) The card
has a short face and, under **Show details**, every exact line.

## How it looks (11-19, after Techne's consent page)

One screen, a few rows. At the top, where it comes from ("From your vault journal on box.example"); an applet from
someone else's vault adds a tinted line: *Not made by you. Only continue if you trust the people who made it.* Each
row has a mark, a plain name (*Read Journal*, *Write in Journal*, *Act as you on relay.example*, *Small things*), the
face's own line under it, and **?**, which opens the exact detail: for notes, a table of the folder against Read,
Create, Update and Delete, and the hub scope it needs (`vault:journal:write`), towards which vault on which Parachute;
for a server, every line about it. The buttons are **Back**, **Deny** and **Allow**. On a device with your key, Allow
is an approval for every device ([APP-RECORD.md](APP-RECORD.md)); a device that finds one already says *You approved
this exact version on …* and **Continue** asks only its hub.

## The face (`src/applet/face.ts`)

It says what the applet would do by what it means to a person:

- **What it does as you on each server**, one line per server, with the key it signs with and that what it reads can go
  there: *As you on buzz.example.org (your everyday key): posts messages, reactions, edits and typing in your rooms,
  deletes what you posted, and uploads and opens files. What it reads can go there.*
- **Approvals**, their own line: *High risk, with your key: answers approval cards and secret requests from Uni there.
  Powerful ones ask for your device unlock.* An
  approver this device doesn't trust is named by its whole key.
- **Notifications** (bold when a push gateway learns your public key and how to reach the phone), **links out**,
  **the newest titles in every vault**, **things from someone else's vault on its page**, **code from someone else's
  vault**: each its own line.
- **Its notes**: each folder it reads or changes, as the details say it.
- **Also**: the small everyday asks on one line: the microphone when you press record, photos and files you pick, saving to
  Downloads, drafts and unsent files, opening notes of a type you tap, your bar.
- **Someone else's vault** is said at the top.
- **Where applets run approved code only** (every browser, Android, the iPhone: the self-test finds a frame there can
  still reach the network through WebRTC, which no CSP switches off), the card ends, quietly and after what the applet
  does, with *Only this version runs, since in a browser an applet could still send what it reads online* (or "on
  Android", "on an iPhone"). The whole line, with why for that place, is under Show details. (T-476 gptsim: the old
  bold *On this device … allow only code you trust*, which named Android in a browser too, was the worst moment in 7 of
  28 judged first days.) Sealed places (the Mac) say it can't reach the internet.

Risk is marked by bold words and the words themselves (*High risk*, *As you*), never by colour alone.

The rule (`face.test.ts`): every line the details stress keeps its facts on the face (hosts, keys, the rooms an
applet names, an untrusted approver's key, the gateway). Only unstressed lines fold away: private notes, the note on
what an approval card shows, tagging, components from the applet's own vault.

**Show details** sits beside the buttons. On a page, opening it never moves Allow; on an embed's sheet (which grows upward) it can, so after each toggle Allow settles again (on a page too: one rule), and a tap meant for something else can't land on it. It holds the old card,
word for word: every line from `grantLines`, the full closing sentence, when the grant ends, and its fingerprint.

## Allow is a tap (12-01)

Aaron: *"Having to hold to approve is funky feeling, especially on desktop; and maybe not necessary because we have to
enter our password after."* and *"maybe the strategy is to just have something that can't be defined by the applet that
pops up afterwards, which is where the asking for the password is."*

So Allow, and Approve on an approval card, is a plain tap or click. No control in the app is held to approve. What
protects a grant that matters is a step the applet can't draw, imitate or click: the card itself where the shell draws
it, and after it the device unlock (Android's biometric or screen lock, Touch ID or the Mac's password, Face ID or the
iPhone's passcode, elsewhere a native OK/Cancel dialog: `src-tauri/src/keyring.rs` `unlock`) or the Parachute PIN
typed on the shell's own field or sheet. A device set to **confirm with the Parachute PIN** (Settings → This device
→ Security; KEYRING.md "The Parachute PIN and Confirm with") asks the PIN alone in every row below that says unlock,
and never the device's screen lock. Two guards stay, because they cost a person nothing: only a real tap counts
(`isTrusted`), and on the shell's card a tap counts only when it began 700 ms after the card was painted
(`useSettledPress`, `LINK_OUT_HOLD_MS`), so the second tap of a double tap that opened the applet, or a tap something
slid under the finger, can't answer it. Until then Allow is marked `aria-disabled`.

The hold lived in one place: answering a powerful credential card inside a rooms applet (as the Uni app had
it). It was drawn inside the applet's frame, so it never kept the applet itself from anything; the unlock after it did.
Now that row's Approve is the same button as a routine row's.

**Which flows end in a step drawn outside the applet**

| Flow | After the tap | Drawn by |
|---|---|---|
| The shell's card (an applet's page, a component's sheet) on a device with the person's key and home: Allow signs an approval for every device | the unlock, or the Parachute PIN then the unlock, at the `code` level (never less than the unlock; confirming with the PIN, the PIN alone) | the OS, the native dialog, the shell's PIN field |
| The same card, where this exact version was approved on another device (Continue) | nothing more on this device, unless the hub's step | the shell's card |
| The same card in the web app, or on a device without the person's key | nothing more, unless the hub's step | the shell's card itself: no frame of that applet runs before Allow |
| The hub's step (the device doesn't hold the vault's level yet) | the hub's consent page, its password only when not signed in there | the hub, another origin |
| Uni's powerful card in Rooms | always the unlock (confirming with the PIN: always the PIN) | the OS or the native dialog; the shell's PIN sheet |
| Uni's routine card in Rooms | this device's level for approvals: the unlock (the default), the Parachute PIN, or a press on the shell's approval sheet at Tap only (a lowering the person signed) and on Android within 300 s of an unlock; with other routine cards open, the sheet's Approve all takes them under one unlock (or one PIN) | the OS, the shell's approval and PIN sheets |
| Hermes's typed `/approve` or `/deny` from Rooms (an applet with the `approvals` grant) | nothing more: a tap in the frame pays for it, no unlock (KEYRING.md) | the applet |
| Any approval card in the web app | can't be answered: signing needs the app | |
| Trusting Uni's key, a secret, a frame writing into a vault, a link out | the shell's own sheet; trusting a key also the unlock | the shell, the OS |
| Joining a private network (an http service's `join`) | the Parachute PIN by default (`join` level), then the unlock unless confirming with the PIN | the shell's sheet, the OS |

**Which grants need a step of their own (proposal, to decide)**

- *Proposed: none on the shell's card beyond the above.* The card is already the shell's, outside every frame, with the
  settle and a real tap. A second shell step there (for writing outside its folder, other vaults, services,
  notifications, someone else's code) would add a tap without keeping any applet out: none of that applet runs yet.
  Where the person's key signs, the unlock already follows.
- *Built: a shell sheet for an approval answered with no unlock* (T-765 Phase 1; KEYRING.md "Approving inside an
  applet"). A routine card at Tap only or in Android's grace, a held send there, and a second approval inside one tap's
  few seconds all go through Parachute's approval sheet: Rust refuses the silent pass (`needs_press`) until its Approve
  is pressed, and the sheet says, in Rust's view of the card (never the applet's words), the credential, action and
  window. With several of an applet's cards open it shows "1 of N" and Approve all for the routine ones (one unlock;
  a powerful card is never in it). Hermes's typed `/approve` on a fresh tap still goes at the tap alone (no Rust gate;
  a later phase).

## The hub's step

When the person's hub must be asked for more than the device holds of the applet's vault (its manifest adds or changes
notes, and the app reads that vault only), the card says so above its buttons: *Then your hub (box.example) asks you to
let Parachute change notes in letters: only this vault.* Allow goes to the hub's page, and the grant is kept only when
the hub says yes ([SCOPES.md](SCOPES.md)). Revoke gives that write back to the hub when nothing else allowed there needs
it.

## Asking again

The card says why before anything else:

| Why | Heading | Line |
|---|---|---|
| Code changed, same asks | «Rooms» changed | …Only the version you allow runs (where it runs approved code only: *In a browser an applet could send what it reads to the internet, so only code you've approved runs*). *It asks for no new permissions.* Only when its card was kept, no line on it reads differently, no code from someone else's vault is new, and the device's mode held. |
| It asks for something else | «Rooms» asks again | It now asks for something other than what you allowed. What is new is marked **New** (on the face, or under Show details when only a detail changed). What it no longer asks isn't listed: a reworded or widened line would read as gone while it still holds. |
| Its year ran out | Allow «Rooms» again? («Rooms» changed, with Allow this version, when its code changed too) | A year has passed since you allowed it, so it asks again. |
| The device moved to approved code only | Allow «Rooms»? | You allowed it when applets here were sealed… (also said beside changed code or a year run out) |
| Changed since it was brought in from another vault | «Rooms» changed | techne changed «Rooms» since you brought it in. |

Under that line, a card for changed code says who changed it, when, and which version of the day it is, from what the
hub records with every note (`lastUpdatedBy`, `lastUpdatedVia`, and its kept versions): *Changed 12 minutes ago by Uni.
The 4th version today.* A key the person named on their trusted list is called by that name, their own key "you", their
own account "your account"; anything else reads as what it is ("someone else on your hub", "a hub token", "a key you
haven't named"), so a change nobody expected stands out without reading code. Where this device read an approval of
other code made on another device, the card says so first: *You approved another version on Android, 3 days ago.*
Who and when are those of the last write that changed the code (the hub's kept versions say what each write replaced),
not of a later write of the note's fields. "By Uni" needs Uni to write with its own key (NIP-98, which the hub records
as `nostr:<key>`) and that key on the person's trusted list; Uni writing with a token of the person's account reads as
"your account (through MCP)". (`src/applet/changedBy.ts`; it is what the hub says, and the code still runs only after a
tap.)

To mark what is new, a grant now keeps what its card said (`face`: the face's lines and every detail line) and its imports from someone else's vault
(`others`). A grant made before has neither: its card says plainly that it changed, and marks nothing.

## Fewer Allows on Cloud (11-29, T-476 pick 5)

The week-long sims found nine Allows in a week; by day 3 Dev tapped Allow without reading (sims FINDINGS row 11). On
Parachute Cloud, in the web app, the Allow on a second device goes. (A second rule, a change by the person's own AI
that asked for nothing new running without the card, was retired in T-625: changed code waits for review, below.) Rules: `src/applet/carried.ts` (pure,
with a table of attacks in `carried.test.ts`); reads and writes: `carriedStore.ts`; the screen: `useCarried.ts`.

**Where it applies.** Only on a Cloud door (vault/hosted.ts says `door: "cloud"`, the page is not in the shell, and the
applet's vault and the home vault are on the hub serving the page), only on a device that checks no signed approvals
(a device with the person's key keeps those: [APP-RECORD.md](APP-RECORD.md)), only for an applet in a vault of the
person's own, never for one of Parachute's own, and only once the self-test has said how applets run here. On a box or
a hub of one's own nothing changes: there a key the person minted is also kind `person`, and an OAuth app may be
tag-scoped. The app in the shell can't tell it is on Cloud (hosted.ts reads nothing there), so this is the web app's.

### (b) An Allow carries across the person's devices

Allow on the card also keeps a plain record in the home vault,
`Parachute/Allowed/<host>/<vault>/<record id>`, tagged `parachute-allowed`, whose `allowed` field names exactly what
was allowed: the applet (hub, vault, record id, manifest id), its code's hash and its raw source's hash, the asks' hash
(approvals.ts `asksHash`, the same on every device), every line its card said, how applets ran there, when, and when it
ends (a year). It is written whole each time, never merged with what was there, and its words hold the field itself, so a write that
changed only the words or only the field doesn't count (an Allow on a card keeps the versions stopped elsewhere held). Another device with no Allow of its own
opens the applet as allowed, with one line, *Allowed on your other device*, only when all hold: the record is the one
row at that exact path, tagged so, names this applet, and its words are the app's for its field; its last write (`lastUpdatedVia`) is a writer GET
`/api/writers` names kind `person`, and `lastUpdatedBy` is this sign-in's own account; it allows this exact code and
these asks, its card said word for word what this card would, it was made under the warning this device gives
(approved code only), and its year holds; and the hub already gives this device what the applet needs. Anything else is
the card. Revoke (on the applet's menu or in Settings) stops it here at once and keeps it stopped here whatever the home vault
says yet (until an Allow on its card), and writes the record taken back; a device that allowed it before then stops it
on its next open. That last part is best-effort (it compares the record's time with the device's own grant, and an
untrusted record stops nothing), as cross-device revoke is for a device without the person's key today.

- **What the removed tap protected against:** an applet running on a device where the person never saw its card, so
  that something other than the person (an AI with access to the vault, a stolen copy of a record, someone else on a
  shared vault) could make an applet run there.
- **Why it is still covered:** the app trusts a record only when the hub's own stamp says the person's Parachute web
  app wrote it last, for their account. The stamp comes from the signed token, never from the request, and on Cloud
  only Parachute's own web app is kind `person` (a client whose every return is Cloud's own /oauth/callback). An AI
  connected by OAuth writes as kind `app`, a key minted on the account page as `app` or `agent`: a record either wrote
  or touched last carries nothing. An applet can't write there through the shell: the vault module refuses any write in
  `Parachute/` whatever its card says (it could create notes there before this change, with the person's own sign-in:
  `vault.test.ts` "writes nothing into the app's own folders"), and the vaults module, packs and saved views never
  could. A record copied to another path or vault, made for another applet, older code, other asks, or another card's
  words is refused.
- **What is not covered:** the hub. A hub (or Cloud) that stamps a write falsely can make an applet run on another
  device; signed approvals cover that case, and a device with the person's key still uses them. And the person's own
  web app: code running in it with their sign-in could write the record (that is the app itself; applets are kept out).
  The stamp names only the last write, so a write by the person's own app over a record an AI made would lend it their
  stamp. Two things close that: the record counts only when it holds exactly what the app writes (its one tag, its one
  field, its words made from that field), so a record dressed as another of the app's own (settings, a pointer: writers
  that find their notes by a tag and merge fields) never counts after such a write; and nothing else the app does
  writes there (the note editor refuses `Parachute/`, vault/notes.ts `isHousekeeping`; the vault and vaults modules
  refuse it; packs write only the app's own shipped records, at their own paths, never over one). An open tab of an
  older build, whose vault module let an applet the person had allowed to change `Parachute/` write there, could still
  write words and field together: that is a residual until such tabs are gone.

### (c) Retired: changed code waits for review (T-625, 12-07)

Until 12-07 a change by the person's own AI that asked for nothing new ran at once on Cloud, with a line and **Stop
it** (`quietChange`). It is gone: Cloud and every device now share one model, below. A carried record's `held` (a
version stopped under that rule) is still read, so a version stopped then stays stopped.

## A changed applet keeps running what was allowed (T-625, 12-07)

Before, an applet whose code changed while it ran (its AI writing it, or one file of a folder applet) was taken off
the screen mid-session and the card put in its place. Now the version this device allowed keeps running, and one line
drawn by the shell, never by the applet, says *A new version of Rooms is ready · Review*. Its place on the bar gets a
quiet dot. **Review** shows the card for the new version (what changed, what is **New**, or *It asks for no new
permissions*); **Allow** runs it; **Keep current** (or Deny, or Back) returns to the version allowed. Where the person
has words typed in it, the change still waits behind *Updates when you're done typing* first. An applet of several
files written one by one says it once, when its files have been quiet 2.5 seconds.

**The release kept** (`src/applet/approvedStore.ts`): each Allow (and each run of approved code) keeps the applet's
approved release on this device, in IndexedDB, one per applet record (128 records and 24 MB at most, the oldest dropped
first, but never one on the bar or the home; one over 4 MB isn't kept), with the vault's role tags it was judged under.
Offline (T-679), the screen runs it when the vault can't be reached, under *Offline: using the version you allowed on
<date>*, after the same checks as below: nothing is read from the hub, and nothing is checked less. It holds everything both hashes cover: the record (code, extension, path and every
field: the manifest, `opens`, `app`, `services`, `embeds`, `signals`, `techne`, …), each module it imports with its
code, and what its embeds were judged on. At Allow it is the record and modules the card showed, held in memory, never
read again from the hub.

**When it runs.** Only when, worked out again from its own bytes (each imported module hashed again from its code), its
grant key and code hash are the ones this device's Allow is for now (not revoked, not run out), and its asks hash is the
one it was kept under. It runs under its own fields: a folder, a server or an app word the new version adds isn't given
to it, before or after a reload. Its signed approval is checked as any applet's: one taken back, or a newer approval of
other code, stops it. Revoke (here, in Settings, or taken back on another device) or its year running out stops it at
once and forgets it; it never runs again. Where there is no release that passes (a new device, a release dropped, one
never kept), the card shows, as before. A newer version already approved elsewhere (a signed approval, or on Cloud a
carried Allow, of that exact version) runs as approved, with no review.

What the server must guarantee for this to hold (relied on, not checked by the app): the writes a person or an app
makes to a note (its body, fields, tags, or path, a move or a restore) restamp `lastUpdatedBy`/`lastUpdatedVia` from
the signed token. Not every write does, and each that doesn't fails closed here: a rename that cascades sets the stamp
to NULL (no writer: the card, and a carried record not trusted); a transcription stub filled in later, an admin's tag
rename and a trigger's reply keep the old stamp (a carried record holds exactly one tag, one field and words made from
them, so a rename of its tag or a change of its words leaves it untrusted; an applet's code changed that way shows no
code write in its versions it can name, so the card). An account mix-up (a code from another hub's sign-in taken as
Cloud's) is closed by Cloud naming itself on every return (RFC 9207 `iss`, cloud #462): the app refuses a return that
names another issuer, and one with none from a hub that says it names it (vault/oauth.ts). On Cloud
kind `person` goes only to Parachute's own web app; Cloud never names an account-page key with a UUID and kind `app`;
an OAuth client's key name is its client id; a key's kind never changes; Cloud refuses tag-scoped tokens (a tag-scoped
read of `/api/writers` answers an empty list, which reads as "unknown" here, so the card).

## What didn't change

The grant's key (`grantKey`, v3), what is enforced at runtime, the manifest format, the unlock for powerful approvals,
the settle time (on an embed's sheet, and since 12-01 on an applet's page too). Every grant made before still holds; no applet record needs changing.
