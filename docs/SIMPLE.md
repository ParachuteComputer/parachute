# Parachute's own starting layout

What the app opens on when nobody has chosen anything: Vault alone on the bar as the home, and beside it the app's own two
places, **Applets** and **Settings**. For a person who keeps notes on Parachute (Parachute Cloud, most often) and wants
them on their phone: their vaults and notes, and a way to connect their AI. No rooms, keys or approvals. It is the same
Parachute app with a smaller set of screens. Its id is `start`; it has no name on screen (the chooser calls it
"Parachute's own").

**Which applets, and why.** Parachute's own applets ([design/PARACHUTE-SOURCE.md](design/PARACHUTE-SOURCE.md)): they
come with the app, run with no card and write nothing into a vault to be added. Vault is on the bar. **Applets**
(`/applets`, always last on the bar before Settings, on every setup) lists every applet: **New** first, then the
person's own, newest first, then **From Parachute** (Vault and Capture), each with **Pin** and **Make it
mine** ([design/PARACHUTE-SOURCE.md](design/PARACHUTE-SOURCE.md#make-it-mine)). It leaves out **Rooms** and approval
cards (they need a relay, a key and an agent), **Mail** (a mail gateway that checks a key's signature; a Cloud account
has neither), the agent's applets (accounts, areas), Matrix, and the key and pairing screens. An applet the person or
their AI writes into their home shows in Applets, where its card asks; one their AI made is also on the bar by itself, marked **New**, until they pin it or say **Not now** ([NAVIGATION.md](NAVIGATION.md#pinning)).

## What a person sees

| | Where | What it does |
|---|---|---|
| **Vault** | the home (`/`) | Parachute's own viewer ([VAULT.md](VAULT.md)), opening on the home vault's notes as a notes app does: the folders that hold plain notes (each reads its own notes when opened), then the rest newest first with their first words, a search, **New note** (one tap; kept as you write; its first line names it), a tap to read a note and **Edit** at its head to write. One step away: types and tables, Changes (what your AI changed, with **Put it back**), Sharing, and the applets in the vault. With more vaults ticked for it, **Your vaults** and a search across them come first. Each vault the sign-in didn't read is a line in Settings, not here. |
| **Applets** | the bar | Every applet, as above. Pin the ones you want on the bar. |
| **Settings** | the bar | **Your AI** (the hub's one address for an AI, `https://…/mcp`: every vault you give it there, with **Copy**, how to add it to Claude and ChatGPT, what to ask it for next, and each vault's own address under **Just one vault**), **Your setup**, your Parachutes, and each vault the sign-in didn't read (**Open letters**). |

**Connect is a screen, not an applet** (`src/views/ConnectAI.tsx`, `/connect`). It opens from Settings → **Your AI**, from the
*Connect your AI* row in an empty Vault, from Start here in Applets, and from a bar's `{ "screen": "connect" }`. It shows the
hub's one address with **Copy** and the steps for Claude, ChatGPT and Gemini. The old line at the top of Vault (*Your AI isn't
connected yet*) is gone. Capture is in Applets, one tap to pin.

**Capture works with no AI and no setup** (T-568, T-593). Written or said, a capture is one note of its own, named by
its first words (a voice note: *Voice note* and when; its list calls it by its length, then by its first words once they
come). It lands in `Inbox/` unless a mode says otherwise: the pill beside **Say it** (*→ Inbox*) picks *Journal*
(`Journal/{year}/{month}-{day}/`, tagged `journal`), *Work log* (`Work/`), *Brainstorming* (`Brainstorming/`) or one of
the person's own (**+ Add mode**). It can be picked before writing, while writing or recording, and after: *Saved to
Journal* under the box, and each capture in its list, has the mode it is in; a tap moves that one note to another mode's
folder and swaps the mode's tags and type, keeping the rest. The pick holds for this sitting; Capture opens on the default
again. No note is appended to and no copy is left behind. **Settings** (its top right) adds, edits, orders and removes
modes and chooses the default, kept in the vault as the note `Parachute/Settings/Capture`
([WRITE-AN-APPLET.md](WRITE-AN-APPLET.md#its-settings)), where an AI reads them too; an older `Settings/Capture` (a
folder, a type, a tag) becomes the default mode. That sheet keeps **Open**, **Move to…** (a folder, a new name) and
**Make it a…** (a type).
Beyond `Inbox/` it works through `vaults`, held to the one vault it works in.

Vault and Capture are Parachute's own applets (`applets/vault`, `applets/capture`), at
`/v/<home>/a/parachute:<name>`. Settings → **Your setup** shows the chooser only when there are two or more setups, and
**See what a new person sees** (this device only; it writes nothing, and while it is on every change says to turn it off first).

On a phone's first run the first choice is **Start with Parachute Cloud** (an email, no key), then **Sign in with its
address** for another Parachute (your own hub, an org's, a friend's); the key's ways come after. Cloud's emailed sign-in
makes the account for a new email, so this is also how someone signs up: a person with no vault yet names their first one
in the app (**Your first vault**), which the sign-in makes on Cloud and then opens as their home ([design/ONE-SIGN-IN.md](design/ONE-SIGN-IN.md)).

## Who gets it

Everyone, until they choose otherwise. Nothing chosen means the starting layout: no setup is written at sign-in, and the
settings note's `setup` is left out. Once the settings note is read, the app writes the person's record of it by itself,
`Parachute/Setups/start` (or the older name a vault needs; [NAVIGATION.md](NAVIGATION.md#setups)); a pin, unpin or reorder changes it in place. Settings changes the choice, and so can their agent.

**Before 11-30.** A new person on Parachute Cloud got `bundle: "simple"` at their first sign-in (Vault, Journal, Capture
and Connect on the bar, called Parachute Simplified); the app's other setup was `everything` (opens on the list of every
applet). Both ids stay in `src/shell/default-bundles.json`, now named **Vault and Capture** (bar: home, Capture, the Connect screen) and **Applets first**,
and are read for people already on them until 2027-01-31 (`OLD_UNTIL` in `src/shell/bundles.ts`). Nobody new is offered
them: the Settings chooser lists them only for someone on one. After that date a choice of one opens `start`, unless the
person has their own record of that id. A person who never chose and pinned before 11-30 has a record of `everything`:
with nothing chosen, that record opens (their pins, their home) until they have one of `start`. A device that started a
Cloud person on `simple` before their settings note could be written (the `simple-here` flag) is still read as `simple`,
and the note made later says so; nothing sets the flag any more. The name "Parachute Simplified" and the `more=1` link
([HOSTING.md](HOSTING.md)) are gone.

## What it is made of

- **The applets** load from the Parachute source (`src/applet/parachuteSource.ts`): the copy built into the app, or a
  newer one signed with Parachute's release key. Each runs sealed in its frame and is held to its manifest like any
  applet; only the card goes. Vault sees the vaults you give it through the `vaults` word
  (`src/applet/modules/vaults.ts`): the home until you tick more ([ACCESS.md](ACCESS.md) proposal 5); Vault opens a note with `open`; Vault also follows a link in a note's words on a tap (`links`: another note by its short form or address, a web page, a mail address), as Mail and Rooms do.
- **The home** `/` goes to Vault when the open setup's `look` is `"notes"` and it offers Vault from Parachute's
  source (`src/shell/App.tsx`, `SIMPLE_HOME`). `/?with=vault` is the frame's own Notes
  (`src/frame/views/NotesHome.tsx`), the way back if Vault won't run. The Notes, Journal and Home applets are retired
  (T-582, 12-05): an old address, pin or bar entry that names one opens Vault.
- **Editing** is in Vault: **Edit** at a note's head (or E), kept as you write (each save names the version it changes, so
  words an AI changed meanwhile are never written over unasked: yours stay, with **Keep mine** and **Use theirs**,
  and are kept as a note of their own if you leave with neither chosen).
  The shell's editor (`src/views/NoteEdit.tsx`, **Keep mine / Use theirs**) stays for the plain note view
  (`?with=vault`).

## As a setup record

The starting layout is a setup record the app ships (`src/shell/default-bundles.json`, id `start`), read like any
other ([NAVIGATION.md](NAVIGATION.md#setups)): `"look": "notes"`, `"everywhere": true`, `"publishers"` naming
Parachute's source, and a `bar` of `{"screen": "home"}` (Vault). Applets and Settings are not in it: the app adds them,
last, on every bar. A record `Parachute/Setups/start` says only what it changes (the person's pins);
`"publishers": []` leaves Parachute's own applets out of what it offers by itself: the home is then the frame's Notes,
and the bar's places still open what they name.

## What this replaces (subtract)

| Was | Now | Goes |
|---|---|---|
| Notes as the frame's screen (`NotesHome.tsx`) | Vault (first Parachute's Notes applet, retired 12-05) | now; the frame's stays only at `/?with=vault` |
| Connect as a shell screen (`src/views/Connect.tsx`) | Parachute's Connect applet (11-30), then a plain shell screen again, `ConnectAI.tsx` (T-582, 12-05) | now (old screen deleted) |
| **Add Capture / Add Journal / Add Vault**: a write into the home, then a card (`shipped.ts`, `ShippedEntry`) | Parachute's own, no write, no card | now (deleted) |
| The first Save asking the hub for write, then "do it again" | the home held at write from the sign-in | now |
| A note opening plain, with **Edit** | Vault, with **Edit** at the note's head | now; plain at `?with=vault` |
| **Simplified** and **Everything** as the two setups a person picks between, `simple` set at a new Cloud person's sign-in, the `simple-here` flag, `more=1` | one starting layout, nothing written at sign-in | 11-30; the old ids are read until 2027-01-31 |
| **Connect** on the bar | Settings → Your AI, Vault's empty-vault row, Start here (the Connect screen); the line at the top of Vault went 12-05 | 11-30 |
