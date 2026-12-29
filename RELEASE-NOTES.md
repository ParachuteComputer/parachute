# Parachute 0.9.1

Parachute comes to Linux, adds Setups and grouped applets, an Inbox with notifications, an optional Parachute PIN with
per-device **Confirm with**, a unified Attach sheet with metadata stripping and larger media, and a Light and Dark craft
pass alongside offline reliability fixes. One app for your Parachute vaults and the applets that grow on them, now for
Android, the Mac and Linux. Its version follows `parachute-core` 0.9, and it signs in to hubs on 0.8 or 0.9. It is still
early: say what you find in [issues](https://github.com/ParachuteComputer/parachute/issues).

## Downloads

| File | For |
|---|---|
| `Parachute_0.9.1_arm64.apk` | Android 8 or newer, 64-bit ARM. Open the file on the phone (allow installs from your browser or file manager), or follow it with Obtainium (below). |
| `Parachute_0.9.1_aarch64.dmg` | Macs with Apple Silicon, macOS 11 or newer. Signed with Parachute's Developer ID and notarised by Apple: open the dmg and drag Parachute to Applications ([docs/INSTALL-MAC.md](docs/INSTALL-MAC.md)). |
| `Parachute_0.9.1_aarch64.app.tar.gz` | The same Mac app, without the dmg: what an installed Mac app updates itself from. |
| `Parachute_0.9.1_amd64.AppImage` | Any Linux on 64-bit Intel or AMD with a desktop. Install it for you alone with `scripts/install-linux.sh` (below); it updates itself. |
| `Parachute_0.9.1_amd64.deb` | Ubuntu 22.04+ and Debian 12+: `sudo apt install ./Parachute_0.9.1_amd64.deb`. Updated by hand. |
| `PKGBUILD` | Omarchy and Arch: the `parachute-bin` package, made from this release's `.deb` with its checksum filled in. `makepkg -si` beside it. Updated by hand. |
| `parachute-bin-0.9.1-1-x86_64.pkg.tar.zst`, `parachute.db`, `parachute.files` | The same Arch package, already built, and its pacman db. Not signed yet; use the `PKGBUILD` ([packaging/arch](packaging/arch/README.md)). |
| `SHA256SUMS` | Check a download: `shasum -a 256 -c SHA256SUMS --ignore-missing` (`sha256sum -c --ignore-missing SHA256SUMS` on Linux). |
| `latest.json` | The update feed the Mac app and the AppImage read. Nothing to download by hand. |
| `….app.tar.gz.sig`, `….AppImage.sig` | The signatures on the Mac's and the AppImage's updates, which the app checks. Nothing to download by hand. |

## Install and update

**Android, with Obtainium.** [Obtainium](https://github.com/ImranR98/Obtainium) installs the app from this repository's
releases and offers each new one. In Obtainium, **Add App**, paste `https://github.com/ParachuteComputer/parachute`, and
**Add**. Leave **Include prereleases** off (the default) to follow regular releases; turn it on only for future betas.
Or download `Parachute_0.9.1_arm64.apk` from this page and open it.

**Mac.** Open `Parachute_0.9.1_aarch64.dmg` and drag Parachute to Applications ([docs/INSTALL-MAC.md](docs/INSTALL-MAC.md)).
From `0.9.1`, regular Mac releases update themselves in place to later regular releases.

**Linux** ([docs/INSTALL-LINUX.md](docs/INSTALL-LINUX.md)). Anywhere, the AppImage, for you alone, with the install
script:

```sh
curl -fLO https://raw.githubusercontent.com/ParachuteComputer/parachute/main/scripts/install-linux.sh
less install-linux.sh
bash install-linux.sh                    # the newest regular release (add --prerelease for future betas)
```

On Ubuntu 22.04+ and Debian 12+, install `Parachute_0.9.1_amd64.deb` with `sudo apt install ./Parachute_0.9.1_amd64.deb`.
On Omarchy and Arch, download this release's `PKGBUILD` into an empty folder and run `makepkg -si` there: it downloads
the `.deb`, checks it and installs `parachute-bin`. The program is `parachute-app`.

### Updating from `v0.9.1-beta.1` (and `0.9.0`)

- **Mac and Linux AppImage testers on `v0.9.1-beta.1`:** beta builds watch pre-releases only (`-beta.*` and `-rc.*`),
  so they won't auto-update to regular `0.9.1`. Download and install `Parachute_0.9.1_aarch64.dmg` (Mac) or run
  `bash install-linux.sh` (Linux AppImage) once to return to the stable update channel.
- **Mac users on `0.9.0`:** the `0.9.0` Mac app doesn't update itself. Download and install
  `Parachute_0.9.1_aarch64.dmg` once.
- **Android:** `Parachute_0.9.1_arm64.apk` installs cleanly over both `v0.9.1-beta.1` and `0.9.0`. In Obtainium, turn off
  **Include prereleases** to follow regular releases.
- **Linux `.deb` and Arch (`PKGBUILD`):** updated by hand from each release.

## New since 0.9.0

- **Linux desktop (x86_64).** An AppImage that updates itself, a `.deb` for Ubuntu 22.04+ and Debian 12+, and an Arch
  package (`PKGBUILD` / `parachute-bin`) for Omarchy and Arch. Every code change builds and starts them on Linux: the
  AppImage is started and driven, the `.deb` installed and started, and the Arch package installed on Arch.
  `parachute://` links reach the running app, and the AppImage restarts into updates without replaying its starting link.
- **Setups & grouped applets.** Your bar and layout now live in `Parachute/Setups/<id>` (older `Parachute/Bundles/<id>`
  and `Parachute/Apps/<id>` records are still read, and hubs that don't yet declare `parachute/setup` fall back to
  `parachute/bundle`). Organize any applets from any vault into your own groups (up to 16 groups of 50) on the Applets
  screen and in **Settings → Your setup**, and pin groups to the bar.
- **Applet Kit v2 & hub safety.** New Kit v2 parts (`Icon`, `StatGrid`, `Switch`, `ChipGroup`, `Split`, `Mark`,
  `MarkdownView`, secret `Field` with Show/Hide, plus `Attachments`, `Gallery`, `Player`, and `Attach`), fixes across
  `List`, `Fields`, `Search`, `Tag`, and `Days`, and 44px touch targets on phones. Applets can save larger field shapes
  (lists up to 400 plain values or 200 flat objects), roll up folders (`vault.aggregate`), link records, list past 500
  notes, open another applet at a place, declare HTTP methods, nest sub-applets and embeds, import components two levels
  deep, load lighter frames (only the font faces their look uses), and write run reports to `Parachute/Reports/<applet id>`.
  An edited applet keeps running the version you allowed until you approve the change, and the review card shows its
  change note and code diff. On hubs that require vault admin for applets, **Make it mine** and **Add to home** ask for
  temporary admin. Declared applets can create NIP-29 rooms, add members, and change room details (kinds `9007`, `9000`,
  `9002`); other room moderation and removal kinds stay blocked.
- **Inbox & notifications.** A bell and Inbox sheet with a live feed across your vaults, **Mark read**, **Mark all read**,
  and **Mute this source**. Desktop apps show toasts, Android supports payload v2 notifications, and browsers and Home
  Screen web apps can receive web push (and open offline). **Settings → Notifications** gathers **This device**,
  **Send test**, **My devices**, and **Muted** in one place.
- **Parachute PIN & per-device Confirm with.** Add an optional **Parachute PIN** (**Settings → This device → Security**)
  for devices without biometric unlock: 6 to 32 digits by default (**Numbers only**), or 6 to 64 characters (**Letters &
  numbers**), stored with a keyed slow hash, growing waits after wrong tries, and resettable with your recovery key
  (**Forgot PIN?**). **Confirm with** is per device (**This device's unlock** or **Parachute PIN** alone — never both in
  a row), so setting a PIN on a device without unlock never changes a phone that uses unlock. Approvals share one sheet
  and a card queue with **Approve all** for routine cards, and a second approval is one more press instead of a 5-second
  wait.
- **Media, attachments & voice notes.** One Attach sheet across Capture, Vault, and the editor, with **Keep where and when
  it was taken** off by default so photos lose EXIF/XMP/IPTC metadata automatically. Sound and video picks and uploads for
  relay media go up to 3 hours and 200 MB (other byte paths stay at 25 MB). Opus voice notes passed through
  `services.cleanImage` to stock Buzz are converted to H.264/AAC MP4 beside a still frame (vault recordings stay Opus).
  Capture's quick recorder adds **Pause/Resume** and keeps going across screens or desktop browser tabs; long recordings
  go to `long_audio` hubs as one stitched file on Stop, tell you up front whether transcription is available (or **Off**),
  and let a mode ask for speakers. Offline attachments wait in the outbox without attaching a file twice.
- **Keys when you need them.** Make your key in place when something needs it, back it up and recover it in plain steps
  (*Not backed up yet* shows in Settings until you do). **Pair another device** (Settings → You) sends your key over an
  encrypted link after confirmation on this device.
- **Offline & Vault reliability.** Vault reads the device has seen before stay readable offline under a quiet line saying
  when they were read; Capture, the editor, and applets (`vault.queue`, offline `vault.attach`) keep writes in order until
  the vault is reachable (*Waiting to send* shows what is held). `sucrase` is bundled so returning to TSX notes offline
  never blanks the app, `useSaved` draft saves stick reliably across closed views and retries, and **Compare versions**
  shows changed fields alongside text conflicts (**Keep mine** / **Use theirs**). New notes are named by their first line,
  long notes read like a page (scrollable tables and code with **Copy**, framed pictures, inline attached pictures, and a
  collapsible sidebar), **Changes** names each **Put back** / **Delete** button by its record and counts multi-page runs
  whole, CSV/YAML/JSON records save only when they parse, shared vaults show who made each note with a **Made by** filter,
  and accepting an invite opens the invited vault directly.
- **Visual & device polish.** Crafted **Light** and **Dark** surface ladders, raised dark segments, status colours, a
  balanced bottom bar, and one title per applet. Personal vault themes can't make approval cards, sheets, or Settings
  unreadable. Android shows Parachute's adaptive icon (with a monochrome layer). A Bluetooth keyboard keeps the bottom
  bar, kept applets keep their scroll position, the Daylight DC-1 and older WebViews lay out cleanly without `:has()` or
  unguarded `dvh`/`color-mix()`/`light-dark()`, and vault exports in the installed app stream straight to disk with no
  25 MB cap.
- **Compatibility & sign-out.** The app reads both shapes of Parachute's own records (`parachute-core` schema 34 and
  earlier hubs) and `[[path|title]]` links. Signing out clears a vault's local data completely, warns about unsaved drafts
  and kept long recordings, and returns to the first screen after signing out of the last vault. Guests land on the vault
  shared with them, vaults you run open as yours, and your Parachute Cloud display name is kept on your account
  (**Settings → Your account**).
- **Beta channel.** Pre-release tags (`-beta.*`, `-rc.*`) publish pre-releases for Obtainium (**Include prereleases**),
  beta Mac builds, and `install-linux.sh --prerelease`.

## What works

- **Two applets come with the app: Vault and Capture.** They are Parachute's own: they run with no card and write
  nothing into a vault to be added. The app opens on Vault at your notes, with **Applets** and **Settings** beside it on
  the bar ([docs/SIMPLE.md](docs/SIMPLE.md)).
- **Vault**, Parachute's own viewer. Your notes as a notes app shows them: folders first, then the newest (what you
  captured in `Inbox/` among them, at the top as you save it), a search, **New note** (kept as you write, named by its
  first line), **Attach**, and **Edit** at a note's head to write in it, from where you were reading (a tap in the words
  only reads). Words your AI changed while you wrote are never written over: **Keep mine** or **Use theirs**, with field
  changes shown too. Long notes scroll wide tables and code in their own frames (with **Copy** on code), show attached
  pictures inline, and let you put the sidebar list away. Follow a `[[link]]` to another note and Back brings you to the
  one you came from, where you were reading; a link to no note looks it, and says so when tapped. **Move or rename** a
  note from its foot. One step away: **Types and tables** (a type's records as a table: sort, filter, group, saved
  views; a record's fields, changed where they stand, its links both ways and its history), **Changes** (what changed, by
  whom, your AI by its key's name, each before and after; **Put back** named by its record, or for a writer's whole run)
  and **Sharing** (every person, AI, app and key that reaches a vault, each ended with one tap, and **Give an AI a key**
  to some of its types). What your AI writes appears while you look. Vault lists every vault you hold; one this device
  hasn't opened says *not opened here*, and a tap opens it ([docs/VAULT.md](docs/VAULT.md)).
- **Capture**, with no AI and no setup. Write a line or say it, and it lands in `Inbox/` as a note of its own, named by
  its first words; **Open**, under the box, goes straight to it. Chips under the box pick a mode, make one capture one of
  your vault's types (a mode's tag is sent as a type when the vault has that type), or put it in another folder; **Attach**
  adds a photo or file; Capture's own **Settings** keep where captures land, which chips show, optional *Ask for speakers*,
  and a type or tag for every one, in the note `Parachute/Settings/Capture`. A tap on a capture in its list opens it; its
  **Sort** (**Move to…**, **Make it a…**) sorts it by hand. Offline, it says so and keeps your words and attachments, and
  saves them when you are back. Quick recording has **Pause/Resume** and keeps going across screens or desktop tabs.
  **Long recording** keeps what it hears on the device as it goes, as long as you like (only the storage limits it), with
  **Pause** and **Stop**; on an Android phone it goes on with the screen off. On Stop it sends to `Recordings/` as one
  note with its words and sound (one stitched file on `long_audio` hubs, part by part on older ones). A recording cut off
  is recovered, and a send cut off goes on from where it stopped.
- **Connect an AI**, a screen of Settings (Settings → **Your AI**, `/connect`; also a row in an empty vault). It shows
  your Parachute's one address for an AI (`https://my.parachute.computer/mcp` on Parachute Cloud) with **Copy**, and the
  steps for Claude, ChatGPT and Gemini. Your AI asks for its vaults on your hub's own page. Each vault's own address is
  under **Just one vault**.
- **Applets.** An applet is one note in your vault (TSX, JSX or HTML) that any chat AI with the Parachute MCP can write
  ([docs/WRITE-AN-APPLET.md](docs/WRITE-AN-APPLET.md)). It runs sealed, only after you allow it on its card, and asks
  again when its code changes (showing the change note and diff while the earlier allowed version keeps running). Kit v2
  (`parachute`) gives it record calls, folder rollups, attachments, and screen parts; it writes a record's fields, types
  and tags too, so what it changes is what your AI reads back. An applet your own AI just made is on the bar by itself,
  marked **New**, until you pin it or say **Not now**.
- **Applets that talk to servers.** An applet can name its servers (a Nostr relay, an HTTP service, a server that takes
  a token); its card says each one and what the app signs there as you, and the app talks to them for it with your key,
  which the applet never holds ([docs/design/SERVICES.md](docs/design/SERVICES.md)). Applets like these live in your
  vaults, not in the app.
- **Applets hold only the vaults you tick.** An applet that reaches across vaults reaches your home vault until you tick
  more: on its card, in its menu (**Vaults it reaches**) or in Settings → Applets
  ([docs/ACCESS.md](docs/ACCESS.md#built-proposal-5-applets-hold-only-the-vaults-you-tick)). The pick is signed with your
  key, so every device of yours follows it and nothing without the key can widen it. Capture works in one vault of your
  own: Settings → Applets, *Capture · Parachute's applet / Works in: kitchen · Change*.
  - **Update every device.** A build from before 11-23 doesn't know picks. An applet with a card that you pick for on a
    new build asks again on an older one; allowing it again there drops it back to your home vault on every device until
    you pick again.
- **Sign in with your Nostr key.** Pair it from the Uni app or Buzz desktop (encrypted end to end; a 6-digit code to
  check), make a new one, or paste one. It stays in the Android Keystore, the Mac's Keychain, or Linux's Secret Service,
  never in the web side. Set an optional **Parachute PIN** and choose **Confirm with** per device in Settings → **This
  device** → **Security**.
- **Your Parachutes.** Sign in once per hub (0.8 or 0.9) with your key, a password, or Parachute Cloud's own page. It
  asks to read your home vault only; each other vault is an **Open** line in Settings → **Vaults**, and an applet asks
  your hub for its own vault (read, or change notes) when you allow it, and gives it back when you revoke it
  ([docs/design/SCOPES.md](docs/design/SCOPES.md)). The list of your Parachutes is kept in your home vault, so a new
  device finds them all. On the Mac a hub's sign-in opens in a window of its own, titled with its address, and no hub's
  page can use the app's commands, in that window or any other. When a vault's sign-in ends, every screen that shows it
  says so in the same words, with **Sign in again**: it opens that vault's row in Settings → **Vaults**, ready to sign in
  to it alone.
- **Other Parachutes.** Add an org's Parachute as someone else's; bring its applets into your own Parachute and put its
  components on a home applet of your own, each in its own sealed frame with its own card, seeing only what that card
  allows of their vault ([docs/OTHER-PARACHUTES.md](docs/OTHER-PARACHUTES.md)).
- **Your setup and groups.** What the bar holds is your setup, a record in your home vault (`Parachute/Setups/<id>`;
  older `Parachute/Bundles/<id>` and `Parachute/Apps/<id>` records are still read), so your other devices follow it; with
  none chosen it is the starting layout (Vault, then **Applets** and **Settings**, which no record can take off). Every
  applet has **Pin** on its row in Applets (**Pinned** when it is on the bar, and a tap takes it off) and in its own ⋯
  menu. Sort any applets from any vault into groups on the Applets screen or in Settings → **Your setup**, and pin groups
  to the bar. On a phone, **Applets** and **Settings** stay at the bar's edge however many are pinned. A setup that
  doesn't load opens the starting layout, with a line that says so
  ([docs/NAVIGATION.md](docs/NAVIGATION.md#a-way-back)). A bundle chosen before 11-30 (Simplified or Everything) is
  still read until 2027-01-31.
- **Inbox and notifications.** Check updates from across your vaults in the Inbox sheet, mark single items or all items
  read, mute noisy sources, and manage per-device alerts, **Send test**, and connected devices in Settings →
  **Notifications**.
- **One look.** The app and every applet follow one theme note in your home vault ([docs/THEME.md](docs/THEME.md)).
  Settings → **Look** picks the look (**Paper**, the default, or **Ink**) and **Light** / **Dark** / system scheme for
  every device, and **This screen** picks **Daylight**, black on white, for an e-paper screen alone (a screen that says
  it is e-paper gets it by itself). An applet with no CSS of its own is drawn in the theme too, and an applet's own CSS
  wins over the kit's ([docs/THEME.md](docs/THEME.md#the-order-of-styles)). Make the screens around your notes your own
  with a frame note ([docs/CHANGE-YOUR-FRAME.md](docs/CHANGE-YOUR-FRAME.md)).
- **Links in.** `parachute://open?url=<a note's address>` opens a note. In an applet, a note's address
  (`https://<hub>/vault/<vault>/view/<id>`), a `<vault>:<ULID>` short form and a `[[wikilink]]` open the note in the
  app, through the kit ([docs/WRITE-AN-APPLET.md](docs/WRITE-AN-APPLET.md#links)).

## What doesn't yet

- **Stores and updates.** The Android APK (with Obtainium, above), the signed, notarised Mac dmg and the Linux builds
  are here. Google Play and a public iPhone TestFlight, then the App Store, are next. The APK is signed with Parachute's
  own key (not Play's). The `.deb` and the Arch package don't update themselves, and the Arch package isn't in the AUR
  yet.
- **Other platforms.** No iPhone, iPad, Windows or ARM Linux download (iPhone and iPad builds are on TestFlight, for
  internal testers only). Windows is untested.
- **Key sign-in everywhere.** A hub needs the key door (`parachute-core` 0.8 and later). Parachute Cloud signs you in on
  its own page for now. A hub's owner has to link your key to your account first.
- **Scanning on a Mac.** The Mac has no QR scan for pairing: copy the pairing link and paste it.
- **Moving to a new phone.** Nothing of the app is in Android's backup or a phone-to-phone transfer (your sign-ins,
  drafts and Parachute PIN stay on the device they were made on). On a new or restored phone, pair your key and sign in again.
- **Crash reports.** None are sent. If the app misbehaves, tell us what you did.
