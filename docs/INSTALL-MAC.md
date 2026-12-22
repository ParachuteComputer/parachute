# Parachute on a Mac

For Macs with Apple Silicon (M1 and later), macOS 11 or newer. A release and every build of `next` are signed with
Parachute's Developer ID and notarised by Apple (docs/STORES.md): it opens after macOS's usual "downloaded from the
internet" question, and section 3 doesn't apply. Only a build that isn't notarised (a pull request's, or one made
without the Apple keys) needs it.

## 1. Download

- **A release:** the `.dmg` from the [releases page](https://github.com/ParachuteComputer/parachute/releases).
- **The latest build of `next`:** open the newest green run of the
  [Mac workflow](https://github.com/ParachuteComputer/parachute/actions/workflows/mac.yml), and download
  `parachute-macos` under Artifacts (you need to be signed in to GitHub). Unzip it to get the `.dmg`.

## 2. Install

Open the `.dmg` and drag **Parachute** onto **Applications**.

## 3. Open it past Gatekeeper (a build that isn't notarised)

The first time, macOS says it can't check Parachute for malicious software. Do one of these, once:

- **macOS 15 (Sequoia) and newer:** open Parachute, click **Done**, then go to System Settings → Privacy & Security,
  scroll down, click **Open Anyway** next to Parachute, and confirm with your password.
- **macOS 14 and older:** in Applications, right-click (or Control-click) Parachute → **Open** → **Open**.
- **Or in Terminal**, on any version:

  ```sh
  xattr -dr com.apple.quarantine /Applications/Parachute.app
  ```

After that it opens like any app.

## 4. Sign in with your key

No key? On the first screen, **Start with Parachute Cloud** (your email; it makes your account if you're new, and you're
done once it opens on your notes), or **Sign in with its address** for your own hub, an org's or a friend's, and skip to section 5.

Parachute signs you in with your Nostr key and keeps it in your Mac's login Keychain (under `computer.parachute.app`).
On the first screen, **Bring your key** (at its foot):

- **Pair from another device** (best). On your phone, open the Uni app → Settings → **Pair a device**. It
  shows a QR code and a link that starts with `nostrpair://`. Copy the link and get it to your Mac (send it to yourself),
  paste it into Parachute and press **Start**. Check that both devices show the same 6-digit code, then confirm on both.
  Parachute on a device that already has your key sends it the same way (Settings → You → **Pair another device**),
  and so does Buzz desktop (Settings → Pair mobile device).
- **Make your key** if you don't have one, then back it up: **Show my recovery key**, keep it somewhere private (a
  password manager), and **I saved it**. Its public half (`npub1…`, Settings → You) is what the hub's owner links to
  your account before it can sign you in.
- **Use an existing key**: paste your recovery key, only from somewhere you trust.

When you install a newer build, macOS may ask whether Parachute may use the key in your Keychain (each build has a new
signature until the app is signed with an Apple Developer ID). Enter your Mac password and choose **Always Allow**.

## 5. Sign in to your Parachute

Type your Parachute's address (your hub's, like `your-hub.example`; a vault's address works too), say whose it is
(**Mine**, or **Someone else's** for an org's or a friend's: [OTHER-PARACHUTES.md](OTHER-PARACHUTES.md)), and press
**Sign in with your key**. If you run the hub, Parachute first asks which of its vaults are yours (all ticked; untick
another person's) and which one is your home, unless the hub already names your main vault and no one else is in
your other vaults: then it opens that one. The hub's own page asks "Approve Parachute?" once, to read your home
vault (it may call Parachute a third-party app). Press **Approve**, and you're back in Parachute. Your other vaults
are counted in Settings, under your Parachute; a tap shows a line each (**Open letters**): each asks your hub when you open it, and an applet asks for more
when you allow it ([design/SCOPES.md](design/SCOPES.md)).
Add another Parachute later from **Add a Parachute** at the foot of the launcher.

- A hub on your tailnet needs Tailscale running on the Mac.
- If the hub says it doesn't know your key, send its owner the `npub1…` it shows.
- **Other ways to sign in** (and **Use Parachute Cloud instead**) open the hub's own sign-in: a password, or Cloud's
  emailed link. Without your key the hub asks twice: to show Parachute which vaults are yours, then to read your home.

## Updates

You install by hand once. After that, the app updates itself: when a newer one is out, a line above the bar says so
with **Restart** (and Settings → Updates says the same). One tap downloads it, checks it is signed as Parachute's own
build, puts it in place of this one and restarts. Nothing to download or drag. Which builds it takes depends on the dmg
you installed:

- a regular release (`Parachute_0.9.1_aarch64.dmg`): each later regular release;
- a beta (`Parachute_0.9.1-beta.2_aarch64.dmg`, a pre-release on the releases page): each newer beta or release
  candidate, but not the regular releases (0.9.1 itself): it waits for the next beta. To leave the betas, install a
  regular release's dmg;
- a build of next: each newer build of next (on the tailnet).

Builds of next made before 2 December 2026, and the 0.9.0 release, can't do this: install the next one by hand, then
never again.

## If something goes wrong

- **"Parachute is damaged and can't be opened":** the download was changed or cut short. Download it again, or run the
  `xattr` line above.
- **An applet says "Parachute can't reach … your home vault":** Parachute's own applets (Vault and Capture) run in your home vault, and this Mac can't reach the Parachute that holds it: it is off, or this Mac
  kept a home from an older install whose address is gone. Settings → You → Your setup → **Change** (beside *Stored in …*): pick the vault you
  use (it lists only the vaults this Mac holds; open another under your Parachute first). The list of applets says the
  same in one line ("Can't reach recipes just now.") for any vault it can't reach.
- **To remove the key:** Settings → You → Your key → **Remove from this device**, or delete `computer.parachute.app` (account `nostr-key`) in Keychain Access. Your vaults' sign-in tokens are the
  one with account `vault-tokens`.
- **To uninstall:** drag Parachute from Applications to the Bin. Its data is in
  `~/Library/Application Support/computer.parachute.app` and `~/Library/WebKit/computer.parachute.app`, and in Keychain
  Access under `computer.parachute.app` (your key too: back it up first).
