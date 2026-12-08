# Parachute 0.9.0

The first public release: one app for your Parachute vaults and the applets that grow on them, for Android and the
Mac. Its version follows `parachute-core` 0.9, and it signs in to hubs on 0.8 or 0.9. It is still early: say what you
find in [issues](https://github.com/ParachuteComputer/parachute/issues).

## Downloads

| File | For |
|---|---|
| `Parachute_0.9.0_arm64.apk` | Android 8 or newer, 64-bit ARM. Open the file on the phone (allow installs from your browser or file manager), or follow it with Obtainium (below). |
| `Parachute_0.9.<build>_aarch64.dmg` | Macs with Apple Silicon, macOS 11 or newer. Signed with Parachute's Developer ID and notarised by Apple: open the dmg and drag Parachute to Applications ([docs/INSTALL-MAC.md](docs/INSTALL-MAC.md)). A Mac build's version ends in its build number, the commit count. |
| `Parachute_0.9.<build>_aarch64.app.tar.gz` | The same Mac app, without the dmg. |
| `SHA256SUMS` | Check a download: `shasum -a 256 -c SHA256SUMS --ignore-missing`. |

## Install and update on Android with Obtainium

[Obtainium](https://github.com/ImranR98/Obtainium) installs the app from this repository's releases and offers each new
one. In Obtainium, **Add App**, paste `https://github.com/ParachuteComputer/parachute`, and **Add**. No other settings.
It is signed with the same key as the builds testers had before, so it installs over any build older than it. Or download
`Parachute_0.9.0_arm64.apk` from this page and open it. For the betas too (pre-releases), turn on **Include prereleases**
in the app's settings in Obtainium.

## What works

- **Two applets come with the app: Vault and Capture.** They are Parachute's own: they run with no card and write
  nothing into a vault to be added. The app opens on Vault at your notes, with **Applets** and **Settings** beside it on
  the bar ([docs/SIMPLE.md](docs/SIMPLE.md)). *Changed:* the earlier built-in Notes, Journal, Home, Recorder and Connect
  applets are gone from the app, and so is the Parachute Simplified bundle; an old address of Notes, Journal or Home
  opens Vault, one of Recorder opens Capture, and their old pins leave the bar.
- **Vault**, Parachute's own viewer. Your notes as a notes app shows them: folders first, then the newest (what you
  captured in `Inbox/` among them, at the top as you save it), a search,
  **New note** (kept as you write, named by its first line), and **Edit** at a note's head to write in it, from where you were reading (a tap in the words only reads). Words your AI
  changed while you wrote are never written over: **Keep mine** or **Use theirs**. Follow a `[[link]]` to another note
  and Back brings you to the one you came from, where you were reading; a link to no note looks it, and says so when
  tapped. **Move or rename** a note from its foot. One step away: **Types and tables**
  (a type's records as a table: sort, filter, group, saved views; a record's fields, changed where they stand, its links
  both ways and its history), **Changes** (what changed, by whom, your AI by its key's name, each before and after;
  **Put it back** for one change or a writer's whole run) and **Sharing** (every person, AI, app and key that reaches a
  vault, each ended with one tap, and **Give an AI a key** to some of its types). What your AI writes appears while you
  look. Vault lists every vault you hold; one this device hasn't opened says *not opened here*, and a tap opens it
  ([docs/VAULT.md](docs/VAULT.md)).
- **Capture**, with no AI and no setup. Write a line or say it, and it lands in `Inbox/` as a note of its own, named by
  its first words; **Open**, under the box, goes straight to it. Chips under the box make one capture one of your vault's
  types (none on a vault with none), or put it in another folder; Capture's own **Settings** keep where captures land,
  which chips show, and a type or tag for every one, in the note `Settings/Capture`. A tap on a capture in its list opens
  it; its **Sort** (**Move to…**, **Make it a…**) sorts it by hand. Offline, it says so and keeps your words, and saves
  them when you are back. **Long recording** keeps what
  it hears on the device as it goes, as long as you like (only the storage limits it), with **Pause** and **Stop**; on an
  Android phone it goes on with the screen off. Stop sends it to `Recordings/` as one note with its words and one sound
  file. A recording cut off is recovered, and a send cut off goes on from where it stopped.
- **Connect an AI**, a screen of Settings (Settings → **Your AI**, `/connect`; also a row in an empty vault). It shows
  your Parachute's one address for an AI (`https://my.parachute.computer/mcp` on Parachute Cloud) with **Copy**, and the
  steps for Claude, ChatGPT and Gemini. Your AI asks for its vaults on your hub's own page. Each vault's own address is
  under **Just one vault**.
- **Applets.** An applet is one note in your vault (TSX, JSX or HTML) that any chat AI with the Parachute MCP can write
  ([docs/WRITE-AN-APPLET.md](docs/WRITE-AN-APPLET.md)). It runs sealed, only after you allow it on its card, and asks
  again when its code changes. A small kit (`parachute`) gives it record calls and parts to build a screen from; it
  writes a record's fields, types and tags too, so what it changes is what your AI reads back. An applet your own AI
  just made is on the bar by itself, marked **New**, until you pin it or say **Not now**.
- **Applets that talk to servers.** An applet can name its servers (a Nostr relay, an HTTP service, a server that takes
  a token); its card says each one and what the app signs there as you, and the app talks to them for it with your
  key, which the applet never holds ([docs/design/SERVICES.md](docs/design/SERVICES.md)). Applets like these live in
  your vaults, not in the app.
- **Applets hold only the vaults you tick.** An applet that reaches across vaults reaches your home vault until you tick
  more: on its card, in its menu (**Vaults it reaches**) or in Settings → Applets
  ([docs/ACCESS.md](docs/ACCESS.md#built-proposal-5-applets-hold-only-the-vaults-you-tick)). The pick is signed with your
  key, so every device of yours follows it and nothing without the key can widen it. Capture works in one vault of your
  own: Settings → Applets, *Capture · Parachute's applet / Works in: kitchen · Change*.
  - **Update every device.** A build from before 11-23 doesn't know picks. An applet with a card that you pick for on a
    new build asks again on an older one; allowing it again there drops it back to your home vault on every device
    until you pick again.
- **Sign in with your Nostr key.** Pair it from the Uni app or Buzz desktop (encrypted end to end; a 6-digit code to
  check), make a new one, or paste one. It stays in the Android Keystore or the Mac's Keychain, never in the web side.
- **Your Parachutes.** Sign in once per hub (0.8 or 0.9) with your key, a password, or Parachute Cloud's own page. It
  asks to read your home vault only; each other vault is an **Open** line in Settings → **Vaults**, and an applet asks
  your hub for its own vault (read, or change notes) when you allow it, and gives it back when you revoke it
  ([docs/design/SCOPES.md](docs/design/SCOPES.md)). The list of your Parachutes is kept in your home vault, so a new
  device finds them all. On the Mac a hub's sign-in opens in a window of its own, titled with its address, and no hub's
  page can use the app's commands, in that window or any other. When a vault's sign-in ends, every screen that shows it
  says so in the same words, with **Sign in again**: it opens that vault's row in Settings → **Vaults**, ready to sign in
  to it alone.
- **Other Parachutes.** Add an org's Parachute as someone else's; bring its applets into your own Parachute and put its
  components on a home applet of your own, each in its own sealed frame with its own card, seeing only what that card allows of
  their vault ([docs/OTHER-PARACHUTES.md](docs/OTHER-PARACHUTES.md)).
- **Your bundle and pins.** What the bar holds is your bundle, a record in your home vault (`Parachute/Bundles/<id>`),
  so your other devices follow it; with none chosen it is the starting layout (Vault, then **Applets** and
  **Settings**, which no record can take off). Every applet has **Pin** on its row in Applets and in its own top bar;
  **Pinned** when it is on the bar, and a tap takes it off. On a phone, **Applets** and **Settings** stay at the bar's
  edge however many are pinned. A bundle that doesn't load opens the starting layout, with a line that says so
  ([docs/NAVIGATION.md](docs/NAVIGATION.md#a-way-back)). A bundle chosen before 11-30 (Simplified or Everything) is
  still read until 2027-01-31.
- **One look.** The app and every applet follow one theme note in your home vault ([docs/THEME.md](docs/THEME.md)).
  Settings → **Look** picks the style (Paper, the default; Almanac; Book) for every device, and **This screen** picks
  Daylight, black on white, for an e-paper screen alone (a screen that says it is e-paper gets it by itself). An applet
  with no CSS of its own is drawn in the theme too, and an applet's own CSS wins over the kit's
  ([docs/THEME.md](docs/THEME.md#the-order-of-styles)). Make the screens around your notes your own with a frame note
  ([docs/CHANGE-YOUR-FRAME.md](docs/CHANGE-YOUR-FRAME.md)).
- **Links in.** `parachute://open?url=<a note's address>` opens a note. In an applet, a note's address
  (`https://<hub>/vault/<vault>/view/<id>`), a `<vault>:<ULID>` short form and a `[[wikilink]]` open the note in the
  app, through the kit ([docs/WRITE-AN-APPLET.md](docs/WRITE-AN-APPLET.md#links)).

## What doesn't yet

- **Stores and updates.** The Android APK (with Obtainium, above) and the signed, notarised Mac dmg are here. Google
  Play and a public iPhone TestFlight, then the App Store, are next. The APK is signed with Parachute's own key (not
  Play's). The Mac app from 0.9.0 doesn't update itself: download the next release once. From 0.9.1 a release's Mac
  app updates itself in place to each later release, and a beta's to each newer beta (docs/INSTALL-MAC.md).
- **Other platforms.** No iPhone, iPad, Windows or Linux download (iPhone and iPad builds are on TestFlight, for
  internal testers only). Linux builds from source (`npm run tauri build`); Windows is untested.
- **Key sign-in everywhere.** A hub needs the key door (`parachute-core` 0.8 and later). Parachute Cloud signs you in on
  its own page for now. A hub's owner has to link your key to your account first.
- **Scanning on a Mac.** The Mac has no QR scan for pairing: copy the pairing link and paste it.
- **Moving to a new phone.** Nothing of the app is in Android's backup or a phone-to-phone transfer (your sign-ins,
  drafts and passcode stay on the device they were made on). On a new or restored phone, pair your key and sign in again.
- **Crash reports.** None are sent. If the app misbehaves, tell us what you did.
