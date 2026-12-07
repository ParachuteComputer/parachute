# T-570: Keys when you need them

Aaron's three calls (12-02): the key appears when an applet needs it; pairing stays as it is (end to end, 6-digit
match, over the existing relay); recovery first (a plain backup step, a verified restore, and a fresh security review).

## Where things are today

- The key lives only on the native side (`src-tauri/src/key.rs`): made, pasted or paired in, kept in the Keychain /
  keyring / Android Keystore, and no command hands its secret to the web side. The web side sees the npub (`key_status`).
- Every app command is granted by `capabilities/app.json` to the main window's own origin (`"local": true`); build.rs
  fails when that list and `generate_handler!` differ. Applets run in sandboxed `srcdoc` frames with an opaque origin
  and no Tauri bridge (Android: `MainFrameOnly.kt`; desktop/iOS: the ACL refuses non-local origins). They reach the shell
  only through the postMessage router, whose modules are listed in `AppletScreen.tsx`; none of them touches `src/key/`.
- A device with no key meets keys on the very first screen (`KeyStart first`: "Or sign in with your Nostr key").
- An applet with a relay service or Techne opens with no key and fails later, inside the applet, with an error.
- Techne's 403 `access_denied` comes back to the applet as an error string; the person isn't shown what to do.

## A. The key, when an applet needs it

**Detect** (`src/key/needsKey.ts`, pure): an applet needs the key when its record declares Techne, a `nostr-relay`
service, or an http service signed with the key (`auth: "nip98"`, which `approve`/`join` require). Plain http and
token services don't.

**Show** (`AppletScreen.tsx`): in the app on a device (`keysHere()`), when the device has no key and the applet needs
one, the screen shows `KeyNeeded` in place of the Allow card and the frame:

> **«Rooms» needs your key** — It talks on Buzz as you, so it signs what it sends with a key kept on this device.
> [Make your key] · [Pair from another device] · ▸ Use an existing key (paste your recovery key)

- *Make your key*: `key_create`, then the backup step (B) right there; *I saved it* (or *Later*) returns to the applet,
  which goes on to its Allow card as before.
- *Pair from another device*: `/key/pair?back=<this applet>`; Pair returns there after the key arrives. `back` is
  only ever an in-app path (`/…`, never `//…`).
- *Use an existing key*: the recovery key pasted, `key_import`.
- While the key is read (`undefined`) the screen says *Opening…*; a key store that can't be read (`useKeyProblem`) is
  not "no key": the applet opens as today, and Settings → Your key says why.
- The web build (no device) is unchanged: its services already say they need the app.

**First run**: the key section of the first screen shrinks to one quiet line, *Already use a key? Sign in with it*
(→ `/key`). Cloud and *another Parachute* stay first. Nobody is offered a new key before an applet asks for one.

## B. Back up and recover

**Native** (`key.rs`): one new command, `key_backup(passcode?) -> String` (the `nsec1…` text), granted in app.json like
every other command (main window, the app's own origin), never through any router module.

- No key → `no_key`. Idle-locked → `locked`.
- Gate: in **the backup step right after *Make your key*** (`step: true`), a key made on this device in this run under
  10 minutes ago shows without asking (nobody else has ever held it). Settings' *Back up your key* never passes `step`,
  so it always asks, even within those 10 minutes. Any other time: this device's passcode when it keeps one,
  then the device unlock (`levels.gate` + `keyring.confirm`, never a grace: `routine = false`). Linux has no device
  unlock: there the confirmation is the native dialog the web side can't draw or answer (as for approvals).
- The text is built in a `Zeroizing` string; it is never logged; errors are fixed sentences that never echo input.

**Web** (`src/key/Backup.tsx`, `BackUp`): plain words, no "nsec" in prose.

1. *Your recovery key is the only way to get this key back if this device is lost. Keep it somewhere private, such as a
   password manager. Anyone who has it can act as you.*
2. *Show my recovery key* (with the passcode field when this device keeps one) → the value in a box, *Copy* and *Hide*.
   Hidden again after 2 minutes, and when the screen goes. Held only in React state while shown: never in storage,
   logs, the URL or an error.
3. Copy writes the clipboard and, 60 s later, clears it if it still holds the key, where the webview lets the clipboard
   be read back (many don't without a tap). So the screen promises nothing: *Other apps can read the clipboard. Once
   it's saved, copy something else over it.*
4. Optional check: *Type its last 6 characters* → *That's it* / *Not quite*.
5. *I saved it* (after creation; it is enabled once the key was shown) → done. *Later* stays possible: Settings →
   Your key keeps *Back up your key*, and says *Not backed up yet* (with its own *I saved it*) until it's done (2b below).
6. On Android the window is private (`FLAG_SECURE`: no screenshot, recording or app-switcher picture) only while the key
   shows (3b below): on before it is asked for, off on Hide, the 2 minutes, leaving the screen, or a refusal. Leaving
   the app hides the key; the window stays private until the app is back, so the switcher's picture never holds it.
   A key that comes back while the page is hidden (the device unlock may be its own screen, Android 10 and older, and
   answer before the app is in front) waits undrawn, the window private, and shows once the app is, for what is left
   of its 2 minutes, counted from when it came; past them it is dropped, never drawn, and the screen says *Two minutes
   passed, so it wasn't shown.*

**Settings → Your key**: the npub, *Not backed up yet* for a key made here and not yet saved (a mark in local storage
holding its npub, set by Make your key only; cleared by I saved it and by any other change of key, since a pasted or
paired key is already kept elsewhere), *Back up your key* (the same `BackUp`), *Remove from this device* (its words say to
back up first; "hubs" becomes "Parachutes").

**Recover**: *Use an existing key* / *Paste your recovery key* (`key_import`) on the key screen and in `KeyNeeded`. The
restored key is the same key: same npub (Rust test: backup text → parse → same public key; e2e: make → back up →
remove → paste → same npub).

## C. Techne's key step

When Techne's program sign-in is refused with 403 `access_denied` (the key isn't on the person's account or its switch
is off), `techneDeps` tells the screen (`notLinked`). Only the shell's own answer for a refused sign-in carries the
`x-parachute-door: program` header (services.rs `DOOR_HEADER`); no server's header passes (RESPONSE_HEADERS), so a
method's own 403, or an instance an applet names, can't raise the step. The screen shows `TechneKeyStep` over the applet:

1. *Copy your public key* (`Npub`).
2. *Open your Techne account* (`auth.pds.techne.town/me` for techne.computer; for another instance, its words alone), and
   under *Ways to sign in* add the key and turn on *Programs can sign in with this key*.
3. *Check again*: the shell asks Techne who you are (signed, its own token); when Techne says yes, the card goes and the
   applet starts again; when not, *Techne still says no…*.

The applet still gets its error, unchanged.

## D. Security checklist (for the reviewer)

| Flow | Invariant | Where checked |
|---|---|---|
| Make | Key generated natively, kept in OS secure storage; web sees npub only | key.rs `info_is_public_only` |
| Pair | E2E encrypted; 6-digit SAS both sides; relay sees ciphertext; pairing refused when a key is held | pairing.rs tests |
| Back up | `key_backup` only via app.json (main window, local origin); no router module exposes it; frames have no bridge | build.rs ACL, `keyBoundary.test.ts`, hostile.spec |
| Back up | Unlock (and passcode when set) except a fresh key made here <10 min ago; idle lock refuses | key.rs `backup_gate` tests, e2e |
| Back up | Secret never in storage/logs/URL/errors; hidden after 2 min; clipboard cleared after 60 s only where the webview lets it be read back (not promised on screen) | Backup.test.tsx |
| Recover | Import accepts recovery text; restores the same npub; errors never echo input | key.rs tests, e2e |
| Techne | Program sign-in signs kind 27237 natively; 403 shows the guide; no token reaches the applet | program.rs, service-techne e2e |
| Android | allowBackup off; data extraction excludes everything (secret is in Keystore anyway) | androidBackup.test.ts |

## Subtract

- The first screen's three-line key section goes (one quiet line remains).
- The "Advanced: paste a secret key" form becomes *Use an existing key* (recovery key), in one component shared by the
  key screen and `KeyNeeded`; the two `nsec` allowlist entries in vocabulary.test.ts go with it.
- techneDeps' long 403 sentence stays for the applet; the person reads the guided step instead.

## Decisions for Aaron (from the independent review, 12-07)

Aaron chose 1(a), 2(b) and 3(b) on 12-07 (T-570 follow-up): 2(b) shows its line in Settings only, since the key screen
doesn't show a key that is already here.

1. **The backup gate on Linux and Windows.** There's no device unlock there: without a passcode, the gate is a native
   Approve/Cancel dialog, so anyone at an unlocked desktop can show the recovery key in two clicks (approvals work the
   same way today). (a) Accept it, as approvals do. (b) On those platforms, require this device's passcode for backup
   and ask the person to set one. (c) Use the system's own prompt (polkit, Windows Hello).
2. **A key made and not backed up.** *Later* leaves no lasting reminder, and *Remove from this device* takes one
   confirm. (a) As is. (b) Keep a "not backed up yet" mark (public information) and show a line in Settings and on the
   key screen until it's done. (c) Also ask the unlock, or a typed confirmation, before removing a key never backed up.
3. **Screenshots and the Android app switcher while the recovery key shows.** No `FLAG_SECURE` today. (a) As is.
   (b) Secure only while the key shows: a small native call. (c) Secure for the whole app, which also blocks the
   person's own screenshots.
