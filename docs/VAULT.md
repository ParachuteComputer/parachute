# Vault: Parachute's own viewer

Aaron (11-20): *"a really good default vault viewer applet that ships from parachute … Tana/Notion/Airtable vibes. You can
see the records, their fields, their types, their content … This is where things open by default as well. And sharing
and such can be configured."*

Vault is one of Parachute's own applets (`applets/vault.json`, `applets/vault.tsx`; [design/PARACHUTE-SOURCE.md](design/PARACHUTE-SOURCE.md)):
it comes with the app, runs with no card at `/v/<home>/a/parachute:vault`, and writes nothing into a vault to be added.
A copy the person or their AI keeps in a vault is an ordinary applet, with its card. The study it grew from: `STUDY.md` beside this work (Tana, Notion, Airtable, Obsidian
Bases, Anytype, Capacities).

## What a person sees

| Screen | What is on it |
|---|---|
| Vaults (with more than one, or one that is someone else's) | every vault you hold, with no ticking (T-476, [ACCESS.md](ACCESS.md) "Since 11-30 Vault has no pick"): **Yours** (the main one marked *main*, one others are in *shared*), then **Shared with you** (*you can change it* or *you can read it* where its door said; with working rules shown (`SHOW_WORKING_RULES_UI` in `applets/vault/helpers.tsx`, off since T-657), **Rules changed · Read** or **Working rules · Read** when they need a read, opening the vault's account page; one on another Parachute *on <host> · through your AI*, with **What your AI may do there**). A vault this device hasn't opened says *not opened here*, and a tap opens it for reading. A vault made somewhere else (the Cloud console, another device, an AI) shows here when you come back to the app or open the list: no tick, no reload. **Search all vaults**; **New vault** (below); **New note**, which goes to your main vault, as the list says; **Hide a vault**, and the **Hidden** line to show one again. A phone opens on the vault you had open, with **Your vaults** over its name to come back to this list. With one vault of your own and nothing shared there is no list: Vault opens on **Notes** |
| A vault | under its name, who sees it: *Yours* for one of your own (*Yours alone* or *Shared · Ines and you* once its Sharing screen has read who is in it: the line itself asks the hub nothing), or *Shared* for someone else's; a vault someone else shares that you may only read says *You can read this vault* where New note would be (else New note, and the first change asks for write, as in your own). **its notes**, as a notes app shows them (Aaron, 11-27: "Good simple defaults like an apple notes"): the folders that hold notes of no type first (Aaron, 11-30: AIs file most notes as `Folder/Title`), each a section that folds, with how many notes it holds, folded until you open it; the vault itself lists them (core's `aggregate[group_by]=folder`, one read, so a folder is never missing because its notes are old), and a folder reads its own notes when it opens, a page at a time with More under them, after the folders in it, each the same (T-476: an import's Meetings and Ideas inside its `Notion/<workspace>`; a folder that is all its parent holds shows open; parachute-core#194). Under the folders, the rest, newest first, each with its first words and when, told in stretches (Today, Yesterday, Last 7 days, …), older ones as you scroll: a note outside any folder (a note written here is one of them: Notes/ is no folder), and typed records, which keep browsing by type (one that sits in a folder shows in it). A vault whose core can't group by folder (before the folder aggregate, parachute-core#188) keeps its notes as one list. On a computer the first note on the list is open beside it. A search. **Who made what** (T-641), in a vault others are in (someone else's, one of yours Sharing says others are in, or one whose notes someone else made): each row starts with who made it (*You*, *Bo*, *Bo's claude*; a note from before the vault kept who wrote what says what is known of it: *Imported*, *Starter note*, *Before sharing*), and **Made by** under the buttons offers *Everyone*, *You* and each person seen, each followed by their AIs, so *Bo* (what Bo wrote himself) and *Bo's claude* (what his AI wrote) are apart. A choice is one list, newest first, across folders: the hub's `created_by` (and `created_via` for one AI) on the vault's list read, `/api/records` (`/api/notes` on a 0.8 hub); a person alone leaves out what their AIs made. Who is in it is learned from the vault's newest 100 notes, one read a visit, and from the lists as they are read; names come from the hub's `names`, and the rows are drawn again when they do. One of your own alone shows neither: no names on rows, no Made by. **New note**: one tap, the caret is in it, and what you type is kept as you go (no Save) and names the note by its first line (`Notes/<first line>`, so a `[[first line]]` link finds it; a name already taken gets a number, ` 2`): the note is made once that line is finished (a line under it, or Done or Back), so a pause mid-line doesn't name it, and its words are on the device meanwhile; nothing is in the vault until there are words. A tap opens a note: beside the list on a computer, in its place on a phone. One step away, on three small buttons: **Types and tables**, **Changes**, **Sharing** (a person with one vault also has **New vault** among them). An empty vault you may write in welcomes you (T-476: new vaults start with no notes, and the docs at parachute.computer took the starter notes' place): a line on what a vault is for, then **Start here**, each a tap: **Write a note**, **Capture** (in your main vault, where it adds), **Connect your AI**, **Open Applets**, and **Read the five-minute guide** (parachute.computer/docs/use/start). The first note takes its place. One its door lists as shared with you (Parachute Cloud's shared vaults) says only *Nothing written in <name> yet*, with New note (or **Write a note**): your AI doesn't reach it through Connect (T-629). The plain view (`?with=vault`) and Notes say the same (src/frame/views/EmptyVault.tsx) |
| New vault | **New vault** on the list of vaults, among a one-vault person's buttons, and in Settings (beside *Add a Parachute* and *Accept an invite*), opens one screen, `/vaults/new`, that asks **Who is it for?**: *A separate space (for people, clients, or an AI)* (the first choice: anyone or any AI given access sees only this vault, never your other vaults) or *Just me, for a topic*. The topic choice offers a folder in your main vault instead and opens a new note in it. Otherwise: its name (made into a vault name, so "Podcast" becomes `podcast`; the name is part of its address and can't change) and an optional **What it's for**, told to your AI. **Make the vault** makes it on your Parachute and opens it here on its **Sharing** screen, to invite people or connect an AI. On Parachute Cloud the name follows Cloud's rule (2 to 63 letters, digits and hyphens; an underscore becomes a hyphen), and names are shared across Cloud, so the screen says to make it yours. A name Cloud refuses comes back to the form with what was typed, the refusal under the name. On a box (a hub you run) it needs your key, since the hub makes it on the key's word; without the key the app says to make it on the Parachute's own page. On Parachute Cloud it uses a sign-in that shows no page on Cloud's own web app |
| Vaults made elsewhere | A vault made in the Cloud console, on another device or by an AI is listed *not opened here* when you come back to the app or open the list. On Cloud the app asks with the sign-in it holds for one of your vaults (`GET /account/vaults/<vault>/listing`, cloud #488); only Parachute Cloud itself can make a listed vault open as *yours*. On a box without your key, a vault made later lists under **Shared with you**, unless your sign-in found you run it (you said it is yours, you reach every vault, and one has no one else in it): then it lists as yours, with **Download my vault** (T-700 R3). A tap opens it: the hub asks once; Cloud's own web app shows no page |
| Share this folder | On an open top folder of one of your own vaults. One screen shows what moves (how many notes, the first names) and what doesn't carry: links to them from the old vault stop working, and their history stays in the old vault. Notes with pictures or files attached can't move yet and are named before anything moves. **One button** makes the vault, moves the folder's notes into it and opens its **Sharing** to invite people. Words, fields, types, tags and dates carry |
| Move or rename | On a note, **Move or rename**: a new name (a note named by its first words, its path an id, as New note made them before 0.9.1, keeps being named by them), to another folder of its vault (the same note with a new path: links and history kept), or to another vault you may change (a copy there, then the original deleted only once the copy is there; links from the old vault stop working; a published note must be unpublished first; attached files don't move yet) |
| Types and tables | the vault's types, each with how many records it has and its fields; its tags; a search; **New type**; **Add a pack** (**Packs** once it has types); **From ChatGPT or Claude** (in a vault of your own: **Start now**, below); **Import from Notion**; **Parachute's own** (the records the app keeps for itself here: settings, approvals, saved views; out of the notes and search until asked for); its address under **Details** |
| Start now | `/v/<vault>/start-now`, the app's own screen (`src/views/StartNow.tsx`), for someone moving off ChatGPT, Claude or Gemini: a question to copy to the old AI, a box for its answer, which AI it was. What looks like a key is replaced with `[key removed]` as it is pasted, before it is kept anywhere, and what may be private (a password, a card number, a long token) is counted, shown and left (`src/kit/keyCheck.ts`). **Save** makes an ordinary note, *About me (from ChatGPT)*, whose first line is *Written by ChatGPT on 22 December, checked by me.*; a name already taken gets a number, and nothing is written over. Then a line to copy for the new AI, and **Connect an AI**. The words wait on this device until saved |
| Packs | **Installed packs** (version, when, **Update** when the app ships a newer one), and Parachute's own to add with one tap (Core types; Clients and sessions; Reading list; Library): what each adds, then **Add**. What it added, and what it left as the person had it, said in plain words ([PACKS.md](PACKS.md)) |
| A type | its records as a table: the type's fields are the columns, a header's tap sorts by it, the first column stays in view as the rest scroll across. **Filter** (a field's value; on a text field, words anywhere in it, any case: "Lena" finds "Lena Brandt", among the records read so far, with **Read more**), **Group** (by a field), **List** or **Table**, a search. Saved views as tabs. **New …** adds a record of the type, starting from its default template when it has one ([PACKS.md](PACKS.md)). A record opens beside the table on a computer, in its place on a phone |
| A record | **its words first**, read as written: a tap in them only reads (selects, follows a link: Back comes back to this note where you were reading; a `[[link]]` to no note is drawn dashed and says *No note named … yet*). One quiet bar held at its head says where it is and when it changed, with **Edit** (or the E key) and, on a computer where the notes stay beside it, a small panel button (or the S key) that puts the list away so the note has the page, and brings it back (kept on the device, T-762); writing starts at the line you were reading, the caret at its start, and the page doesn't move. A picture attached to it that its words don't show is drawn under them in the same frame as a picture in the words (its name and size under it; never twice), a tap on any picture opens the app's viewer among all of the note's pictures (Close, Escape or a tap outside closes it), and its other files are listed under **Attached** (an SVG too: a document to the app, not a picture). Kept as you go, the bar says **Unsaved…**, **Saving…**, **Saved**; **Done** (or Escape, or Back) reads them again at the same place. Words not yet in the vault are kept on the device too and come back the next time the note opens (**Restored unsaved draft**). A type or tag is taken off (×) only while writing. Words changed somewhere else while you wrote are never written over unasked: your words stay, with **Keep mine** and **Use theirs**; leave with neither chosen and yours are kept as a note of their own. A published record's words are saved when you say (**Save**), since each change to it asks on the app's own sheet; **Cancel** (Escape, Back) with words not saved asks **Discard changes?** first. **Use theirs** keeps your words as a note of their own. A `.csv`, `.yaml`/`.yml` or `.json` record (T-625) says so in a quiet badge, on its row and at its head, and reads as what it is: a CSV as a table (its rows and columns counted; a header's tap sorts, numbers as numbers; 500 rows at a time, with **Show more**), YAML and JSON as their keys and values, each with **Source** and **Copy**; one that doesn't parse shows its source under a line naming the problem. Its words are written in a plain monospace box and saved with **Save** (a JSON one also has **Format**), only when they parse: otherwise they stay, with the problem named (the plain view's editor, `src/views/NoteEdit.tsx`, does the same). Code and the app's own records offer no **Edit** (the hub refuses those changes anyway). With working rules shown (off since T-657: a `skill` note is then a note of that type, as any other), for a vault's owner viewing a plain note, **Use as working rules** (T-641 A2) opens a review panel showing the full plain text, a `"last changed by <Name>, <time>"` note when someone else last edited it, and a required one-line description; it requests temporary managing sign-in (`vault:<v>:admin`) when not held and submits one admin write guarded by `if_updated_at` and `if_skills_rev` (never silently retrying on `409` and never pinning the owner via `PUT .../brief`). A record already used as working rules shows a quiet indicator instead. What it links to and what links to it (each with how: "author", "mention"; from core's schema 35 by the record's title, a link to no record by its words, and a line for what wasn't sent: docs/design/SHAPES.md) sit at the foot of its words, while it is read. Under one line, **Fields, history, sharing** (open for a record of a type or with fields, and beside a table; closed for a plain note): its fields, changed where they stand (a choice from the type's list, a box for yes or no, a number, a date; a reference to another record by its path, many as a list of paths, a path that holds a comma kept whole in `[[ ]]`; read, and in the type's table, a reference reads as the record's name, never `[[ ]]` or folders), its types and tags, its history (each change, by whom: an AI by its key's name; tap one for its before and after, and **Put it back**), **Make this a template**, and **Publish** |
| Changes | what changed in the vault in the last 7 days (**Older changes** reaches back further), newest first, each writer's run of changes together under its name ("Claude"; "You, here"; "You, on your phone"; "The Notion import"; "Bo"; on a released core, "You, in another app" for a write for your own account by a key with no name, "Someone else on your hub", or "An app without a name", with a line saying the hub doesn't tell which). A run is one writer's, told apart by which writer it was, not by its name, so two apps both named "Claude" are two runs ("Claude", "Claude (2)"). Each change says what it did ("serves 2 → 4, the words") and opens to its before and after: fields, the words line by line, a move, links added or gone. **Put back “Soup”** for one change (each names its record, so two side by side never read alike; a long title is cut short on the button and whole in its name for a screen reader), or **Put all 4 back** for a writer's run (never another writer's changes): each record goes back to how it was before the run's first change to it, a record the run made is taken away, and one it deleted comes back. The number counts records, so when a run has more changes than that, a line says why ("Put all 6 back covers 6 of these 9 changes. Not counted: 2 already put back, 1 more change to a record already counted"). When a record changed again after, it says so first. A run that crosses the end of what one read holds (an AI's burst of 26 changes, say) is read on to its end by itself, with no tap on Older changes: until it is whole its button says **Put back these 20** and a line says "Reading on to the end of this run…", then **Put all 26 back**. It reads at most four more pages (about a hundred records); a run longer than that keeps **Put back these 100** and says "More of this run may be in older changes.", as the oldest run on the page does. Home says it in a line: "Claude changed 4 things today", with **See what changed** |
| Sharing | **Who reaches** the vault, in one list: **Connect an AI** (its address, or **Give an AI a key**: its name; read, or read and change; every type or some; the secret shown once with its address on the app's own sheet) and **Invite someone** (a link to send; on Parachute Cloud, by email: their address, what you call them, can change or can only read) at the top. Invite someone says in plain lines that everything in the vault becomes visible to the invited person (and when it is currently your main vault, notes that your own notes will need another private vault, with **Make a private vault**) and how each of you appears; before your first invite it asks *Your name, as the people you share with see it* (T-641), kept on this device, sent with each invite (`from`), and on Parachute Cloud kept on your account (`PUT /account/display-name {display_name}`, read back with `GET /account/summary`; a Cloud that omits `display_name` or answers 404 leaves the device's name standing). **Change your name** is beside it; on Cloud it is also under Settings › Your account. The invite's accept screen says *You'll appear as <name> here*; then **AIs and agents**, **Working rules** (only with working rules shown, off since T-657; for the owner, when `GET /api/skills` is supported: how many working rules exist, noting that your AI uses them), **People** (you, each person by the name you gave them (with working rules shown, a quiet line when Cloud reports whether their AI uses the vault's working rules), invites nobody took yet with **Take back**), **Apps and devices** (this app, **Read only**; the applets allowed here on this device, **Revoke**; Parachute on your other devices; app keys), and what anyone with a link can read. Each row says what it reaches (reads; reads and changes; to which types; until when; when last used) and has **End**; what was ended stays in the list, said so. AIs, other devices and app keys show after **Show them all**; people show at once to the vault's owner. On a vault someone shared with you on Parachute Cloud, Sharing has **What your AI may do here** (opening Cloud's page where they set what their AI may read and write in it; with working rules shown, their state underneath), **Take a copy** and **Leave** (so does the vault's row in Settings, which a guest with no vault of their own uses). **Invite someone**, **Show them all**, **Make the key**, **End**, **Publish**, **Revoke**, **Read only** and **Use as working rules** each ask on the app's own sheet first, naming what they grant or take and the vault's host |

What an AI writes shows as it lands: the type's table, an open record and Changes follow the vault's live changes (the
hub's subscription, not a timer).

**Moving inside Vault** (T-476 coherence, 12-01). Each screen opened past a vault's notes (a note, Types and tables, a
type, Changes, Sharing, its applets) is a step of the app's history: the app's ‹, the
browser's and the phone's Back close it, back to the screen under it, and the ‹ names that screen (*‹ Kitchen*,
*‹ Types and tables*). Vault holds them with the kit's `onBack` and draws no "← Notes" of its own (until
12-01 it did, beside a ‹ that did nothing there). A note a link from elsewhere in the app opened is not: Back goes back
there; one a link from outside opened (nothing behind it) is, so Back from it is the vault's notes. A tap on **Vault** on the bar while in it closes them all: the vault's notes, at the top.

## Who reaches a vault

Sharing answers "who and what reaches this vault, and how do I stop it" in one list, and ends any of it with one tap
(T-476; core's 1.0 grants slice, `docs/SPEC-1.0-grants.md` §7.3 and S10 in parachute-core). Parachute's usual case is
you and your AIs and agents, each with its own key, so they come first; then people; then apps and devices.

- **Asking.** The app holds no admin anywhere ([design/SCOPES.md](design/SCOPES.md)). **Show them all** asks the hub,
  once (the app's own sheet, then the hub's page or its key door), for the vault's admin (from core 0.9.0-pre.3 the
  hub draws that box unticked for every app, so the person ticks it; the sheet says so), and holds it in this tab's
  session only, for Vault alone: never as the vault's token, never refreshed, and ended at the hub (its access and
  refresh tokens) when the person leaves Sharing, when the shell leaves or hides Vault, when the page goes, or after the
  hub's 15 minutes (`src/vault/manage.ts`).
- **On Parachute Cloud** there is no **Show them all** (T-476 sims: it asked for the admin tick twice and still never
  listed what Cloud connects). One line says the AIs and apps connected are on the account page, with **Settings › Your
  account**, which goes to that group of Settings; its **Connected AIs** opens Cloud's account page, where each vault
  lists them with **Disconnect**.
- **The list** is the hub's (`GET <hub>/account/vaults/<v>/statements`): every credential that reaches the vault is a
  row, by name: a key made here, an AI or app connected by OAuth (with the name it registered), this app on another
  device, a key that reaches several vaults. Each says what it may do (reads; reads and changes; manages; downloads a
  backup), to which types (every type, or the ones named) and until when, and when it was last used. The hub says who
  each is for (`kind`): a key made with **Give an AI a key** is an agent's, so it is listed under AIs and agents, as
  is anything that connected at the AI address by OAuth (Claude, ChatGPT: any app but Parachute itself). A key or
  token someone you share with made says whose it is ("Wes's · …").
- **A person is one row.** Someone you shared the vault with is one row (`by: "self"`, their key), by the name you
  invited them by, with every sign-in of theirs in it: their Parachute on each device is never a row of its own. The
  vault's owner sees people at once (read with their key, `vaults.people`); the hub's list adds when each last used it.
- **Nothing twice.** Each person, key and app is in one group, once.
- **A key for an AI.** Its name (its writes read `key:<name>` in Changes), read or read and change, every type or some.
  The vault keeps the grant and checks every request against it: a key for `recipe` reads and adds recipes and gets
  nothing of a `journal` record, by id, search, links, counts, files or history (`POST <hub>/account/keys` with
  `types`). The secret is shown once, with the vault's own MCP address, on the app's own sheet: the applet that asked
  (Vault, or any applet with `sharing`) never sees it.
- **End** revokes it at the hub and ends the vault's grant: its next request is refused, its live socket closes, a file
  ticket it was given is spent no more (`DELETE <hub>/account/vaults/<v>/statements/<id>`). On a person it ends their
  membership, not one sign-in: every credential of theirs for the vault, and they can't sign in to it again (as
  `revoke-access`). The row stays in the list, said ended, until you leave Sharing.
- **A hub without the list** (an older core, Parachute Cloud for now): Sharing asks the hub, with no credential, whether it
  has the list, and where it doesn't keeps the line that the hub lists them, offering nothing it can't do.
- **Not yet:** a key can't be narrowed after it is made (end it and make another); one key reads and writes the same
  types (no read-one-write-another); a key that writes on behalf of others is the owner's to make, on the hub; a grant
  sees no history until versions record their types (core #114/#115); Parachute Cloud has no typed keys or list yet
  (core `deliberate.json` `typed-keys`); an app older than level 6 says to update before it opens Vault.

## Changes

Notion names the gate to letting agents write: "no good way to preview or audit changes". Changes is one view over the
history the vault already keeps, not a second record of it (`src/applet/changes.ts`):

- **A change** is a kept version: version *k* holds the record as it was before write *k*, stamped with that write's key
  (`via`: `key:claude`) and person, so its after is version *k+1*, or the record as it is now. A burst of writes by one
  key within 15 minutes is one version (core's burst rule), so it shows as one change. A record made since is a change
  of its own (no version before it); a deleted one is its tombstone, found through `GET /history/deleted` (write
  access may list it since core T-476).
- **Putting back is a change too.** One change: `POST …/restore` to the version before it (`vaults.restore`), to the
  record as the hub has it now; a record the AI made is deleted (`vaults.remove`; its tombstone is kept). The vault
  records it as a restore by this app's key, so the record's history shows "Put back by You, here" beside
  the AI's change. Nothing in history is rewritten.
- **Names.** One rule wherever a writer shows (Changes, a record's History, its made and changed by, a home applet's line;
  changes.ts `writer`). This device's Parachute is "You, here". An app connected over OAuth writes as a key of its own
  (`key:<client id>`), and the vault lists its writers (`GET /api/writers`, read once a minute at most per vault: each
  stamp with the name the person approved on the consent page and its kind), so it reads "Claude (an app)". A name is
  the app's own choice (its `client_name`), so it is never shown bare: always with the app mark, "(an app)". One that
  could pass for something else isn't shown at all, and the writer reads by its stamp ("An app (3f2a0000)"): letters of
  two scripts ("Yоu" with a Cyrillic о), an invisible or format character, the app's own words even with accents
  ("You…", "Your…", "Someone else…", "The … import", "An app…", "Not recorded"; the screens say no write "Not recorded":
  one the hub stamped no writer on reads as what is known, *Imported* where its tags or fields say an import brought it,
  *Starter note* for a guide a new vault starts with, else *Before sharing*, or *Original note* in a vault of yours
  alone; never a made-up name, and nothing is written back to it, T-641), or the name of someone of the vault
  ("Bo", "Bo's Claude"). Two writers shown alike on one screen are numbered by which changed something there first,
  over all the screen shows (after Older changes too; a record's History with its maker): "Claude (an app)", "Claude
  (an app) (2)". Only the app makes a "You…" label, and only on the vault's word: kind `person` (on Parachute Cloud,
  stamped only for Parachute's own web app; on a box, a key a person holds), named by an app or by no more than its
  client id, written for no one stamped, for your account, or for the person the vault says is you. Its device comes
  from the app's own name pattern ("Parachute in Chrome on Android" is "You, on your phone", an Android tablet too;
  "Parachute in Safari on a Mac" is "You, in Parachute on Mac"); else "You, in another app of yours". Such a key for
  someone else is their name, or "Someone else's Parachute". A name alone never makes a writer you. A key minted with a name, `key:claude`, is `claude`, though a box says `person` of
  it too. The making of a record an import made is "The Notion import" (its receipt lists the record and was written
  by the same writer; one read of the 20 newest receipts with their fields, a minute); an import another writer wrote
  says whose: "The Notion import, by Claude (an app)". A receipt's name passes the same rule as an app's, else "An
  import". A record opens at once with the stamp's words while the writers are read,
  then draws again with their names. What was kept of a vault's writers goes with its sign-in (sign-out, the vault
  removed, another account). In a vault shared with someone, their writes read as their name ("Bo"), and their AI's as
  "Bo's Claude": the hub names a vault's people by the stamp their writes carry (`/account/vaults/<v>/names`;
  [design/SHARING.md](design/SHARING.md)). A released core lists no writers (404): there an OAuth app is "An app
  (0f8a6c2e)", and Cloud's writes "You, in another app", as before. What Cloud says rests on core
  [#185](https://github.com/ParachuteComputer/parachute-core/pull/185) (the writers list, a key per OAuth app) and a
  Cloud PR to come (kind `person` for its own web app only).
- **What it reads:** the 20 records changed most lately, each with its versions, and the 12 deleted most lately,
  six reads at a time; **Older changes** reads the next of each (one read costs at most 34 of a frame's 60 reads in ten
  seconds, charged before the first read, and two more once a minute for the writers and the receipts). A run that
  crosses a page's end is read on by itself the same way, one page per ten seconds, four at most (each read says how late an unread change can be, `until`, so the screen knows which runs are whole). A change's two sides as it shows them (`vaults.compare`), the first ten behind
  the list, kept until the record changes. While an AI writes, the list is read again at most every eight seconds. Home's
  line is lighter: per vault, one read of what changed today, one of what was deleted, four deletions' tombstones at
  most, and the writers and the receipts, kept a minute (six vaults, with the recent notes, fit a frame's 60 reads); it waits four seconds at most, then shows no line rather than hold the notes
  back, and a vault it couldn't read makes its count "4+".
- **What it shows of the app's own records.** An applet's code, settings, approvals or saved views changed by another
  writer (an AI with a write key) show, marked the app's own, and aren't put back here. This device's Parachute keeping
  them isn't shown; another device's Parachute keeping them is (it signs in as another app: "You, on your phone" where the vault says it is yours). Home's count leaves
  out the app's own keeping, on any device; an applet's code an AI changed counts.
- **What putting back can't do.** It never overwrites a write made after the list was read: the record's `updatedAt`
  must still be what the list saw, else it says "It changed again since you looked" and reads the list again. Putting a
  record back restores its words, fields and extension, not its place (core keeps a later move); it says so. A deleted
  record comes back at its tombstone's place, or not at all when another record is there now ("another record is at its
  place now"). Taking away a record is a plain delete, and `vaults.remove` does only that: a record another app or AI made
  (its `createdVia` is a writer other than this device's Parachute), or one a put back re-made from deletion, in a vault
  that keeps history. The person's own records (made here, or with no maker recorded) go only after their yes on the
  app's own sheet: a note's Delete in Vault (T-700). The sheet promises no put back (whether the vault keeps history
  now, the hub doesn't say: gap 12), and the note is read again after the yes: one changed while the sheet was open
  isn't deleted.
  Core's DELETE takes no `if_updated_at`, so a write in the moment between that read and the delete goes with it (its
  tombstone keeps it). Which change a later put back
  undid isn't kept by the vault, so a change shows "put back since" when the record's very next change undid it, or this
  device put it back.
- **Refused as in a change** (`vaults.update`): code, an applet's, a component's or the app's own records are never put
  back here; what comes back published, or a change to a published record, asks on the app's own sheet first.

## How it is built

- **Two words in `fields.app`** ([WRITE-AN-APPLET.md](WRITE-AN-APPLET.md)): `vaults` (see every record in the vaults the
  person gives the applet, and change records there where the person lets Parachute change them; any other vault is
  refused: [ACCESS.md](ACCESS.md) proposal 5) and `sharing` (what reaches each vault;
  and, each after the person's yes on the app's own sheet, which the applet can't draw or answer: publishing a record,
  taking an applet's access back, making a vault read only). Each is a stressed line on the card and part
  of the asks' hash, so adding one asks again. An applet in someone else's vault asks the app for nothing, as before.
  Code: `src/applet/modules/vaults.ts` (what is allowed, checked on every call), `src/shell/vaultsDeps.ts` (the shell's
  answers), the kit's `vaults.*` calls.
- **What it never changes**, whatever its card says: code (HTML, TSX, JSX), a record carrying an applet's, a
  component's or the app's own name (`applet`, `component`, `parachute-*`), or anything in `Applets/`, `Parachute/` or
  `.parachute/`; it never gives or takes away such a name, nor publishes (the `publish`/`published` tag or field: only `sharing`'s
  publish, after the sheet), and a change to a record that is already public asks on the sheet first.
  A change is to the version it was judged on (`if_updated_at` must be the record's as read; a new body also passes `if_body_rev`, the read's `body_rev`, so a transcript or a trigger that wrote the body without moving `updatedAt` is a conflict, not written over. The app gives every record read with its body its `body_rev`, as core makes it: `src/vault/bodyRev.ts`). Saved views are the one exception it keeps for itself:
  records in `Parachute/Views/<type>/`, tagged `parachute-view`, their settings in one field, `view`.
- **Changing a vault Parachute only reads** is refused before it is sent, and the person is asked (the hub's page), as a
  note's Edit is ([design/SCOPES.md](design/SCOPES.md)).
- **5,000 records**: a type's records are read 100 at a time, sorted and filtered by the hub (a field's sort and an
  `eq` filter work on any field); the table draws only the rows near the screen and reads the next page as its foot
  comes near. Measured: `e2e/viewer5000.spec.ts` (opt-in, `VIEWER_5000=1`).
- **Kit parts** added for it, for every applet: `Table` and `Fields` (`src/kit/parts-data.tsx`).
- **Core 0.8** has no types: Vault shows a tag with a schema as a type and a type's change as a tag's. That path is
  unit-tested against 0.8's words (`src/applet/vaults.test.ts`); Vault's e2e runs on 0.9 only (on 0.8 it skips), so it
  is not yet exercised on a 0.8 hub.

## Where things open

- **A record no applet opens** (no applet's `opens` claims its type or a type above it, or the person's "Always" for
  its type is the vault view) opens in Vault, when Vault is in the home vault and allowed on this device:
  `/v/<vault>/n/<id>` carries on to `/v/<home>/a/<Vault>?vault=<vault>&record=<id>`, which Vault hears as its launch.
  A record an applet opens still opens there; nothing about open-with changed.
- **A tap in an applet on such a record** (a row's `link.open`, a note link) goes straight to Vault's address: the shell
  decides it at the tap as the note's route would (`open/resolve.ts`), from what this device read before (the copies,
  `vault/readCache.ts`), so the record shows without the note's route starting first. Only for Parachute's own Vault
  (its code is the app's), and only when no applet claims the record as the copies have it: a stale copy can then only
  show the record in Vault, never run an applet. A record an applet claims, a choice to ask, or a line to show goes
  through the note's route, which reads the applets as the hub has them now (`e2e/openwith.spec.ts`, "a tap in an applet").
- **A vault's address**, `/v/<vault>`, carries on the same way, to that vault in Vault (decided once per visit: a Vault
  the home's read finds late doesn't take over a plain view being read). `/v/<vault>?with=vault` (and a note's `?with=vault`) is
  the plain view, asked for: the way back when Vault itself won't do.
- **Where the open bundle leaves Parachute's own out** (`"publishers": []`, or a bundle of the person's own that doesn't
  name them), the plain views stay. That, and `?with=vault`, is the way back if Vault itself breaks (docs/NAVIGATION.md,
  "A way back").
- **Listed by default**: the starting layout's bar has **Vault**, and Applets lists it first under **From Parachute**. Aaron's own bundle gets it
  only after his yes: a bundle with no default offers Parachute's own only once its record names them.

## What the shell gave up (subtract)

| Was | Now | Goes |
|---|---|---|
| The plain vault view (`src/frame/views/VaultView.tsx`) as where `/v/<vault>` lands | Vault; the plain view stays only as the fallback above | now |
| The plain note view (`src/frame/views/NoteView.tsx`) as where a record no applet opens lands | Vault, which shows its fields, types, links and history; the plain view stays only as the fallback | now |
| A typed record's fields in the note view (the typed worker's, T-476) | Vault's record view | once Vault is the default everywhere; the note view keeps them as the fallback |
| A record's history as a list of versions, each read as it was ("As it was before …") | the same versions as changes, each with its before and after and **Put back “…”** (one view: Changes and a record's History are the same rows) | now |

The two plain views are not deleted: a person whose devices haven't allowed Vault yet, or whose Vault won't start, still
reads their notes. They go when Parachute's own applets load from a trusted source and need no card (a later step).

## Gaps, said plainly (proposals for core, not built)

1. **Who can reach a vault.** Built (T-476): "Who reaches a vault" above. Left: Parachute Cloud's twin.
2. **Defining a type's fields.** With core #139, `PUT /api/types/<name>` takes the typed work's rule on REST too: write
   may define a new type, and add fields to a type it made. Add a pack uses it ([PACKS.md](PACKS.md)). **New type**
   still makes a type with its first record, and a field is added to a record; changing a field of a type someone else
   made stays admin's.
3. **Per-record sharing** beyond publishing: none in core (`docs/SPEC-1.0-grants.md`: not built). The hub serves a
   record to anyone at `/vault/<name>/view/<id or path>` when it carries the vault's `published_tag` (`publish` unless
   the vault's config names another) or the field `published: true`. Vault publishes with the field (which every vault
   honours), after the app's own sheet; `vaults` refuses to give or take `publish`/`published` or that field, and asks
   on the sheet before changing a record that is already public. **Gap:** a vault whose config names another tag
   (only admin reads the config) isn't known to the app, so that tag could be given by a change without the sheet;
   and tags a tag-scoped key (or `private_tags`) is narrowed by are ordinary tags to `vaults`, so a change can widen or
   narrow what such a key sees. Proposal: the vault's read scope may read its `published_tag` and `private_tags`. A type
   whose schema gives `published` a default would publish what it is given (the hub fills defaults in), so `vaults`
   refuses to give such a type; a field named `__proto__`, `constructor` or `prototype` is refused anywhere.
4. **Counts per group**: `aggregate` groups only by an indexed field, so a grouped table counts what it has read.
5. **Someone else's vault.** `vaults` changes records in any vault the app may change, a shared one of someone else's
   too, among the vaults the person gave it: what it reads in one of those can be written into another.
6. **Reads a browser may keep.** The hub answers a record's read with `ETag` and `Last-Modified` and no `Cache-Control`,
   so a browser may serve a read of a moment ago again (heuristic freshness): a record just changed then reads as it
   was, and the next change is refused as a conflict. Vault's reads of the hub ask `cache: "reload"` (never a
   copy, the browser's or the app's), and every check the app makes behind a copy it kept (src/vault/readCache.ts) asks
   `no-cache`; the app's other first reads (the note
   view, the editor) don't yet. Proposal for core: `Cache-Control: private, no-cache` on `/api/*` answers.
7. **What shows first.** Vault shows a record from what this device read before, at once, and asks the hub behind it
   (lists and the types are read from the hub); when the hub's answer differs, the record view reads again (never while you are writing in it).
   A change is judged on the record as the hub has it now, never on the copy.
8. **An app's name beside its key.** Closed (T-476), on a core with the writers list: every OAuth-connected app's token
   gets a key of its own (`key:<client id>`, on Cloud too, where writes used to say `mcp` or `api`), and the vault
   serves `GET /api/writers` (read scope; a tag-scoped reader gets none): each stamp with the name the person approved
   on the consent page and its kind. Changes and History read "Claude", "You, on your phone" (core
   [#185](https://github.com/ParachuteComputer/parachute-core/pull/185); Cloud's part in a PR to come). Left: a released core
   (0.8.0, 0.9.0-pre.2) answers 404, and there an OAuth app still reads "An app (0f8a6c2e)" and a write by no named key
   (`api`, `mcp`) "You, in another app", "Someone else on your hub" or "An app without a name", since that stamp
   doesn't say which key it was.
9. **Types and tags aren't in history.** A kept version holds the words, fields, path and extension, not the record's
   types or tags. So Changes can't say a type was added, and a deleted record comes back without its types and tags
   (core: "re-creates it … untagged"); Changes says so before it is put back. Core 0.9.4's revisions (core #114) keep
   types, tags and links on each version and its undo by write set (#115) puts them back; Changes reads them from a
   version when they are there.
10. **Cloud.** Parachute Cloud runs an older engine: it lists deleted records only once it pins core T-412, and to write
   access only once it pins T-476, so Changes on Cloud shows edits and new records, and says deleted records aren't
   listed. A record put back from deletion reads as changed then only from core T-476 (before, it kept its old
   `updatedAt`, and Changes would lose sight of it).
11. **Who made a deleted record** isn't kept (its row is gone; versions keep when, not who). So a record an AI made and
   then deleted comes back with "Put all back" of that run, with nothing said on the run; opened alone, the deletion says
   when the record was made, if that was the same day. Core 0.9.4's write sets
   (#114/#115) know what a set made, and undo leaves it deleted.
12. **A hub with history off** keeps no versions: Changes shows only records made since, and taking one away can't be
   undone. History is on by default.
