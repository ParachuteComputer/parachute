# Parachute app: privacy policy

Last updated 2026-12-22. This covers the Parachute app for Android, Mac, Linux and the web, made by Open Parachute, PBC.
Questions: hello@parachute.computer.

## The short version

The app keeps nothing about you for us. It has no analytics, no ads, no trackers and no crash reporting. It talks only
to the places you sign in to or add: your Parachute (a hub you run, or one an org or a friend runs, or Parachute
Cloud), and the relays, push services and sites your applets name. What you write goes there and nowhere else.

## Where your data goes

- **Your Parachute.** Your notes, journal, files, pictures, voice notes, people and rooms live in vaults on the
  Parachute you sign in to. The app reads and writes them there, over https. Whoever runs that Parachute holds them:
  you, your org, a friend, or us if you choose Parachute Cloud. What Parachute Cloud stores, and how to delete it, is
  in its part of https://parachute.computer/privacy/.
- **Rooms and messages.** Messages go to the relays your rooms use, signed with your key.
- **Notifications while the app is closed (Android).** If an applet asks for them, the app registers this phone's push
  address with the push service that applet names, through the UnifiedPush app on your phone (ntfy or another). The
  push service learns that address, the relay, and which rooms and keys to tell you about; what it sends holds no
  words. If you have no UnifiedPush app, the app keeps its own connection to the relay instead, and Android shows that
  it is running.
- **Pairing.** When you pair your key from one device to another, it goes over the relay named in the pairing link,
  encrypted end to end. The relay can't read it.
- **Applets.** An applet can reach only the services you allowed on its card, and it asks before it uses a new one.
- **Parachute's own applets** (Vault and Capture) come inside the app; nothing is fetched for them. If a later
  version checks parachute.computer for newer signed copies, this page will say so first.
- **Updates (only builds downloaded outside the app stores).** Such a build may check its update list on the site it
  came from. That request carries nothing about you. Builds from Google Play or Apple are updated by the store.

We never sell data, never share it with advertisers, and never use it to train AI.

## What stays on your device

Your Nostr key is kept by the device's own key store (Android Keystore, the Mac's Keychain, or the Secret Service on
Linux), and we never receive it. It leaves this device in two ways, both yours to start: you pair another device, and it
goes there encrypted end to end; or you copy your recovery key yourself. The app shows the recovery key only when you ask
(Back up your key, after what confirms on this device: its unlock or your Parachute PIN), so you can keep a copy
somewhere private. On Android, while it shows, the screen can't be
captured: no screenshot, recording or app-switcher picture.

Your vaults' sign-in tokens are kept in the same key store. On desktop and mobile, new sign-ins require the key store:
if it can't be used or doesn't answer in time, the sign-in fails and isn't saved. Renewed sign-ins stay in memory only
until the key store takes them (never written back to the app's own storage); before opening a hub page or restarting
to update, the app retries and stops if they still can't be saved. Pre-existing tokens saved by an earlier version stay
in the app's own storage until the key store confirms it has taken them. In a web browser, which has no key store, they
are in the browser's storage for this site.

The app also keeps, on this device only: which Parachutes you signed in to, cached reads and offline-kept folders, unsent
outbox items, drafts, long recordings, your Parachute PIN's hash, the approvals you gave, and settings. None of it goes
into Android's backup or a device-to-device transfer. On Android, uninstalling the app removes it. On a Mac or Linux, the
steps below remove your key too, so copy your recovery key first. On a Mac, moving the app to the Bin leaves it behind:
also delete the folder `~/Library/Application Support/computer.parachute.app` and, in Keychain Access, the items named
`computer.parachute.app`. On Linux too: delete `~/.local/share/computer.parachute.app`, and clear the keyring with
`secret-tool clear service computer.parachute.app`.

## Permissions

- **Microphone:** only while you record a voice note, after you press Record.
- **Camera:** to scan a pairing QR code (that picture isn't kept or sent), or to take one photo when you press **Take photo** on Parachute's Attach sheet. Applets never use the camera themselves: they get a photo only when you hand it over there.
- **Notifications:** to tell you about messages, when you allow it.
- **Photos and files you pick:** read only when you choose them on Parachute's Attach sheet (**Take photo**, **Choose photo**, **Choose file**) or with Attach in the note editor, to add them to your vault or hand them to the applet that asked. A photo goes without where and when it was taken (its EXIF location, time and camera details), unless you turn on **Keep where and when it was taken** on the sheet.
- **Biometrics or device unlock:** to confirm an approval, if you turn that on. The app never sees your fingerprint.

## Deleting your data

Your vaults are yours to delete on your Parachute. On Parachute Cloud, deleting a vault or your account deletes what it
held (https://parachute.computer/privacy/, "Deleting your data"); or email hello@parachute.computer.

When you sign out of a vault, the app unregisters this device's push registration for that Parachute (when it was your
last vault there), revokes the sign-in token, and clears everything kept on this device for that vault: tokens, cached
reads, offline-kept folders and files, unsent outbox items, drafts, applet grants and saved state, approved applet
releases, and per-vault or per-hub preferences and registrations. If the vault's applets were signed in to Techne on
Techne's own page, those sign-ins are deleted here first, and then Techne is asked to end them too. If Techne can't be
reached within a few seconds they are still gone from this device, and you can end them on your Techne account page.
If any part of that wipe fails, the app does not pretend it succeeded: it lists the vault in Settings › Vaults as
"Signed out, not fully cleared" with a "Clear again" button.

Three things stay on this device after signing out of a vault:
- **Long recordings** stay on this device by default so you don't lose them. Whenever recordings are kept for a vault
  you are signing out of, the sign-out sheet tells you and offers a button to remove them too.
- **Your Nostr signing key** stays in the device's key store (it belongs to you, not to a single vault) until you
  forget it in Settings or uninstall the app.
- **How this device signs in to Techne**, if you used it: your choice in Settings › Techne (Techne's page or your key),
  and the name and public ID of the Techne account each way signed in as. It holds no sign-in, belongs to the device
  rather than a vault, and stays until you remove the app's data.

If a Parachute tells the app that your account or vault was permanently deleted, the app clears what was kept on this
device for it and shows a plain notice. Uninstalling the app (or, on a Mac or Linux, removing its data folder and key store items
as described above) removes everything.

## Children

The app isn't made for children under 13, and we don't knowingly hold their data.

## Changes

If this changes in a way that matters, we update the date above and say so in the release notes. The app's code is
open: https://github.com/ParachuteComputer/parachute.
