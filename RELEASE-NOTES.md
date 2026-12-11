# Parachute 0.9.1

The app on Linux, writes that wait out a lost connection, and a beta channel. One app for your Parachute vaults and the
applets that grow on them, now for Android, the Mac and Linux. Its version follows `parachute-core` 0.9, and it signs in
to hubs on 0.8 or 0.9. It is still early: say what you find in
[issues](https://github.com/ParachuteComputer/parachute/issues).

The betas come first: `0.9.1-beta.1`, `-beta.2` and so on are pre-releases, then `0.9.1` itself. Below, `<version>` is
the release's own (`0.9.1-beta.1` for the first beta).

## Downloads

| File | For |
|---|---|
| `Parachute_<version>_arm64.apk` | Android 8 or newer, 64-bit ARM. Open the file on the phone (allow installs from your browser or file manager), or follow it with Obtainium (below). |
| `Parachute_<version>_aarch64.dmg` | Macs with Apple Silicon, macOS 11 or newer. Signed with Parachute's Developer ID and notarised by Apple: open the dmg and drag Parachute to Applications ([docs/INSTALL-MAC.md](docs/INSTALL-MAC.md)). |
| `Parachute_<version>_aarch64.app.tar.gz` | The same Mac app, without the dmg: what an installed Mac app updates itself from. |
| `Parachute_<version>_amd64.AppImage` | Any Linux on 64-bit Intel or AMD with a desktop. Install it for you alone with `scripts/install-linux.sh` (below); it updates itself. |
| `Parachute_<version>_amd64.deb` | Ubuntu 22.04+ and Debian 12+: `sudo apt install ./Parachute_<version>_amd64.deb`. Updated by hand. |
| `PKGBUILD` | Omarchy and Arch: the `parachute-bin` package, made from this release's `.deb` with its checksum filled in. `makepkg -si` beside it. Updated by hand. |
| `SHA256SUMS` | Check a download: `shasum -a 256 -c SHA256SUMS --ignore-missing` (`sha256sum -c` on Linux). |
| `latest.json` | The update feed the Mac app and the AppImage read. Nothing to download by hand. |
| `….app.tar.gz.sig`, `….AppImage.sig` | The signatures on the Mac's and the AppImage's updates, which the app checks. Nothing to download by hand. |

## Install and update

**Android, with Obtainium.** [Obtainium](https://github.com/ImranR98/Obtainium) installs the app from this repository's
releases and offers each new one. In Obtainium, **Add App**, paste `https://github.com/ParachuteComputer/parachute`, and
**Add**. For the betas, turn on **Include prereleases** in the app's settings in Obtainium; off (the default), it keeps
to regular releases. It installs over any build older than it. Or download the APK from this page and open it.

**Mac.** Install the dmg once. From 0.9.1 the app updates itself in place: a regular release's to each later regular
release, a beta's to each newer beta. The Mac app from 0.9.0 doesn't update itself: download this one once.

**Linux** ([docs/INSTALL-LINUX.md](docs/INSTALL-LINUX.md)). Anywhere, the AppImage, for you alone, with the newest
install script:

```sh
curl -fLO https://raw.githubusercontent.com/ParachuteComputer/parachute/next/scripts/install-linux.sh
less install-linux.sh
bash install-linux.sh --prerelease       # the newest release, a beta included (without the flag: the newest regular one)
```

On Omarchy and Arch, download this release's `PKGBUILD` into an empty folder and run `makepkg -si` there: it downloads
the `.deb`, checks it and installs `parachute-bin`. The program is `parachute-app`.

## New since 0.9.0

- **Linux.** An AppImage that updates itself, a `.deb`, and an Arch package for Omarchy. Every code change builds them
  on Linux: the AppImage is started and driven, the `.deb` installed and started, the Arch package installed on Arch.
  `parachute://` links reach the running app.
- **Beta channel.** Tags like `v0.9.1-beta.1` make pre-releases: Obtainium takes them with **Include prereleases**, a
  beta's Mac app and `install-linux.sh --prerelease` follow the betas.
- **Offline.** A vault read the device has seen before still shows offline, with a quiet line saying when it was read.
  Capture's words, recordings and files, and the note editor's changes are kept on the device and sent when the vault
  can be reached, in order, once (*Waiting to send* shows what is still held). If someone changed the note meanwhile,
  yours is saved beside it as an offline copy, to compare. An applet you allowed keeps running offline, and an applet
  can keep its own writes the same way (`vault.queue`, [docs/WRITE-AN-APPLET.md](docs/WRITE-AN-APPLET.md#writing-offline)).
- **Applets.** An edited applet keeps running the release you allowed, under a quiet line, until you allow the change.
  An applet's list of a folder no longer stops at 500 notes. An applet can open another at a place (a room, an event, a
  record), and its card says which methods an HTTP service may be called with. The applet guide describes the record
  shape of `parachute-core` schema 34.
- **Keys when you need them.** Make your key in place when something needs it, back it up and recover it in plain
  steps; Settings says *Not backed up yet* until you have. **Pair another device** (Settings → You) sends your key to a
  new device after this one's unlock.
- **Capture modes.** Pick where a capture goes before you write, while, or after, one note each.
- **Vault.** CSV, YAML and JSON records read as what they are, and save only when they parse. A shared vault says who
  made each note, with a **Made by** filter; guests land on the vault shared with them; your name on Parachute Cloud is
  kept on your account (Settings → Your account).
- **Newer hubs.** The app reads both shapes of Parachute's own records (`parachute-core` schema 34 and before) and links
  written as `[[path|title]]`.
- **Screens.** Android shows Parachute's own icon (adaptive, with a monochrome layer). Applets fill the Daylight's screen
  again, fit screens with safe-area insets, and keep their room with the keyboard up. The theme's looks are **Paper**
  and **Ink**.
- **Privacy.** Voice notes, like pictures, can be sent without their hidden metadata (`services.cleanImage`).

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
  which chips show, and a type or tag for every one, in the note `Parachute/Settings/Capture`. A tap on a capture in its list opens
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
  **Settings**, which no record can take off). Every applet has **Pin** on its row in Applets (**Pinned** when it is on
  the bar, and a tap takes it off) and in its own ⋯ menu. On a phone, **Applets** and **Settings** stay at the bar's
  edge however many are pinned. A bundle that doesn't load opens the starting layout, with a line that says so
  ([docs/NAVIGATION.md](docs/NAVIGATION.md#a-way-back)). A bundle chosen before 11-30 (Simplified or Everything) is
  still read until 2027-01-31.
- **One look.** The app and every applet follow one theme note in your home vault ([docs/THEME.md](docs/THEME.md)).
  Settings → **Look** picks the look (Paper, the default, or Ink) for every device, and **This screen** picks
  Daylight, black on white, for an e-paper screen alone (a screen that says it is e-paper gets it by itself). An applet
  with no CSS of its own is drawn in the theme too, and an applet's own CSS wins over the kit's
  ([docs/THEME.md](docs/THEME.md#the-order-of-styles)). Make the screens around your notes your own with a frame note
  ([docs/CHANGE-YOUR-FRAME.md](docs/CHANGE-YOUR-FRAME.md)).
- **Links in.** `parachute://open?url=<a note's address>` opens a note. In an applet, a note's address
  (`https://<hub>/vault/<vault>/view/<id>`), a `<vault>:<ULID>` short form and a `[[wikilink]]` open the note in the
  app, through the kit ([docs/WRITE-AN-APPLET.md](docs/WRITE-AN-APPLET.md#links)).

## What doesn't yet

- **Stores and updates.** The Android APK (with Obtainium, above), the signed, notarised Mac dmg and the Linux
  builds are here. Google Play and a public iPhone TestFlight, then the App Store, are next. The APK is signed with
  Parachute's own key (not Play's). The `.deb` and the Arch package don't update themselves, and the Arch package isn't
  in the AUR yet.
- **Other platforms.** No iPhone, iPad, Windows or ARM Linux download (iPhone and iPad builds are on TestFlight, for
  internal testers only). Windows is untested.
- **Key sign-in everywhere.** A hub needs the key door (`parachute-core` 0.8 and later). Parachute Cloud signs you in on
  its own page for now. A hub's owner has to link your key to your account first.
- **Scanning on a Mac.** The Mac has no QR scan for pairing: copy the pairing link and paste it.
- **Moving to a new phone.** Nothing of the app is in Android's backup or a phone-to-phone transfer (your sign-ins,
  drafts and passcode stay on the device they were made on). On a new or restored phone, pair your key and sign in again.
- **Crash reports.** None are sent. If the app misbehaves, tell us what you did.
