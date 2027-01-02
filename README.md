# Parachute

One app for your vaults and the applets that grow on them. Early: version 0.9.1
([what works and what doesn't](RELEASE-NOTES.md)).

## Install and sign in

You need a Parachute (a hub of your own, an org's, or Parachute Cloud). On Parachute Cloud that is all: on the first
screen, **Start with Parachute Cloud** (your email, then the code it mails you; no key; new to Cloud, it makes your
account and you name your first vault), and the app opens on your notes ([docs/SIMPLE.md](docs/SIMPLE.md)). On a hub of your own, or an org's, sign in with its own sign-in (on the first
screen, **Your notes on another Parachute?** → **Sign in with its address**, then step 4), or with a Nostr key:

1. **Get the app** from the [releases page](https://github.com/ParachuteComputer/parachute/releases):
   - **Android** (8 or newer, 64-bit ARM): download the `.apk` on the phone and open it, or add
     `https://github.com/ParachuteComputer/parachute` in [Obtainium](https://github.com/ImranR98/Obtainium), which
     installs it and offers each new release (with **Include prereleases** on, each beta too:
     [docs/STORES.md](docs/STORES.md#the-beta-channel-t-630)).
   - **Mac** (Apple Silicon): the `.dmg`, signed and notarised: open it and drag Parachute to Applications
     ([docs/INSTALL-MAC.md](docs/INSTALL-MAC.md)). The newest build of `next` is in the
     [Mac workflow's](https://github.com/ParachuteComputer/parachute/actions/workflows/mac.yml) artifacts.
   - **Linux** (x86_64): on Omarchy and Arch the release's `PKGBUILD` (`makepkg -si`), on Ubuntu and Debian the `.deb`,
     anywhere the AppImage with `scripts/install-linux.sh` ([docs/INSTALL-LINUX.md](docs/INSTALL-LINUX.md)). The newest
     build of `next` is in the [Linux workflow's](https://github.com/ParachuteComputer/parachute/actions/workflows/linux.yml)
     artifacts.
   - **iPhone and iPad** (iOS 16 or newer): through TestFlight (internal testers on Aaron's App Store Connect team for now)
     ([docs/STORES.md](docs/STORES.md#iphone)).
2. **Your key.** On the first screen, **Bring your key** (at its foot), then **Make your key** and back it up. If your key is already in the Uni app or
   [Buzz](https://github.com/unforcedagi/buzz) desktop, choose **Pair from another device** instead: on
   that device, Settings → **Pair a device** (in Buzz, **Pair mobile device**); here, scan its QR code (a phone) or
   paste its `nostrpair://` link (Mac); check the 6-digit codes match.
3. **Your hub knows your key.** The hub's owner links it once: `parachute auth link-pubkey --user <name> <npub>`. The
   app shows your `npub1…`.
4. **Your Parachute.** Type its address (`your-hub.example`), say whose it is (**Mine**), press **Sign in with your key**,
   and press **Approve** once on the hub's page: it lets Parachute read your home vault. Each other vault you can reach
   there is a line to open, and an applet asks the hub for its own vault when you allow it
   ([docs/design/SCOPES.md](docs/design/SCOPES.md)); you never type a vault's address. If you run the hub, Parachute
   first asks which of its vaults are yours (all ticked) and which is home. **Use Parachute Cloud instead** and
   **Other ways to sign in** use the hub's own sign-in (an emailed link, a password); the hub then asks twice: to show
   Parachute your vaults, then to read your home.
5. **More Parachutes** (an org's, a friend's): **Add a Parachute** in Settings, the same way, as
   **Someone else's**. Each one you add is listed in your home vault, so another device you sign in on finds them all,
   each a tap from signed in.

**For agents:** an applet is one note your agent writes with the Parachute MCP; see
[docs/WRITE-AN-APPLET.md](docs/WRITE-AN-APPLET.md). Building from source is under [Build](#build).

## What it does

- **Your key.** You sign in with your Nostr key. Pair it from a device that has it (the Uni app or Buzz desktop sends it
  over the Buzz pairing relay, encrypted end to end), make a new one, or paste your recovery key. It stays in the app's
  native side, in the platform's secure storage. Someone who signs in by email meets keys only when an applet that talks
  on Buzz or Techne first needs one: it offers to make the key right there. **Back up your key** (Settings → You) shows
  the recovery key after the device unlock; **Pair another device** there sends the key to a new phone or computer the
  same way (a QR code, a 6-digit code on both, then the device unlock), without the key ever reaching the screen.
- **The starting layout.** For a person whose notes are on Parachute Cloud: their notes across the vaults they've opened
  (find, read, edit, write), Capture (a line or a voice note into Inbox/, and long recordings into Recordings/) and Vault
  (each vault's types, a type's records as a table, a record's fields, links and history, and what changed, by whom, with
  Put it back): Parachute's own two applets, which come with the app and ask nothing. Connect an AI (the hub's one address for your vaults, `<hub>/mcp`, steps for Claude, ChatGPT and Gemini, each vault's own address for one vault only, and what to ask it for: an applet) is a plain screen of the app ([docs/design/PARACHUTE-SOURCE.md](docs/design/PARACHUTE-SOURCE.md)). Vault is on the bar, with Applets (every applet, each with Pin and Make it mine) and Settings beside it; nobody is given another bundle at sign-in ([docs/SIMPLE.md](docs/SIMPLE.md)).
- **Your Parachutes.** Sign in once per hub, with your key or another way the hub offers (a password, or Cloud's own
  sign-in). The sign-in reads and writes your home vault only; each other vault you can reach there is one tap away in
  Settings, under its Parachute, and an applet asks your hub for its vault when you allow it
  ([docs/design/SCOPES.md](docs/design/SCOPES.md)). The list of your Parachutes lives in your home vault
  ([docs/design/ONE-SIGN-IN.md](docs/design/ONE-SIGN-IN.md)). Browse, search and read notes.
- **Applets.** An applet is one note in your vault: its metadata is the manifest (what it may read and write, which
  kinds of note it opens), its content is the code: one TSX or JSX module, or an HTML page. Any chat AI with the
  Parachute MCP can make one by writing that note: see [docs/WRITE-AN-APPLET.md](docs/WRITE-AN-APPLET.md). It runs
  sealed, only after you allow it, and changed code asks again (on Parachute Cloud an Allow carries to your other devices).
  An applet's folder may hold applets of its own, listed under it ([docs/SUB-APPLETS.md](docs/SUB-APPLETS.md)).
- **The kit and the look.** An applet imports `parachute`: the data calls (in record words), and a few parts to build a
  screen from (a rich note, a tally of days, a list, a card, a field, an empty state). The whole app and every applet
  follow one theme note in your home vault ([docs/THEME.md](docs/THEME.md)); with none, the built-in one.
- **Other Parachutes.** Add an org's Parachute (or a friend's) with the same key, as someone else's: the list and Settings
  mark its vaults.
  Bring its applets into your own Parachute, and put its components on your home, each in its own sealed frame with
  its own card, seeing only what that card allows of their vault and nothing of yours. From a vault you trust, import
  a component into your own code instead. See [docs/OTHER-PARACHUTES.md](docs/OTHER-PARACHUTES.md) and the trust
  model, [docs/design/EMBED.md](docs/design/EMBED.md).
- **Open with.** A note's type is its tag. Tap a note and it opens in the applet that claims its type, or in the plain
  vault view, which opens anything. When two applets claim a type, Parachute asks once. Your choices stay on your device.
- **Servers, through the app.** An applet can name the servers it talks to (a Nostr relay, an HTTP service, one that takes
  a token or has its own sign-in page); its card says each one and what the app will sign there as you. The app talks to them for it and signs
  with your key, which the applet never holds ([docs/design/SERVICES.md](docs/design/SERVICES.md)). `scripts/install-applets.ts` puts
  applets from `applets/` into a vault and lays out the bar around them.
- **Techne, one permission at a time.** An applet can act on Techne as you with your key: it reads on its card, and
  asks you the first time it would post or follow; you can take each back in Settings
  ([docs/design/TECHNE.md](docs/design/TECHNE.md)).

It runs on Android and desktop (Tauri 2); releases are built for Android, Apple Silicon Macs, and Linux (x86_64)
([.github/workflows/release.yml](.github/workflows/release.yml), [docs/LAUNCH.md](docs/LAUNCH.md) for what a public
launch still needs). The web build is what the tests drive.

## Build

Needs Node 22+.

```sh
npm ci
npm run dev          # the web build at http://localhost:1420 (the frame's bundle is built once at start: restart after changing src/frame)
PARACHUTE_SANDBOX_ORIGIN=http://127.0.0.1:1421 npm run dev   # the same, its frames through the sandbox proxy (docs/HOSTING.md)
npm run tauri dev    # the app itself on that dev server, its frames through the sandbox proxy on 127.0.0.1:1421 (or PARACHUTE_SANDBOX_ORIGIN)
node scripts/sandbox-smoke.mjs built   # the sandbox proxy in this machine's real webview (docs/design/PR4-PLATFORM-CHECKS.md)
npm run typecheck
npm test             # unit tests (vitest)
npm run e2e          # Playwright on the web build, against a real hub (see below)
npx playwright test -c playwright.bench.config.ts   # the applet bench: every shipped applet × 3 looks × 3 screens × 3 vaults, no hub
npx playwright test -c playwright.sandbox.config.ts   # applets and the self-test through the sandbox proxy, in Chromium, no hub
npm run bench -- path/to/applet.tsx [--json]        # one applet file through the same matrix (docs/BENCH.md)
```

`npm run e2e` starts a throwaway Parachute hub (`parachute-core` from `@openparachute/core`, which runs on Bun 1.4+) in
a temp folder on a loopback port, seeds a vault from `e2e/fixtures`, and removes it after. Point `PARACHUTE_CORE` at
the binary if it isn't on your `PATH`. Specs take `test` from `e2e/test.ts`, not `@playwright/test`: it writes each
refreshed sign-in back to the saved state the next spec starts from, as a device keeps its own (the hub ends a sign-in whose
spent refresh token comes back). `e2e/expiry.spec.ts` moves the hub's clock past the access token's lifetime to check it.

## How it fits together

Two layers. The **shell** (`src/shell/`, started from `src/main.tsx`) is small and fixed: it holds the key, the sign-ins
and their tokens, the applets' grants and their card, the self-test, and the screens that use them (adding a vault, an applet's
screen, Settings, a link from outside). The **frame** (`src/frame/`: the list of applets, a vault, a note, open-with and its
sheet) is its own bundle (the `virtual:frame-kit` Vite plugin) that the shell runs in a sealed frame (on Tauri,
and on a web build told of a sandbox origin, loaded through the sandbox proxy in `sandbox/` once its self-test passes, and on that web build never any other way;
otherwise a srcdoc iframe) with
`sandbox="allow-scripts"`, an opaque origin, no network and no storage of its own. It reaches the shell only through one
typed message interface, `src/bridge/protocol.ts`, which reads vaults (never a token), lists applets with their status,
keeps the person's "Always" choices and moves the person between addresses. Nothing in it grants: Allow is the shell's
own button. A tap counts only when the shell sees the person's live user activation. The frame exists only while one of
its addresses is shown (a shell screen removes it), and it asks at most a few hundred things in ten seconds. Its CSP
lets a note's pictures load only from inside the note (data:), not from the web; links out (web, mail, phone) open
through the shell, during a tap. A tap counts for the frame only while the frame has the focus.

**The frame can come from the home vault.** The built-in frame is itself one TSX module (`src/frame/default-frame.tsx`)
that the shell transpiles and runs like any other. A note tagged `parachute-frame` in the person's home vault (Settings
picks it; by default the first vault signed in to) runs in its place once the self-test has passed and the person
allowed that exact code on the frame's card. Changed code asks again, the last allowed copy runs offline, and a frame
that stops gives way to the built-in one. "Make this mine" copies the built-in frame into the vault (copy-on-write); a
newer built-in frame is then offered in Settings, never written over theirs. See
[docs/CHANGE-YOUR-FRAME.md](docs/CHANGE-YOUR-FRAME.md) and `src/shell/frameSource.ts`.

**Moving around** is one model ([docs/NAVIGATION.md](docs/NAVIGATION.md)): the open bundle's home applet first, a bar at the
foot for its pins (then Applets, the list of the app's applets, and last Settings, on every screen), Back to where you came from, a note in its applet. The bar is the
shell's (`src/shell/BottomBar.tsx`), drawn under the frame and under applets; what is on it is the open bundle's record (or the
settings note) in the home vault (`src/shell/homeSettings.ts`), which the person's agent can write. Open on start (`src/shell/start.ts`) runs
an applet by itself only when this device holds both its Allow and the person's choice of it as home.

- `src/vault/`: signing in (OAuth with PKCE and dynamic registration, one sign-in per vault), the vaults this device
  holds, the client.
- `src/key/` and `src-tauri/src/{key,pairing,door}.rs`: the person's Nostr key. The secret reaches the web side only as
  the recovery key the person asks to see (`key_backup`, after the device unlock; DESIGN-t570.md), never an applet:
  Rust keeps it (Android Keystore through `KeyPlugin.kt`, the desktop keyring), receives it by pairing (NIP-AB, the
  receiving side of what the Uni app and Buzz desktop send, on buzz-core), and signs the hub's key door
  (`/api/auth/nostr/challenge` and `/verify`, the same on hub 0.8 and 0.9). The door starts a hub session, which the
  shell puts in the webview; the hub's usual authorize page then gives the vault token, so a key sign-in and a password
  sign-in hold a vault the same way. A hub without the door (Cloud today) is signed in to on its own page.
- `src/applet/`: an applet as Parachute reads it. The manifest (`metadata.applet`, contract 2) is read exactly as the Uni
  app reads it, so one HTML applet note runs in both (the Uni app doesn't run TSX); what it opens goes beside it in `metadata.opens`. Its code (`code.ts`):
  the note's extension says html, tsx or jsx; TSX/JSX is transpiled in the app with sucrase (small, pure JS, offline),
  cached against the code's hash, and run with React provided as an import. The sealed frame,
  its kit (`window.uni`, also `window.parachute`), the grant card and the sandbox self-test, which runs by itself and
  decides whether applets run here at all (sealed on desktop, approved code only on Android).
- `src/open/`: open with. The rule (`resolve.ts`, used by the frame); the defaults kept on this device and the tap marks,
  so an applet starts only on a person's tap (the shell's). The note's route, the sheet and long-press are the frame's.
- `src/services/` and `src-tauri/src/services.rs`: the broker for an applet's servers. The web side holds the policy and
  the relay connections; the native side signs, seals and sends, checking each call again (only the kinds the applet declared, never one on
  its deny list, never a Parachute hub) and writing down what it signed.
- `src-tauri/src/notify.rs`, `PushService.kt` and `services/push-gateway/`: notifications while the app is closed
  (Android). An applet's push gateway watches the relay with its own key and sends a sealed push (no words) through the
  phone's UnifiedPush distributor (ntfy from F-Droid); the shell signs only the gateway registration. Without a
  distributor (a de-Googled phone with nothing installed), `NotifyService.kt` keeps its own relay connection (on unless
  turned off in Settings; idle while push serves everything).
- `services/carddav/`: the vault's `People/` on a phone, as one CardDAV address book (DAVx5), read-write, with only card
  facts crossing; the vault stays the only copy.
- `src/links/`: links in, `parachute://open?url=<a note's web address>`; note links, the one parser and builder
  (`note.ts`) and what the shell opens for one (`resolve.ts`). The kit draws them (`src/kit/links.tsx`).

An applet's note, as an example:

```yaml
tags: [applet]
metadata:
  applet: { contract: 2, id: recipes, name: Recipes, access: [{ vault: here, allow: [{ path: Recipes/, verbs: [read, create, update] }] }] }
  opens: [{ type: recipe, path: Recipes/ }]   # recipe notes under Recipes/ open in it
```

## The shell (Android and desktop)

Tauri 2, pinned to Tauri 2.12 and wry 0.57.4: the Android webview files in
`src-tauri/gen/android/app/src/main/java/computer/parachute/app/` (`RustWebView.kt`, `Ipc.kt`, `MainFrameOnly.kt`) are
copies of wry's templates that keep the bridge to native code out of applet frames and remote pages, and
`src-tauri/build.rs` refuses an Android build on any other wry.

```sh
npm run tauri dev                       # desktop, against the dev server
scripts/android-build.sh                # release APK for arm64, signed with the play-test key
scripts/android-build.sh --debug --target x86_64   # a debug build for the emulator
scripts/android-build.sh --play         # the Google Play bundle (.aab): no in-app update, signed with the upload key
```

The Android build needs `ANDROID_HOME`, `NDK_HOME` and Java 17, and a signing key described in
`~/.config/parachute-playtest/keystore.properties` (or `PARACHUTE_KEYSTORE_PROPERTIES`): `storeFile`, `storePassword`,
`keyAlias`, `keyPassword`. The script checks the APK's signature against it. The Play bundle's upload key is described
the same way in `~/.config/parachute-play-upload/keystore.properties` ([docs/STORES.md](docs/STORES.md)). Keys never go
in the repo.

**Signing in from the shell.** The app registers on a hub as "Parachute" with the redirect
`http://127.0.0.1:47219/oauth/callback`. A hub keeps that name for redirects only the person's own device can receive,
and loopback is one. Nothing listens on that port: the shell catches the navigation in its own webview and hands the
code to the app (`src-tauri/src/lib.rs`, `signin_return`). On desktop the app opens a hub's pages (its sign-in, its consent) in a
window of their own, titled with the page's address (`src/vault/hubPage.ts`, `src-tauri/src/hubwindow.rs`).

**The app's commands answer the app's own pages only.** `src-tauri/build.rs` reads the commands from `generate_handler!`
in `src-tauri/src/lib.rs` into Tauri's app manifest, and `src-tauri/capabilities/app.json` grants each to the main
window's own origin (`"local": true`), nothing else: a hub's page, or anything it links to, is refused before a command
runs. The build fails when the two lists differ, so a new command is granted on purpose. Proof:
`cargo test --lib only_the_apps_own_pages_reach_its_commands` (Tauri's ACL with the compiled capabilities), and
`node scripts/desktop-ipc.mjs <debug binary>` (a hub page in the hub's window and in the app's, in the real Linux webview; needs a display:
`xvfb-run`, or `GDK_BACKEND=broadway` with `broadwayd`).

**On Linux the window comes back when WebKit's web process crashes** (`src-tauri/src/recovery.rs`): it reloads where it
was with a short notice, three times in two minutes at most, then shows a plain page with **Reload**. Proof:
`node scripts/desktop-recovery.mjs <debug binary>` kills the web process of a real shell (same display as above).

## Licence

AGPL-3.0-only. See [LICENSE](LICENSE).
