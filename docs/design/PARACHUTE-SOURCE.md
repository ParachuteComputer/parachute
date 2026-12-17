# Parachute's own applets: trusted out of the box

Aaron (11-20): *"what if there are applets that are loaded directly from parachute.computer servers, which ensures they
are more trusted? And we have default applets in here that give you more default experiences of navigating your
knowledge vault."*

## The rule

An applet is Parachute's when the shell loaded it from **the Parachute source**, and for no other reason. The source is
the copy built into the app, plus updates published on parachute.computer and signed with Parachute's release key, whose
public half is built into the app. Nothing in a vault makes an applet Parachute's: not an id, a path, a name, a tag, a
field or a hash. Parachute's applets never load from a vault, so a vault (or the hub, or an AI that can write it) has
nothing to swap.

| | Where its code comes from | Card |
|---|---|---|
| Parachute's own: Vault and Capture (Notes, Journal, Home, Recorder and Connect were retired 12-05, T-582) | the app's copy, or a signed update newer than it | none |
| The person's own, an AI's, someone else's | a note in a vault | asks, as before; again when the code changes |

**Why no card for Parachute's own.** The person trusted Parachute's code when they installed the app: the shell that
draws every card is that code. A card for Parachute's own applets asks them to judge what they have already trusted,
and teaches them to tap Allow without reading, which is the habit the card exists to stop. What an applet may do is
still enforced the same way: each runs sealed in its frame, and the shell checks every call against its manifest
(folders, app words). Only the asking goes. Their notes still need the hub's yes: the home is asked at write when
Parachute signs in (docs/design/SCOPES.md).

## Where they run

At `/v/<home>/a/parachute:<id>`, in the home vault. `parachute:` can't be a note id (the hub makes ULIDs), and the
applet screen decides by the address before it reads anything from a vault: the hub is never asked for a note of that
name. Elsewhere than the home, the address goes to the home's; Capture runs in the vault picked for its
notes instead (`/v/<that vault>/a/parachute:capture`, [ACCESS.md](../ACCESS.md) proposal 5), and its pick, like
every pick of Parachute's own, are kept in the home as approvals named `parachute:<id>`. Their saved state, counts and drafts are kept as any
applet's, under that address. They start without a tap (the person's own code waits for one), and whatever the
sandbox self-test found (it guards against code the person hasn't trusted), also while it runs: a frame beside it
knows the refusal of its navigation probe (a made-up loopback address) for the self-test's own and isn't stopped for
it, so a device's first start doesn't wait its seconds (T-476, 12-01). It runs once there is a vault, not on the
sign-in pages. Applets shows them
first, in the home; a vault's own list doesn't (they aren't in it).

**Retired ones** (T-582, 12-05). `RETIRED` in `src/applet/parachuteSource.ts` says where an old address, pin or record goes: `parachute:connect` to the Connect screen (`/connect`, `src/views/ConnectAI.tsx`, a plain shell screen, no iframe); `parachute:recorder` to Capture (Recorder's long recording is now Capture's, [RECORDER.md](RECORDER.md)); `parachute:notes`, `parachute:home` and `parachute:journal` to Vault (`/v/<k>/a/parachute:<name>` redirects, `retiredAddress` in `src/shell/App.tsx`; `/journal` goes to Vault). A saved bar's `{ "shipped": "connect" }` reads as the Connect screen, `recorder` as Capture, and `journal`, `notes` and `home` entries are left out. A pin of a retired one is its successor's place. A bundle's `publishers[].applets` naming a retired one counts as the one that does its work (recorder as capture; notes, journal and home as vault; connect as none). A copy a person made earlier of a retired one is an ordinary applet of their own.

## Updates

`https://parachute.computer/applets/index.json` is a signed event (kind 30481, `d` = `parachute-applets`), signed by a
key on the app's list (`PARACHUTE_KEYS`, `src/applet/parachuteSource.ts`). Its content names each applet's version,
the oldest app level it needs, its record (path, fields) and the sha256 of its code, which sits beside it at
`<sha256>.<extension>`. One that is a folder (Vault: its main module and its own files, `applets/vault/`) lists its
files too, `files: [{ name, extension, sha256 }]`, each beside it the same way. The app reads it once each time it starts, and takes an update only when:

- the signature holds and its key is on the list;
- its number `n` is higher than the highest this device has taken (an older index put back is refused);
- the applet's version is higher than the app's own copy (`version` in `applets/<name>.json`), and its level is one
  this app has (`needs`, VERSIONS.md);
- its code and each of its files hash to the index's sha256, its code names no file the index doesn't carry, and it
  imports no component and embeds nothing (nothing of a vault comes into a frame with no card). Its own files come
  with it from here, never from a vault.

The update is kept on the device with its index, and checked again (signature and hash) each time it loads. Anything
that fails leaves the app's own copy. `scripts/publish-applets.ts` writes the index and code from `applets/` and signs
with the key in a file named on its command line.

**The release key.** None is listed yet, so this app runs its own copies and asks parachute.computer for nothing. The
key is Aaron's to make, on a machine that runs no agents; its public half goes in `RELEASE_KEYS`, which takes an app
release. Whoever holds it can ship code that runs as Parachute's, the same power as an app update.

## In the bundle

The source is an entry in the bundle record: `"publishers": [{ "url": "https://parachute.computer/applets/" }]`. All
bundles the app ships say it. A record that says `"publishers": []` leaves Parachute's own out of what it offers by itself: not
listed, not where a record opens (a Vault copy in the home is, as before), not the starting layout's home (`src/shell/bundles.ts`
`parachute`). A place its bar names, and their addresses, still open them: Parachute's own code is trusted either way. A record that says
nothing takes its default's; a bundle of the person's own with no default (Aaron's `uni`) offers them only once it names
them. A record can only name the source or leave it
out: a key in it is read as nothing, since Parachute's keys are the app's own (`bundleTrust.test.ts`).

**Someone else's source, not built yet.** The index and its checks are written for any publisher and key, so Techne or
a company can publish the same way; what is missing is the person's yes to a new key: one card naming the address and
key and listing its applets and what each asks, after which its signed updates run without asking, unless one asks for
more. Until then, a `publishers` entry other than Parachute's is read as nothing.

**Some of them.** The entry may name which it takes: `{ "url": "https://parachute.computer/applets/", "applets":
["vault"] }` offers Vault and none of the others (not listed, not pinnable, not the starting layout's home). It is for a bundle
with its own home and journal applets of its own, as Aaron's `uni` is: two of a kind in one list is one too many. Naming only
narrows: a list that isn't names offers none, and a name the app doesn't know is left out (`bundleTrust.test.ts`). A
build from before this (#241) doesn't read `applets` and offers every one. `scripts/install-applets.ts --parachute vault`
writes it (`--parachute all` for every one, `none` to take the entry out).

## What it holds against

| Who | Tries | Result (test) |
|---|---|---|
| Someone who can write the vault | A note at `Applets/Capture` (or any path), tagged applet, with Capture's manifest id and name | Ordinary applet: its card asks (`e2e/parachute.spec.ts`) |
| | A note whose id is `parachute:capture` | Never read: the address decides first (`parachuteSource.test.ts`, e2e) |
| The hub, or anyone on the network | A forged index | Refused: not signed by a listed key (`parachuteSource.test.ts`) |
| | An index signed by the release key, put back after a newer one | Refused: its number is not higher |
| | Code that doesn't match the index's hash | Refused; the app's copy runs |
| | An update an older build can't run | Not taken (`needs`) |
| | An update that imports a component from the vault | Refused (`e2e/parachute.spec.ts`) |
| Whoever holds the release key | Any code, as Parachute | Runs. The same power as shipping an app update; the key is kept off every machine that runs agents (open: Aaron's to make) |

## Make it mine

Parachute's own applets can't be changed in place: their code is the app's. To change one, a person (or their AI, asked)
copies it into their home vault (T-476, 11-30). `src/applet/mine.ts`, `src/shell/makeMine.ts`.

- **Where.** On one of Parachute's own (Vault, Capture): the ⋯ menu on the applet, or its row in Applets, which
  links to `/v/<home>/a/parachute:<name>?mine=1`. One sheet: *Make Vault yours? A copy goes into <vault> as your own
  applet…*. On yes, the app writes `Applets/<Name>` (or the next free path, `Applets/Vault 2`) in the home vault: the
  record's fields, plus `copied_from: { publisher: "https://parachute.computer/applets/", applet, version, at }`. A folder
  applet's own files go first, into the copy's folder (`Applets/Vault/helpers` …); a path whose folder holds anything
  isn't free.
- **A hub where an applet takes admin** (core #317, `applet_needs_admin`). The home's write can't make the copy: the files
  already written are taken back, and the sheet says the copy needs temporary admin permission, with **Confirm
  permission**. That goes to the hub for the home's admin, held as Sharing's is ([SCOPES.md](SCOPES.md)), and comes back to the sheet
  (*Temporary permission is ready*); **Make it mine** then writes the copy with it and ends it. An older hub takes the
  write, and nothing more is asked.
- **On the bar.** On the open bundle's bar the copy takes the original's place, and becomes the home applet when the
  original was the home screen. Copies are never marked New. The copy opens at once, with one line at its top:
  *Vault is yours now. Go back from its menu.* (×  hides it).
- **Runs as Parachute's own while untouched.** While the copy's code, extension, tags and fields (all but `copied_from`),
  and the files in its folder, are byte for byte what the app ships (or the signed update it took), it runs with no card, as Parachute's own
  (`shippedCopy`; only in the person's own home vault). Its first change, by anyone, makes it an ordinary applet: its card
  asks. Nothing is signed or allowed at the copy, so no carried Allow and no quiet-change line can apply to it.
- **After an app update.** If an update changes Parachute's code, an untouched copy is no longer what the app ships: it asks
  once with its card, and Applets says *Parachute's Vault is newer than your copy*, with **Go back** (`?mine=back`). Go back puts
  Parachute's on the bar again. The copy stays in Applets, unpinned. Nothing is deleted.
- **Asking an AI.** An AI asked to change Parachute's Vault tells the person to tap **Make it mine**, then changes their
  copy. The card asks once for the changed code ([WRITE-AN-APPLET.md](../WRITE-AN-APPLET.md#changing-one-of-parachutes-own)).

## What the shell gave up (subtract)

| Was in the shell | Now | Goes |
|---|---|---|
| Notes (the frame's `NotesHome.tsx`) as the starting layout's home | Vault (first a Notes applet, retired 12-05) | now; the frame's stays only at `/?with=vault`, the way back |
| Parachute's Notes applet as the home (a list that sent each note to Vault) | Vault, which opens on a vault's notes (T-476, 11-28) | now; the Notes applet was retired 12-05 (T-582): a bar or record that names it opens Vault |
| Connect (`src/views/Connect.tsx`, its own copy button) | Parachute's Connect applet (11-30), then a plain shell screen again, `src/views/ConnectAI.tsx` (12-05, T-582) | now (old screen deleted) |
| **Add Capture**, **Add Journal**, **Add Vault**: a write into the home, then a card (`src/applet/shipped.ts`, `src/views/ShippedEntry.tsx`) | Parachute's own, no write, no card; to change one, **Make it mine** (below), whose copy is a write the person asks for | now (deleted); `/capture`, `/vault` lead to the applet, `/journal` to Vault, `/connect` to the Connect screen |
| A note opening in the plain note view, Edit in the shell's editor (`NoteEdit.tsx`, Keep mine / Use theirs) | Vault, Edit (a conflict reads the note again and keeps the words) | now; plain view and editor stay at `?with=vault` |
| A vault's address opening the plain vault view | Vault | now; plain at `?with=vault` |
| "Add Vault" in the list, and the line over plain views that adds it | nothing to add | now |
| The bundle notices on Notes ("Your bundle didn't load", now "Your setup didn't load") | A line at the top of Vault, and Applets' (T-476, 11-30) | now |
| The first write ask in the home (a hub page, then "do it again") | the home at write from the sign-in | now; other vaults still ask, and the person saves again after (gap) |
| Copies already in a vault (`Applets/Capture`, `Applets/Vault`, Aaron's too) | stay the person's own applets, with their card; Notes labels them "your copy of Parachute's Capture". The bar now leads to Parachute's own, whose drafts are its own: a draft kept by the copy stays with the copy | their call |
| A vault's address and a note opening in the plain views, for a bundle whose home is the list too | Vault, wherever the open bundle keeps Parachute's own; a bundle that leaves it out uses a Vault copy in the home, as before | now |

## What a newcomer on Parachute Cloud sees

Until Cloud runs its PR (the Parachute app's reserved client, ParachuteComputer/parachute-cloud): its two pages, *see
your vaults* and *read and write your home*, say "Connect Vault app on Android" (or "on a Mac", and so on) under "Unverified app", because the
app registers itself there. With it, they say "Connect Parachute" and nothing about unverified (the app reads Cloud's
`app_client_id`). No card and no third page after that: Vault and Capture save at once.
