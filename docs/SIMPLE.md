# Parachute Simplified

For a person who keeps notes on Parachute (Parachute Cloud, most often) and wants them on their phone: their vaults
and notes, a journal, a quick way to get something in, and a way to connect their AI. No rooms, keys or approvals. It
is the same Parachute app with a smaller set of screens, and Settings switches between the two. Its id stays `simple`.

**Which applets, and why.** Parachute's own applets ([design/PARACHUTE-SOURCE.md](design/PARACHUTE-SOURCE.md)): they
come with the app, run with no card and write nothing into a vault to be added. It leaves out **Rooms** and approval
cards (they need a relay, a key and an agent), **Mail** (a mail gateway that checks a key's signature; a Cloud account
has neither), the agent's applets (accounts, areas), Matrix, and the key and pairing screens. An applet the person or
their AI writes into their home shows in Vault behind **Applets** (a fourth small button, once there is one), where its card asks; one their AI made is also on the bar by itself, marked **New**, until they pin it or say **Not now** ([NAVIGATION.md](NAVIGATION.md#pinning)).

## What a person sees

| | Where | What it does |
|---|---|---|
| **Vault** | the home (`/`) | Parachute's own viewer ([VAULT.md](VAULT.md)), opening on the home vault's notes as a notes app does: the folders that hold plain notes (each reads its own notes when opened), then the rest newest first with their first words, a search, **New note** (one tap; kept as you write; its first line names it), a tap to read a note and a tap in its words to write. One step away: types and tables, Changes (what your AI changed, with **Put it back**), Sharing, and the applets in the vault. With more vaults ticked for it, **Your vaults** and a search across them come first. Each vault the sign-in didn't read is a line in Settings, not here. (Until 11-28 the home was a separate applet, Notes, which listed notes and sent each to Vault to be read: one list now.) |
| **Journal** | the bar | The Uni app's Journal: a line a day or many, written or said, kept by day in `Journal/` of the home vault, or of the vault you pick for it (*Journal keeps its notes in kitchen · Change*, [ACCESS.md](ACCESS.md) proposal 5). |
| **Capture** | the bar | Write a line, or **Say it** (the app's own recorder): it lands in `Inbox/` of the home vault (or the vault you pick for it) as a note of its own, and a voice note gets its words from the hub's transcription. |
| **Connect** | the bar | The hub's one address for an AI (`https://…/mcp`: every vault you give it there) with **Copy**, how to add it to Claude and ChatGPT, what to ask it for next (a sentence to finish: an applet, **Copy**; the hub gives the AI the recipe), and each vault's own address under **Just one vault**. A hub without one (older, or Parachute Cloud today) shows each vault's own address. |

Each is one of Parachute's own applets (`applets/vault`, `journal`, `capture`, `connect`), at
`/v/<home>/a/parachute:<name>`. Settings is the bar's last place on each screen (and ⋯ at the top); it has **Your bundle: Parachute Simplified / Everything**,
and, behind one line that counts them, each vault the sign-in didn't read (**Open letters**).

On a phone's first run the first choice is **Start with Parachute Cloud** (an email, no key), then **Sign in with its
address** for another Parachute (your own hub, an org's, a friend's); the key's ways come after. Cloud's emailed sign-in
makes the account for a new email, so this is also how someone signs up: a person with no vault yet names their first one
in the app (**Your first vault**), which the sign-in makes on Cloud and then opens as their home ([design/ONE-SIGN-IN.md](design/ONE-SIGN-IN.md)).

## Who gets it

`parachute.bundle` in the settings note (`Parachute/Settings` in the home vault, [NAVIGATION.md](NAVIGATION.md)) says
which bundle the person's devices open: `"simple"` or `"everything"` (and `app`, its older name, until 2026-12-20).
Absent means everything, as before.

A person new to the app on Parachute Cloud gets `"simple"`: a first sign-in, on a device that had no home, to a hub whose
descriptor says `door: "cloud"`, whose home was read and holds no settings note. The sign-in holds the home at write
([design/SCOPES.md](design/SCOPES.md)), so the settings note with `bundle: "simple"` and their list of Parachutes is
written then. A settings note already there is never changed this way. Settings changes it, and so can their agent.

## What it is made of

- **The applets** load from the Parachute source (`src/applet/parachuteSource.ts`): the copy built into the app, or a
  newer one signed with Parachute's release key. Each runs sealed in its frame and is held to its manifest like any
  applet; only the card goes. Notes, Vault and Connect see the vaults you give each of them through the `vaults` word
  (`src/applet/modules/vaults.ts`): the home until you tick more ([ACCESS.md](ACCESS.md) proposal 5); Connect copies on a tap with `copy`; Notes and Vault open a note with `open`; Vault also follows a link in a note's words on a tap (`links`: another note by its short form or address, a web page, a mail address), as Mail and Rooms do.
- **The home** `/` goes to Vault when the open bundle's `look` is `"notes"` and it offers Vault from Parachute's
  source (`src/shell/App.tsx`, `SIMPLE_HOME`). `/?with=vault` is the frame's own Notes
  (`src/frame/views/NotesHome.tsx`), the way back if Vault won't run. The Notes applet stays among Parachute's own
  for bars and records that name it, until 2026-12-20.
- **Editing** is in Vault: a tap in a note's words, kept as you write (each save names the version it changes, so
  words an AI changed meanwhile are never written over unasked: yours stay, with **Keep mine** and **Use theirs**,
  and are kept as a note of their own if you leave with neither chosen).
  The shell's editor (`src/views/NoteEdit.tsx`, **Keep mine / Use theirs**) stays for the plain note view
  (`?with=vault`).

## As a bundle record

Parachute Simplified is a bundle record the app ships (`src/shell/default-bundles.json`, id `simple`), read like any
other ([NAVIGATION.md](NAVIGATION.md#bundles)): `"look": "notes"`, `"everywhere": true`, `"publishers"` naming
Parachute's source, and a `bar` of `{"screen": "home"}` (Vault), `{"shipped": "journal"}`, `{"shipped": "capture"}`,
`{"screen": "connect"}`. (A bar written before 11-28 also names `{"shipped": "vault"}`: the bar shows Vault once, as the home.) A record `Parachute/Bundles/simple` says only what it changes;
`"publishers": []` leaves Parachute's own applets out of what it offers by itself: the home is then the frame's Notes,
and the bar's places still open what they name.

## What this replaces (subtract)

| Was | Now | Goes |
|---|---|---|
| Notes as the frame's screen (`NotesHome.tsx`) | Parachute's Notes applet | now; the frame's stays only at `/?with=vault` |
| Connect as a shell screen (`src/views/Connect.tsx`) | Parachute's Connect applet | now (deleted) |
| **Add Capture / Add Journal / Add Vault**: a write into the home, then a card (`shipped.ts`, `ShippedEntry`) | Parachute's own, no write, no card | now (deleted) |
| The first Save asking the hub for write, then "do it again" | the home held at write from the sign-in | now |
| A note opening plain, with **Edit** | Vault, with **Edit words** | now; plain at `?with=vault` |
