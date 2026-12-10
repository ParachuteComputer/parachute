# What a public launch still needs

0.9.0 is the first public GitHub release (`.github/workflows/release.yml`): a tag with a plain version (`v0.9.0`) makes
a regular release, which Obtainium follows with no extra settings. A tag `v0.9.1-beta.1` (or `-rc.1`) makes a
pre-release, the beta channel: Obtainium with **Include prereleases**, and a beta's Mac app or AppImage ([STORES.md](STORES.md#the-beta-channel-t-630)).
Linux (x86_64) ships with each release from 0.9.1: the AppImage, the `.deb` and an Arch `PKGBUILD` ([INSTALL-LINUX.md](INSTALL-LINUX.md)).
These are what stand between that and a launch for people who won't read install notes.

## 1. Android signing for Google Play

**Now:** the APK is signed with a play-test key. Locally it is described by `~/.config/parachute-playtest/keystore.properties`;
in CI it comes from four repository secrets (set; checked 12-04):

| Secret | What |
|---|---|
| `PLAYTEST_KEYSTORE_BASE64` | the keystore file, base64 (`base64 -w0 playtest.jks`) |
| `PLAYTEST_KEYSTORE_PASSWORD` | its store password |
| `PLAYTEST_KEY_ALIAS` | the key's alias |
| `PLAYTEST_KEY_PASSWORD` | the key's password |

Without these secrets a tag's release fails, and a dry run signs with a key made for that run (the file is named
`-dry-run-key`). The passwords must not contain a backslash (`\`): the properties file reads it as an escape.

**Google Play:** the plan, the Play build (an app bundle with no in-app update, signed with an upload key) and what is
left are in [STORES.md](STORES.md).

## 2. Apple notarisation

**Done:** `mac.yml` signs a release and every build of `next` with the Developer ID certificate and notarises and
staples the app and the dmg (the five Apple secrets are set; checked on the 12-04 build of next). It opens with no
Gatekeeper step, and the stable signature ends the Keychain question after updates. Pull-request builds stay ad-hoc
signed. [STORES.md](STORES.md) says which secrets, and why a notarised dmg rather than the Mac App Store for now.

## 3. An update channel

**Now:** a build made with `PARACHUTE_UPDATE_FEED` (the address of a `latest.json` beside the builds) reads it at start,
when it comes back to the front (at most every six hours) and when Settings opens, and offers a newer build: one line
above the bar ("A newer Parachute is ready", **Download**, **Later**) and Settings → Updates. On Android, Download
installs it from inside the app: the shell reads the feed itself, downloads the APK it names (from the feed's own origin
only), checks it against the feed's `sha256`, looks at it (Parachute, newer than this build, same signer) and hands it
to Android's installer (a PackageInstaller session, UpdatePlugin.kt). Android asks once for the right to install apps,
then before each update, and installs it only when it is signed with the same key: that is the trust. A refusal is said
in words (a different signer, an older file, blocked by the system, cancelled), and each try is remembered, so after a
restart Settings says whether the update took or this is still the old build. A feed written before `sha256` still
works; the app says it couldn't check the file. When the download itself fails, Settings also offers the browser's
download. On the Mac (T-476) the same offer updates in place: the line says **Restart**, and one tap downloads the
build, checks its signature, puts it in place of the app and restarts it, with no dmg and nothing to drag. That is
Tauri's updater plugin (`tauri-plugin-updater`) reading the same feed: `scripts/update-feed.sh --mac-update`
adds Tauri's keys to it (`version`, `pub_date`, `platforms.darwin-aarch64`: the signed `.app.tar.gz` and its
signature). A Linux AppImage (T-670) does the same from `platforms.linux-x86_64` (`--linux-update`: the signed
`.AppImage`, which `linux.yml` signs with the same key), writing the new build over its own file; the `.deb` and the
Arch package read no feed, as their package manager updates them. The trust is the updater key: `mac.yml` signs each build of next with it (`TAURI_SIGNING_PRIVATE_KEY` and
`_PASSWORD`, repository secrets), and the app checks the signature against the public half in `tauri.conf.json`
(`plugins.updater.pubkey`, `requireSignedVersion`), bound to the version the feed announces, so an older build's
signature can't be passed off as a newer one. The updater takes only a higher version, so each Mac build of next's version is
<major>.<minor>.<commit count> of `tauri.conf.json` (`scripts/mac-version.sh`), its own patch left out: 0.9.<count> keeps
rising when the app's version moves from 0.9.0 to 0.9.1. A release is built at its tag's version (0.9.1, or a
pre-release 0.9.1-beta.2, which tells macOS 0.9.1) and with its channel's feed on GitHub (T-630): a regular release's
Mac app reads `releases/latest/download/latest.json`, a pre-release's reads GitHub's list of releases and takes the
newest pre-release's `latest.json`; release.yml writes that file into each release. GitHub's release files answer with a
redirect to its storage, so the feed is read following https redirects. A feed without the Mac's entry (an older
publish, or a run without the key) still opens the dmg in the browser. The feed names files on its own
origin only, and nothing from a vault or an applet can change where a build looks (src-tauri/src/updates.rs,
src/shell/updates.ts). `scripts/update-feed.sh` writes the feed with each file's sha256, last, after the files are in
place. A build's identity is its commit and that commit's time; the time is also the APK's Android version code, so each build
of next installs over the one before (the Play bundle counts commits instead: docs/STORES.md). Mac builds of next get the feed from the repository secret `PARACHUTE_UPDATE_FEED`
(none: no updates offered). Builds without a feed offer nothing.

**Recommendation for launch:** on the Mac, the updater above (done for builds of next, and for releases from 0.9.1
on, regular and beta). It waits for notarisation: `mac.yml` checks the app inside
the signed update is stapled and passes Gatekeeper, so an update doesn't bring back the Gatekeeper step. On
Android, Google Play once the app is there; its build drops `REQUEST_INSTALL_PACKAGES` and has no feed
([STORES.md](STORES.md)). On Android the feed above is for builds made by hand or from
next (a release's APK has none); outside Play, people install and update the APK with Obtainium pointed at this
repository's releases (RELEASE-NOTES.md), with **Include prereleases** for the betas.

## 4. Crash reporting

**Now:** nothing is sent. The app holds a person's key and reads their private notes, so any report has to be careful.

**Recommendation:** off by default and opt-in, asked once after the first crash, showing what would be sent: Rust
panics and uncaught web errors with the stack and app version, never note content, addresses, tokens or keys. Send
them over the Sentry protocol to a self-hosted GlitchTip behind Cloudflare, so no third party holds them. If that is
more than launch needs, a "Copy a crash report" button that people paste into an issue is the smallest honest start.

## Smaller things before launch

- **Identifiers are for good.** `computer.parachute.app` (Android package, Mac bundle id, Keychain service) and the
  `parachute://` scheme can't change once in a store. Kept, for the reasons in [STORES.md](STORES.md).
- **Other platforms.** iPhone and iPad: the iOS shell is built and driven on a simulator in CI (`ios.yml`); internal
  TestFlight builds since 11-29 ([STORES.md](STORES.md#iphone)). Windows builds are untested.
