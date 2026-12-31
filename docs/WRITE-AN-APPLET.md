# Write an applet

For a chat AI with the Parachute MCP (Claude, ChatGPT or any other), and for people. An applet is **one record** in a
Parachute vault. You make one by creating that record, and change it by updating it. There is no build step on your side:
the Parachute app reads the record, shows the person what it asks for, and runs it after they allow it.

**Single source of truth.** This guide (`docs/WRITE-AN-APPLET.md`) and the parts reference ([PARTS.md](PARTS.md)) are the
single source of truth for building applets. A Parachute hub's `docs` tool (`docs {topic: "build/make-an-applet"}`) and
`pages-and-applets` skill sync from them (`e2e/airecipe.spec.ts` checks the served recipe in the app). **Vocabulary:**
**theme** (tokens) → **parts** (the kit) → **components** (vault records) → **applets** (screens) → **setups** (which
applets, where); styles use **theme tokens** and **your own CSS**. **Changing one:** read the record, then
`update-record` with `body_edit` (or `body`) for the code. When you (the AI) update a record, the hub merges its
`fields` at **any depth** (RFC 7386: nested objects merge, a list is replaced whole, `null` removes a key). An older pre-0.9.2 / pre-Schema-34 hub merges one level
deep and nests the manifest under `fields.applet`, so there send the whole `applet` object. What an applet's own code
saves is plainer: a field holds a value or a list, and a list's objects hold only values, never an object inside
("Keep state in fields", under The parts). From #180 a write that leaves a record the
app can't read answers with a warning (`applet_manifest`). The approval card always shows again before changed code runs
— the running applet keeps the version already allowed and says a new one is ready to review.

## Compose the screen

Before any code, say in one sentence what the screen is for. Then make that the first thing seen. The kit makes a screen
look like Parachute; these rules make it look made. [DESIGN-RULES.md](DESIGN-RULES.md) holds them as rules to check.

1. **One focal point.** The thing the screen is for comes first: a `Lead` (the one figure or state, in the display
   face), a `StatGrid` when three or four numbers matter equally, or the thing itself (the note, the list for today).
2. **Three levels of type, at least:** the `Page` title, a `Section` title per group, then the body. Labels are the
   fourth. If everything is one size, nothing is read first.
3. **Group by nearness, then by a `Section`, then by a surface.** Most things need no box. At most two surfaces deep: a
   box inside a box is almost always a `Section`.
4. **A number as a figure, a set of numbers as a chart.** `Figure` and `StatGrid` for one value; `Spark`, `Bars`,
   `Ring` or `Trend` when the shape says it faster than rows do. A chart says its finding in words (`label`).
5. **Use the width.** On a computer, put side by side what belongs together (`Page wide` with `pa-aside`, `pa-cols`,
   `Split` or `Board`). On a phone, one column, the action in reach.
6. **Spend the accent once or twice:** the next thing to do (one `primary` button) and the one figure that matters. A
   tone (`success`, `warning`, `danger`, `info`) means a status, never decoration.
7. **Design the empty screen:** say what this will become and give the one action that starts it (`Empty` with
   `title` and `action`).

**Pick an archetype.** Most applets are one of these. Each links to a whole screen built from the parts, type-checked
against the kit and drawn live in Applets › Parts › Screens. Start from it and change what is yours.

| Archetype | For | Built from |
|---|---|---|
| [Dashboard](SCREENS.md#dashboard) | "how am I doing" | `Lead` with a `Ring`, `StatGrid`, `Bars` in a `Section`, a short `List` of what needs you |
| [Tracker](SCREENS.md#tracker) | habits, a log, a streak | `Lead` with a `Ring`, today's rows with `check` and `done`, `Days` |
| [Board](SCREENS.md#board) | stages of work | `ChipGroup`, `Board` with `onMove`, a `Drawer` for a card |
| [Collection](SCREENS.md#collection) | recipes, books, places | `Search`, `ChipGroup`, `Card`s with `onPress` in `pa-grid`, `Empty` with an action |
| [Record](SCREENS.md#record) | one thing in full | `Split`, its `Note`, `Facts`, a `Timeline` in a `Section` |
| [Feed](SCREENS.md#feed) | a journal, a room, notes over time | `Write`, a `Timeline` under a heading a day (`Write dock` on a screen of its own) |
| [Planner](SCREENS.md#planner) | dates ahead | `Callout` for what is late, `Month`, an agenda `List`, in `pa-cols` |
| [Form](SCREENS.md#form) | adding or setting up | `Section`s, `Field`, `Choice`, `Switch`, one `primary` `Button`, `Said` |

The layout classes (`pa-stack`, `pa-cluster`, `pa-aside`, `pa-cols`, the `pa-t-*` type roles) are in
[SCREENS.md](SCREENS.md#layout), each with an example. Before you hand it over, check it against
[What to leave out](#what-to-leave-out) and look at it: [See it before you hand it over](#see-it-before-you-hand-it-over).

## The record

| Part | What goes in it |
|---|---|
| `path` | Where it lives, e.g. `Parachute/Applets/Recipe cards`. Keep new applets in `Parachute/Applets/` and new components in `Parachute/Components/` (legacy top-level `Applets/` records keep working via discovery — do not auto-move them, since signed approvals hash the note's path). |
| `extension` | `tsx` (TypeScript with JSX), `jsx`, or `html`. It says what the content is. |
| `types` | `["parachute/applet"]`. That built-in type is what makes it an applet on a current vault (Core 0.9.2+ / Schema 34). *(Pre-Schema-34 hubs use `"tags": ["applet"]` and nest the manifest under `fields.applet`; see below.)* |
| `fields` | Flat top-level manifest fields (`contract`, `slug`, `name`, `glyph`, `note`, `access`, `search`, `screens`, `reach` — below), beside the optional capability fields listed next. |
| `fields.opens` | Optional: which kind of note opens in it when the person taps one. |
| `fields.offline` | Optional: folders to keep on this device for offline reading (`{ keep: [{ folder: "Books/", files?: "all" \| "none" }] }`). Each folder must sit inside one of the applet's `read` rules. Shown on the approval card ("Keeps Books/ on this device") and toggleable in Settings. |
| `fields.app` | Optional: what it asks of the app beyond its vault: any of `recent`, `pins`, `open`, `links`, `pictures`, `save`, `attach`, `storage`, `vaults`, `sharing`, `copy`, `changes` (below). Anything else is ignored, and the applet then asks nothing of the app. `recent`, `changes`, `vaults` and `sharing` reach across vaults: the card asks the person which vaults (the home and the applet's own vault ticked), and the applet reaches only those; so does `links`, for such an applet ([ACCESS.md](ACCESS.md) proposal 5). The pick is the person's, kept in their signed approval: the applet can open the shell's sheet during a tap (`vaults.ask()`), never set it. |
| `fields.pick` | Optional: `"one"` for an applet that reaches across vaults one vault at a time (a whole-vault applet held to one vault): the card asks which one, its own vault chosen. Absent: as many as the person ticks. |
| `fields.services` | Optional: the servers it talks to, through the app (below). |
| `fields.settings` | Optional: a section of Settings it draws, under a heading: `{ name, screen }` (below). |
| `body` | The code: one module. A big applet may also have files of its own beside it (below). |

### The manifest (flat top-level `fields`)

On a current vault (Core 0.9.2+ / Schema 34), the record carries `"types": ["parachute/applet"]` and its manifest keys sit directly at the top level of `fields`, using `slug` for its identifier:

```yaml
contract: 2                  # always 2
slug: recipe-cards           # short kebab-case: a-z, 0-9, -  (unique in the vault; "vault" is taken)
name: Recipe cards           # one short line, 40 characters at most
glyph: "❀"                   # optional: one character, shown beside the name
note: the recipes as cards   # optional: one short line, 120 characters at most
access:                      # what it may do, by folder, in the vault the note lives in
  - vault: here              # always "here": an applet reaches only its own vault
    allow:
      - path: Recipes/       # a folder, ending in /
        verbs: [read, create, update]   # any of read, create, update. Never delete.
      - path: Parachute/Settings/Recipe cards  # optional: its own settings record, one note (below, "Its settings")
        verbs: [read, create, update]
search:                      # optional: what it offers to search
  - { what: recipes, vault: here, path: Recipes/ }
screens:                     # optional: its screens; the first is the one that opens
  - { id: home, name: Recipe cards }
reach: [voice]               # optional: the microphone, through the app's own recorder (voice.record below)
```

> **Schema 34+ vs. older hubs ([design/SHAPES.md](design/SHAPES.md)):** A migrated or current hub (`schema_version >= 34`, Core 0.9.2+) honours **only** `"types": ["parachute/applet"]` with flat top-level fields (`slug`, not `id`) — an old-shape record tagged `"applet"` with a nested `fields.applet` object will not appear as an applet there. Older hubs (pre-0.9.2 / pre-Schema-34, including 0.8.x) use the legacy shape: `"tags": ["applet"]` (or `"types": ["applet"]` on 0.9.0–0.9.1 if `applet` is defined as a type) with the keys above nested inside `fields.applet` and `id` in place of `slug`. Core's `docs` tool (`docs {topic: "build/make-an-applet"}`) and `pages-and-applets` skill sync from this guide and [PARTS.md](PARTS.md).

What the person's hub is asked for follows from `access` ([design/SCOPES.md](design/SCOPES.md)): an applet whose
verbs are all `read` needs the app to read its vault; any `create` or `update` needs it to change notes there. When the
person allows the applet and the app doesn't hold that yet, the hub asks them for that one vault, after the card. Ask
for the least that works: an applet that only reads never brings that second page. The hub can't narrow to a folder;
the folders here are the app's rule, enforced on every call.

Rules the app holds to (the 4-tier path policy in `src/applet/tiers.ts`). An unknown key, a hidden character or an
over-long value refuses the whole applet: it is not repaired. Every path gate (manifest and runtime) classifies vault
paths into four protected tiers:

- **Tier 0 (Vault Engine):** `.parachute/**` — hard refused everywhere (read and write, manifest and runtime).
- **Tier 1 (Sealed Trust):** `Parachute/Approvals/**`, `Parachute/Allowed/**`, `Parachute/Keys`, `Parachute/Approved/**` — shell-only; never readable or writable by any applet (including Vault).
- **Tier 2 (Shell Config & Code):** `Parachute/Settings`, `Parachute/Theme`, `Parachute/Setups/**`, `Parachute/Bundles/**`, `Parachute/Apps/**`, `Parachute/Frame` (and its files, `Parachute/Frame/**`), `Parachute/Looks/**`, `Parachute/Applets/**`, `Parachute/Components/**`, `Parachute/From/**`, `Parachute/Receipts/**`, plus legacy `Applets/**` and `Components/**` — shell-managed; ordinary sealed applets cannot request, read, or write these.
- **Tier 3 (Applet Data & Views):** `Parachute/Settings/<Name>` (and legacy alias `Settings/<Name>`) one named settings record, never folder-wide `Settings/` or `Parachute/Settings/`. A `Parachute/Settings/<Name>` rule must name this applet (its `name` or `slug`; `id` on an older hub); a legacy `Settings/<Other>` rule still loads, as in 0.9.0, and its card stresses it as another note it reads and changes. Plus `Parachute/Views/<type>/**` for Vault's saved views. A folder of the person's own inside `Settings/` (`Settings/Home/`) is theirs, like any folder.

No applet can change a code note (HTML, TSX, JSX, or an applet's CSS) or a record typed `parachute/applet`, `parachute/component`, or `parachute/pointer` (or carrying the legacy tags `applet`, `component`, or `parachute-pointer`), whatever its rules say. `reach` takes only `voice`: a room in it (`{room: …}`) is refused, since
rooms are named on a relay service. An applet in someone else's vault gets no microphone.

### What it opens (`fields.opens`)

```yaml
- type: recipe     # a tag: notes with it (or a tag beneath it, recipe/…)…
  path: Recipes/   # …in this folder open in this applet when the person taps one. Notes it adds here get the type.
  screen: home     # optional: one of its screens
```

The folder must be one it may read, and not one of the app's reserved folders (`Parachute/`, `.parachute/`, `Applets/`,
`Components/`, or `Settings/` itself). `applet`, `view`, `capture`, `component` and anything starting with `parachute` can't be
claimed.

### Its servers (`fields.services`)

An applet has no network of its own. It can still talk to a server (rooms on a Nostr relay, mail behind a gateway) by
naming it here: the app talks to it for the applet, and signs as the person where the server asks for it. The applet
never holds the person's key or a password. The card says each server, what the app will sign there, and that what the
applet reads could reach it; a new server, a changed address or a new kind asks again.

```yaml
services:
  - id: rooms                       # what the code calls it
    kind: nostr-relay
    url: wss://relay.example
    publish: [9, 7, 40003, 5, 20002]   # the kinds the app may sign for it there: messages, reactions, edits, deletions of your own, typing
    media: true                     # files on the relay's media server
    private: [{ kind: 30078, d: "read-state:", t: read-state }]   # notes sealed to your key, under that prefix
  - id: mail
    kind: http
    url: https://mail.example/mail/ # an https origin and a path prefix; requests stay under it
    auth: nip98                     # none | nip98 (each request signed as you) | token (one you give the app) | oauth2 (below)
```

**A server with its own sign-in page** (`auth: oauth2`, `needs: 26`): say who signs in for it and what to ask. The app
runs the sign-in in the person's browser, keeps the token and adds it to your requests; your code never sees it and
does nothing about it. `services.fetch` says "Sign in to … first." until then, and the app starts your applet again
once the person is back.

```yaml
  - id: chat
    kind: http
    url: https://matrix.example/_matrix/client/v3/
    auth: oauth2
    methods: [GET, PUT]             # the sign-in may cover a whole account: the prefix and methods are your limit
    oauth: { issuer: "https://account.matrix.example/", scope: ["urn:matrix:client:api:*", "urn:matrix:client:device:{device}"] }
```

The issuer must be on the server's own address, or list it in its metadata (`protected_resources`), and must name itself
on the return (`iss`). One that doesn't is refused; matrix.org doesn't yet. `{device}` is a new random id at each sign-in.

`publish` names any kind the applet needs (a note is 1, a comment 1111); the card says each, the five above and
articles (30023) in words, any other by its number. Only those five stay in its rooms; any other kind goes anywhere on
the relay, and the card says so. Room admin on a NIP-29 relay may be declared too, on a line of its own on the card:
making rooms (9007, not with `rooms`), adding people and setting or taking away their roles, admin included (9000), and changing a room's name,
who can see and join it, or whether it is archived (9002); it says `needs: 20`. Of the addressable kinds (30000–39999) only articles may be declared. A few the app never signs, declared or not, because they would hand over the
person's identity, money or an authority they hold: the profile, contacts and relay lists, plain-text DMs, labels,
sign-ins, wallets, zaps, bids and paid jobs, the rest of room admin (removing people, deleting others' posts or a room, invite codes), relay and community admin, git maintainers' status, settings sets,
Buzz's commands, and the app's own approvals. A declaration that names one is refused.

A Parachute hub is never a server here (the app refuses it), and an applet in someone else's vault reaches none. The
rules, the deny list, and why, are in [design/SERVICES.md](design/SERVICES.md).

A relay service may also name (all optional, each a line on the card; [design/KEYRING.md](design/KEYRING.md)):

```yaml
    rooms: [{ id: <room id>, name: Garden }]   # only these rooms: posts, reads and reactions stay in them
    approvals: { from: [<Uni's key, hex>] }    # high risk: answer Uni's cards and secret requests, with your approval key
    notify: { mentions: true, from: [<hex>], gateway: https://push.example/ }  # pushed through that gateway while Parachute is closed
```

**Sharing a picture or a voice note.** The app sends a file's bytes as the applet gives them, and never cleans on its own: most of
what a Parachute applet keeps is the person's own (a photo in their vault keeps where and when it was taken), and only
the applet knows where a file goes. When it goes to other people (a room, a public page), clean it first:

```ts
const clean = await services.cleanImage(bytes);         // the picture or voice note without its metadata; anything else as it is
const d = await services.upload("rooms", clean, type);  // { url, sha256, size, type, … } of the cleaned bytes
```

Pass `{ fitToServer: true }` to `services.upload` so a picture the server says is too large goes smaller
rather than not at all. A file attached to the person's own
vault (`vault.attach`, `vault.upload`) keeps every byte.

`approvals` counts only for keys the person trusts on this device (Settings → Approvals). The applet hands a card's
signed message to the app (`services.card`), draws it, and on a tap answers (`services.answer`); the app checks the
card, asks for the device unlock for powerful ones, seals the answer and sends it. A secret is typed on the app's own
sheet (`services.secret`): the applet never sees it. An http service may name `approve: { field: op, ops: [...] }`:
those requests are signed with the approval key. It may name `join: { field: op, ops: [...] }` for asking to join a
private network: those requests are signed as the person only after a tap and this device's join level (the Parachute PIN
and the unlock, by default; docs/design/KEYRING.md "Joining a network"). What an answer or a join asks (a tap, the
unlock, the Parachute PIN) is the person's choice in Settings → This device → Security, never the applet's; when it
is the PIN, the app asks it on its own sheet.

### As you on Techne (`fields.techne`)

`"techne": { "at": "https://techne.computer/", "can": ["read", "post"] }` lets the applet act on Techne as the
person, with their key, one permission at a time ([design/TECHNE.md](design/TECHNE.md)). `read` is on its card; each
write (`post`, `follow`) is asked the first time it is used, on the app's own sheet during a tap in the applet, and the
person's yes is signed for that one thing. Call `techne.me()` for who it acts as, and `techne.call(method, { params,
input })` for a method in TECHNE.md's table; any other method is refused. Techne's AppView can't be one of its
`services`. Level 8. See `e2e/fixtures/techne-minimal.tsx` for a minimal example.

A circle's posts need `circles`: `"circles": [{ "id": "did:plc:…", "name": "Garden" }]`, each circle's collective DID
and your name for it. The person ticks which ones it may use, on its card. A circle method (`listCirclePosts`,
`createCirclePost`, …) names its circle in `collective`. A circle not ticked is `not_granted`; one your card doesn't
name is `out_of_scope`. `deleteCirclePost` deletes only a post your applet made itself.

## The code

For `tsx` or `jsx`: one module. Its **default export is a React component** (a function, or what `memo` returns), and
the app renders it. It may `await` at its top level. It may import only these:

| Import | What it is |
|---|---|
| `react` | React 19 (`useState`, `useEffect`, …) |
| `react-dom`, `react-dom/client` | ReactDOM, if you need it (the app already renders your default export) |
| `parachute` | The app's kit, below |
| `yaml` | The [yaml](https://eemeli.org/yaml/) package (`parse`, `parseAllDocuments`, `stringify`), level 16. Only a frame whose code imports it carries it |

Nothing else: no npm packages, no files but its own (below), no network, no storage. Put CSS in a `<style>` element inside your
component, or in `style={…}`. Write plain, working code: types are stripped, not checked.

For `html`: a page, run as written, with the same kit on `window.parachute`.

### Something for the person (`fields.signals`)

What counts as something for the person: the count is the badge on the bar while the applet is closed, and on a phone
the same count is the notification while Parachute is closed ([design/APP-RECORD.md](design/APP-RECORD.md), "Signals").
Up to four, each a line on the card:

```yaml
signals:
  - id: for-you                     # lower-case words joined by -
    name: mentions and messages from Uni   # the notification's words: "Rooms · 3 new"
    from: { service: rooms }        # a relay service with notify: its gateway counts what it would tell you about
  - id: unread
    name: unread mail
    from: { service: mail, feed: unread }   # an http service's number: the applet sets it while it runs
    via: https://push.example/      # the gateway the count goes to, for your other devices and your closed phone
  - id: new
    name: new ideas from others
    from: { vault: here, path: Ideas/, others: true }   # notes in a folder it may read, made since you last opened it
    via: https://push.example/
```

Nothing of the applet runs to count. Notes in its vault are counted by the app, live, from the vault (`others`: only
notes someone else made); a relay's by its push gateway; a feed by the applet itself, with `signal(id, count)` while
it runs (its own number wins: Mail knows what is unread). Opening the applet makes its counts 0. A gateway gets your
public key, the applet as a number it can't read back, the signal's id and the count: never what was counted. An
applet in someone else's vault may count only its notes, and the count goes nowhere.

### A section of Settings (`fields.settings`)

For the small things a person looks for in Settings (how much of their Claude accounts is used, say), an applet can
draw a section there. It names a heading and one of its `screens`:

```yaml
settings:
  name: Claude usage   # the section's heading, one line, 40 characters at most
  screen: usage        # one of its screens: what it draws there
```

Settings draws the heading, then that screen of the applet in a small frame at its content's height (up to 640 px, never shrinking),
after Settings' own sections, with a line above it saying whose it is, which leads to the applet. There `ready()` says `place: "settings"`
and `screen: "usage"`: draw the short view, not the whole applet. A section **only reads**, in the folders its card
allowed. It has the theme and nothing else: no `create` or `update`, no app words, no servers, no saved state, no
counts, no microphone. Write it as a glance, with the kit's parts (`List`, `Empty`, `when`), and leave the actions to
its own screen.

Settings draws nothing of it, not even its heading, until the person has allowed it on this device as it is now (the
card says "Shows a section in Settings, «Claude usage» … from «Claude accounts»"). Where applets run as approved code rather than sealed, a
section does too, as its own screen does: the person allowed it under that warning, and Settings says whose it is. The section is in the card's
key on this device: adding it, renaming it, naming another screen or renaming the applet (Settings says whose it is)
asks again. It is left out of the approval your other devices read (so a
device on an older build and one on a newer agree on it); an approval from another device covers it only when that
device's card said it (its name, its screen and the applet's name), else the card asks here; such an approval is taken
up the first time the applet is opened on this device, and from then on Settings shows the section. Changed code takes the section away until it
is allowed again; a Revoke on another device revokes it here too, as soon as the home vault's answer shows it (also
when this device read the approvals before). The section keeps the most room it has
taken while Settings is open, even when its frame stops or goes or the applet leaves the list, so nothing above it moves under a tap. Only an applet in a vault of the person's own, offered by the open setup, has one; an HTML applet,
or one that imports a component or has embeds, gets a line saying it can't. A bad `settings` costs the applet its
section, not the applet. Older apps leave the field out and show nothing ([design/VERSIONS.md](design/VERSIONS.md)).

### Write it on the kit

The kit is the standard library: for each thing an applet needs, there is one part, and every applet uses it, so they
all look and behave as one app and follow the person's theme. The one place to look is the catalogue,
[PARTS.md](PARTS.md): every part with when to use it, what to use instead, its props and an example; the layout
classes and whole screens to start from are in [SCREENS.md](SCREENS.md). Both are
made from the kit itself (`src/kit/catalogue.ts`, `npm run catalogue`), and the app draws it live in the person's look
at Applets › Parts for building applets. Reach for the part before writing your own:

| To | Use |
|---|---|
| lay out the screen: its width, title, a way back, pull to refresh | `Page` |
| say what the screen is about, first | `Lead` (one per screen), or a `StatGrid` of three or four figures |
| name a group of things on the screen | `Section` (a title, a note, an action at its right) |
| show a set of numbers | `Spark` (a line in a row), `Bars` (amounts against each other or a limit), `Ring` (how far along) |
| show a record's facts, to read | `Facts` (`Fields` is for changing them) |
| say something to know or to do, in the page | `Callout` |
| say a number or an amount of money | `num` (`num.count`, `num.percent`, `num.money(x, "EUR")`) |
| say a date or a time | `when` (`when.short(t)`, `when.day`, `when.time`, `when.ymd`, `when.weekday`, `when.monthShort`, …): never `Intl`, `toLocale…`, `.getFullYear()`, `.getMonth()`, `.getDate()`, `.getDay()`, `.getHours()`, `.getMinutes()`, `.getSeconds()`, or `.toISOString().slice(…)` (use `when.ymd(t).slice(0, 7)` for `YYYY-MM` buckets) |
| show rows of things, short or long | `List` (a long one draws only what is on screen; `more` for the next page) |
| say it is reading, there is nothing yet, or it failed | `Loading`, `Empty`, `Problem` (with Try again) |
| say what an action did ("Saved", "Not sent: …") | `Said` where the tap was (a setting, a form that stays); `toast` after an action that leaves |
| choose one of two to seven (a setting) | `Choice` (it says what the chosen one does) |
| show a choice, a short form or a detail over the page | `Drawer` |
| take words: a line, a box, a chat's composer | `Field`, `Write` |
| search | `Search` |
| switch between places in one screen | `Tabs` |
| a button | `Button` (`kind="primary"` for the one main action; a row's or a card's own action is plain and `small`) |
| put buttons side by side, or groups in columns | `<div className="pa-actions">`, `<div className="pa-grid">` (with `Page wide` for a board) |
| lay out your own markup | `pa-stack`, `pa-cluster`, `pa-aside`, `pa-cols`, and the type roles `pa-t-display` … `pa-t-num` ([SCREENS.md](SCREENS.md#layout)) |
| record a voice note | `Record` with `note` (the hub writes the words in), and `useTranscripts` while they come |
| link to a note, or open one | `Link`, `Linked`, `Note`, `link.open` |
| keep a draft, or where it was | `useSaved` |
| colour and size | theme tokens and the type scale (`--fs-title` … `--fs-label`, [THEME.md](THEME.md)) |
| space things | the steps `--s1` … `--s6` (4, 8, 12, 16, 24, 32 px), the density's `--pad` and `--gap`; a row someone taps is at least `--row` tall |
| move something | nothing, mostly: the parts already arrive, give under a press and rise as sheets. Your own: `transform` and `opacity` on the theme's curves and times (`--ease-out`, `--t-state`, …) |

Your own CSS and layout are welcome for what is yours (a board, a calendar grid, a hero), on those theme tokens
([Make it look like Parachute](#make-it-look-like-parachute)). What makes a screen feel good, as short
rules an agent can check its work against, is in [DESIGN-RULES.md](DESIGN-RULES.md). The applets this repo ships are held to
this: `src/kit/conformance.ts` fails one that formats a date itself, draws its own list, input, button, error or status
line, picks its own colour, font or text size, or moves something on times of its own, and says which part to use (`npm test`). Write yours the same way:
an agent can read that file for the exact rules (they run in this repo's tests, not in the app: an applet in a vault is
asked to follow them, not checked). A shipped applet with a real reason to keep something of its own names the reason
there (`EXCEPTIONS` in `conformance.test.ts`). The guide's own examples below are checked too.

### The kit's calls (`import { … } from "parachute"`)

| Call | What it does |
|---|---|
| `ready()` | Resolves when the app has started it: `{ applet: { id, name }, access, services, theme, open?, launch?, place?, screen? }` (`place: "settings"` and the `screen` it named in a section of Settings, above). `access` is the folders it was allowed (`[{ path, verbs }]`) and `services` its servers as its card allowed them (a relay's `rooms`, `approvals`, `notify`): read your room, or which key is Uni's, from here rather than keeping a copy in the code. |
| `launch()`, `onLaunch(cb)` | Where it was opened (or null), and each later one. One launch object, `{ room?, event?, record?, thread?, at? }`, whether it came from a notification's tap, a typed link or another applet's `app.open(href, launch)`: Rooms' notifications fill `room` and `event`, a door's fill `thread` and `at` (where in the thread), a vault's name a `record`. Plain text from elsewhere, untrusted, that grants nothing: check it before use. |
| `onFresh(cb)` | `cb({ vaults })` when the vault's answer to a read differs from what the read was answered with. While one listens, the app may answer a read at once from what it read before and ask the vault behind it, so a screen shows at once; `Page` with `onRefresh` listens for you (below). `vaults` is true when what changed is which vaults the person reaches (told to Parachute's own Vault only: a vault made in the console, on another device, by an AI). |
| `reach()`, `onReach(cb)` | `{ offline, at }`: whether the app can reach the applet's vaults now, and when the oldest copy it answered the applet's reads from was read (ms, or `null`); `cb` when that changes. `Page` says it for you, in one quiet line while offline. An app from before 12-10 doesn't have it (`typeof reach`). |
| `shown()`, `onShown(cb)` | Whether it is on screen, and each change. The app keeps an applet running while the person is elsewhere, so going back to it is instant; hidden, it gets no tap, and anything only a person looking should do (marking a message read) waits for `true`. |
| `onBack(cb, label?)` | While held, the app's Back (its bar's ‹, the browser's and Android's Back) calls `cb` instead of leaving: close a screen of your own there (a record opened from a list), and the person stays in the applet. Each screen held is a step of the app's history, so every Back goes through it, and the app's bar names where it goes: *‹ Recipes*, your applet's name (`label` names the screen under it for Parachute's own applets, *‹ Kitchen*; another applet's label isn't shown, so no applet makes the app's own bar say *‹ Settings*). Draw no back button of your own: the bar is the one back on the screen ([NAVIGATION.md](NAVIGATION.md), rule 3). Hold it only while such a screen is open: `useEffect(() => (open ? onBack(() => setOpen(null), "Recipes") : undefined), [open])`. The newest held is called first; it returns the function that lets go. A tap on the applet's place on the bar while it is in front closes every screen it holds, and scrolls it to its top. Hold it in the tap's own handler or the effect that tap's render runs, not after a read: the app gives one Back each time it holds more during the person's tap in it (at most 8 waiting), and a hold made without a tap, or any Back past those, leaves as before. An app from before 11-23 doesn't have it (`typeof onBack`). |
| `onOpen(cb)` | `cb({ note: { id, path }, screen })` when the person opened a note in it (now, and each time after). |
| `vault.queryRecords({ pathPrefix, tag, type, search, limit, includeBody, includeFields, orderBy, sort, offset, fields, includeLinks })` | Records in folders it may read: `{ id, path, updatedAt }`, and with `tag`, `type`, `includeBody` or `includeFields` also `tags` and `fields` (and with `includeBody` the `body`). `type`, as an AI's `query-records` takes it: a type and the types declared under it, or a list, any of them; with `tag`, records with both. It never reaches past its folders: a `pathPrefix` outside them fails with 403 `out_of_scope`, its message saying so. An app from before 12-04 refuses it (a 400). 50 at most a page when asking for bodies (`includeBody`) or links (`includeLinks`), and 50 by default when `limit` is omitted; a field- or path-only listing (no bodies or links) may ask for up to **500** per page (`limit: 500`; older apps clamp every page to 50). Newest changed first; `offset` (up to 5,000) gives the next: asked within a minute at the offset the last page ended at, with the same words, it goes on from there, one read, not a read of every page before it. With nothing changed it hands back what reading from the start would; if more than five records before where it reads are removed meanwhile (records it can't see too; and in an order by when changed or by a field, ones changed, which move), one is missed for each past five: read again from `offset: 0` to be sure. The hub's own words, the folder kept: `orderBy` (`updated_at`, `created_at`, or a field's name; not `link_count`), `sort` (`asc`, `desc`), `fields` to filter by a field (a value, `{ course: "soup" }` or `{ done: true }`, or operators, `{ serves: { gte: 2 } }`, with eq, ne, gt, gte, lt, lte, in, not_in, exists, for text and numbers), `includeLinks` (below). Ordering by a field takes one folder (`pathPrefix`, when it may read more than one). A `search` is one page, ranked by the hub: no `offset`, `orderBy` or `sort` with it, and with `includeBody` or `includeLinks` at most 20. On a 0.8 hub, `created_at` and a field the vault doesn't index can't order, nor take an operator (a 400). An app from before 11-23 refuses these words (a 400). |
| `vault.queue(record, { after? })`, `vault.queued()`, `onQueued(cb)` | A write kept on this device until the vault can be reached, then sent by the app, in order, once: a new record (`{ path, body, types?, tags?, fields? }`) or a change to one read here (`{ id, body?, fields?, types?, tags?, if_updated_at?, if_body_rev? }`). Judged as `createRecord` / `updateRecord` are, and answered `{ id, path, waiting: true }` once it is on disk. `queued()` lists its kept writes, `onQueued(cb)` tells of each change. See [Writing offline](#writing-offline). An app from before 12-11 doesn't have them. |
| `vault.keep({ pathPrefix, files? })`, `vault.unkeep({ pathPrefix })`, `vault.kept()` | Mark a folder inside the applet's read grants to be kept on this device for offline queries and `vault.file` reads (`files: "all" \| "none"`, default `"none"`). See [Keeping folders offline](#keeping-folders-offline). An app from before 12-11 doesn't have them. |
| `vault.getRecord(idOrPath, { includeLinks?, includeAttachments? })` | One record it may read, with its body and its `body_rev` (the body's revision, for `updateRecord`'s `if_body_rev`), and its fields and tags. With `includeLinks`, its `links` both ways (`{ sourceId, targetId, relationship, fields, createdAt, sourceNote, targetNote }`, each end `{ id, path, tags, fields, createdAt, updatedAt }`), only those whose other end is in a folder it may read. With `includeAttachments` (`queryRecords` takes it too, 50 a page at most), its `attachments`, as `vault.attachments` gives them. An app from before T-684 leaves them out. |
| `vault.listTags()` | The tags (and types) on the records in its folders, each with how many there carry it: `[{ name, count }]`, from the first 5,000 records of each folder. Never a tag only on records outside them. |
| `vault.aggregate({ pathPrefix, op?, field?, groupBy?, tag?, type?, fields? })` | How many records a folder it may read holds, without reading them (core's rollup): `{ value }`, or with `groupBy` (`"folder"`: the folders in it, named in full, `null` for the records right in it; `"tag"`; or an indexed field) `[{ group, value }]`. `op` is `"count"` (the default) or `"sum"` of a number `field`, which takes a `groupBy`. `tag`, `type` and `fields` filter as in `queryRecords`. `pathPrefix` is required, a folder it may read (else `out_of_scope`): never the whole vault, which holds the app's own folders. The app's own records are never counted. A hub without the rollup rejects with `failed` ("can't count records yet"). An app from before T-888 doesn't have it: check `typeof vault.aggregate`. |
| `vault.link(sourceId, targetId, relationship)`, `vault.unlink(sourceId, targetId, relationship?)` | A link between two records (`relationship`: up to 64 letters, digits and `_ . : / -`, e.g. `has_session`), added or taken away; `unlink` without a relationship takes away every link the source has to the target, but one its body or a field makes (`[[Target]]` stays while the words do). The source is one it may `update` (never a code note or one of the app's own) and the target one it may read: a target it can't read, one of the app's own and one that doesn't exist all give the same `out_of_scope`. Resolves the source record. An app from before T-888 doesn't have them: check `typeof vault.link`. |
| `vault.createRecord({ path, body, types?, tags?, fields? })` | A new record, in a folder it may `create` in, with its types, tags and fields: `{ id, path, types, tags, fields, updatedAt }` (`getRecord` for its body). Its types and tags are only those its card's `fields.opens` names for that folder: another is refused (403, `not_granted`), as is a path outside its folders (`out_of_scope`), the error's message saying which. A write payload may be up to 2 MB, here and in `updateRecord` / batch writes (500 KB before, 7 KB before 11-23). |
| `vault.createRecords([{ path, body, types?, tags?, fields? }, …])` | Batch-create up to **500** records in **one** frame call (counting once against the 60-calls/10 s budget, 2 MB payload cap). Every record passes the same folder, `fields.opens`, app-name and field checks before any write runs (a bad record refuses the whole batch with nothing written). Mapped to core's atomic batch `POST /api/records` (`all-or-none` on conflict; falls back to sequential creates inside the shell on hubs without it). Resolves the created records in order. Absent on older apps: check `typeof vault.createRecords === "function"`. |
| `vault.updateRecord(id, { if_updated_at, if_body_rev?, body?, fields?, types?, tags? })` | A change to a record it may `update`, in one call: a new body, fields merged (`null` removes one), and `types` / `tags` as `{ add, remove }`. `if_updated_at` is required: the record's `updatedAt` as you read it. A record's `updatedAt` is typed `string | null`: null only from a vault that sends no stamp (an engine from before them), where there is no version to save against. Check it before the call (`if (!rec.updatedAt) return;` then `if_updated_at: rec.updatedAt`, which the type check reads as text), never `rec.updatedAt!` or `?? ""`. A new `body` over one you read: pass `if_body_rev`, the read's `body_rev` (a record with its body has one; an app from before 12-01 gives none, so send it only when you have it). A transcript or a trigger writes the body without moving `updatedAt`; with `if_body_rev` the save is refused rather than written over it. Resolves the record as saved (`{ id, path, updatedAt, body_rev, … }`: keep its `updatedAt` and `body_rev` for the next change). If someone changed it since, it rejects with an error whose `status` is `409` (`name`: `VaultConflictError`): read it again, keep the person's words, and change that. |
| `vault.updateRecords([{ id, if_updated_at, if_body_rev?, body?, fields?, types?, tags? }, …])` | Batch-update up to **500** records in **one** frame call (2 MB payload cap). Each record is read and saved on its own, so it counts once per 50 records against the 60-reads/10 s budget (500 records: 10). Every record is read and checked against `vault.update`, `fields.opens`, the code and app guards and its fields before any is written; then the shell saves them in order (core has no batch `PATCH`). Unlike `createRecords`, not all-or-none: if one changed since you read it, the call rejects (409) with the records before it saved, so read them again before retrying. Each change takes the same words as `updateRecord` (`if_body_rev` too). Resolves the updated records in order. Absent on older apps: check `typeof vault.updateRecords === "function"`. |
| `app.recent({ limit })` | With `recent`: the newest notes across the vaults the person gave the applet (its pick: [ACCESS.md](ACCESS.md) proposal 5), newest first: `{ vaultName, title, updatedAt, href }`. Titles only: no folder, never content. `limit` up to 40. |
| `app.pins()` | With `pins`: what is on the person's bar: `{ name, glyph, href, home }`. |
| `app.copy(text)` | With `copy`: puts text on the clipboard while the person taps in the applet (up to 2,000 characters). Resolves to whether it went. |
| `app.changes()` | With `changes` (level 5, a home applet's line, [VAULT.md](VAULT.md) "Changes"): what others (an AI, another app) changed since midnight in the first six vaults the person gave the applet: `{ count, names, more, href }`. `names` are the writers, the one who wrote last first, never what changed; `more` says there may be more than `count` (a vault couldn't be read, or a read hit its cap); `href` opens Vault's Changes for the vault with the most (`app.open(href)`), null when nothing changed or the device has no home vault. |
| `app.open(href)` | With `open`: take the person to a note or an applet, or to `/applets`, the app's list of every applet, or `/connect`, the app's Connect an AI screen, or `/v/<vault>/start-now`, where a person pastes what another AI knows about them (an `href` from the calls above; an applet at a room with `?room=<id>[&event=<id>]`, which it hears as its launch, or `app.changes()`'s `href`, Vault at a vault's Changes), while they tap inside the applet. Resolves to whether it went. `app.open(href, launch)` opens an applet (its address, no query) at a place: `launch` is `{ room?, event?, record?, thread?, at? }`, at least one; a room as a notification names it, a message by its 64-hex id and only with its room, a record, a thread or a place in it (`at`) as plain text up to 200 characters with no control or invisible format character and no line separator. The applet hears it as its launch. Anything else is refused (`bad_params`); an app before 12-09 refuses a launch, one before 12-15 refuses `at`. |
| `app.links(links, from)`, `app.follow(link, { from, choose })`, `app.address(noteId)` | With `open`: the calls under the kit's note links. Use `Link`, `Linked`, `Note` and `link` (see [Links](#links)) rather than these. |
| `app.openLink(url)` | With `links`: an `http`, `https` or `mailto` address in the person's browser, while they tap, at most one a second. Resolves to whether it went. |
| `app.picture(url)` | With `pictures` (its card says it, stressed: the picture's site sees when, and from where): a picture on the web, fetched by the app, never the frame (whose CSP lets no web address in). Only `http` or `https` on the public internet (never this device, the local network or the tailnet: the app resolves each name itself and dials only public addresses, redirects too), 10 MB at most, a PNG, JPEG, GIF or WebP by its first bytes, no cookies or referrer, 120 a minute and 6 at once. No tap is needed, so what the applet reads could leave in an address it asks: the card says so. Resolves `{ type, bytes }`. In a browser (the web build) only a picture whose server allows it (CORS), with no redirect, comes. An app from before level 9 doesn't have it. |
| `app.save(name, bytes, type)` | With `save`: a file (an `ArrayBuffer`, 25 MB at most) into the person's Downloads, while they tap. The name is made bare (no folder, no leading dot, 100 characters at most) and the app picks a free one. Resolves `{ saved: name }`. |
| `app.pick({ accept, multiple, camera? })` | With `attach`: Parachute's own Attach sheet, while they tap: **Take photo** (on a phone), **Choose photo**, **Choose file** (only photos when `accept` names only pictures), and a **Keep where and when it was taken** switch, off (`accept`: like `"image/*,.pdf"`; `camera: true` offers photos even when `accept` names none). A photo comes without its EXIF location, time and camera details unless the person keeps them (a turned JPEG keeps only its Orientation; a photo it can't clean, such as a HEIC the browser can't read, a damaged file or one over 64 MB, is refused then, never handed over as it is). Resolves the files chosen, `[{ name, type, bytes }]` (25 MB each; 200 MB for sound or video, or an open pick, in an applet that declared `media` on a relay, for `services.upload`; 10 at most), or `[]`. With `bytes: false`, no bytes: `[{ name, type, size, file }]`, up to 2 GB each, where `file` is a handle for `vault.upload` (the app keeps the file; the applet never holds it). An app from before 11-24 refuses `bytes: false` (bad params): check `typeof vault.upload` first. |
| `voice.record({ max_s, note?, transcribe?, diarize? })` | With `reach: [voice]`: the app's own recorder, opened by their tap, at the foot of the screen below the applet: it records at once, and Send or Cancel ends it (Pause holds it, Send works paused too). The applet stays readable and scrolls meanwhile; its frame gets shorter, so keep your foot in view on a resize (as long as the person records, unless `max_s` asks for a most; the person leaving your screen keeps it going, on the app's own line with Pause, Return and Send, and your screen is kept running for it; another tab in front in a computer's browser doesn't stop it; the app going to the background where the device can't record there (a phone's browser) stops it and keeps it for them; on Android it goes on with the screen off; leaving never sends it and never loses it). The sound is kept on the device as it is heard. Resolves `{ bytes, type, duration }` on Send, `bytes` the whole recording as one file (a long one also `parts`, the pieces it was kept in, for a place that takes sound a few minutes at a time, as Buzz does), `null` on Cancel. With `note: (body) => record` (what the kit's `Record` does with its `note`), the record is made once a part of it is whole and each part is sent as it is, so a long note's words are mostly there by Send; it then resolves `{ note, type, duration, parts }`. Optional `diarize` (`true`, `false`, or `"auto"`) asks for the speakers to be told apart (sent even when no words are asked, for an engine that comes later). The applet never touches the microphone. |
| `voice.start({ name })`, `voice.pause()`, `voice.resume()`, `voice.stop()`, `voice.now()`, `voice.onLive(cb)` | With `reach: [voice]`, the long recorder ([design/RECORDER.md](design/RECORDER.md)): any length, kept on the device as it is heard, so nothing is lost if the app dies. `start` works only during their tap. You draw the screen; the app shows its own line with the time, Pause and Stop on every screen while it goes, and on Android it goes on with the screen off (`live.background`). `onLive(cb)` gives `{ state, held, seconds, levels, background }` about four times a second and `null` when it ends. `stop()` resolves the recording `{ id, name, started, seconds, parts, bytes, type }`, or `null` when nothing was heard. Needs `needs: 11`. |
| `voice.recordings()`, `voice.part(id, n)`, `voice.rename(id, name)`, `voice.remove(id)` | The recordings this applet made, kept on this device, newest first. One that was cut off is there with `stopped: "recovered"`. One still being made in another tab of the browser has `state` `"recording"` or `"paused"`: it can be played, not sent or removed there. `part` gives one of the files it is kept in (`{ bytes, type }`, about 2 MB at the most) to play. |
| `saved.get(key)`, `saved.set(key, value)`, `saved.all()`, `saved.flush()` | What the app keeps for this applet on this device as it goes ([Saved state](#saved-state)): handed back with `ready`, so `get` answers at once after it; `set` reaches the app within 250 ms. |
| `storage.get(key)`, `storage.set(key, value)`, `storage.keys()` | With `storage`: JSON kept by the app on this device for this applet (drafts; what it last showed, so its next open paints at once), 256 KB in all with what it saved, keys up to 100 characters. A value may be any size within the 256 KB: the kit sends it as JSON text in bytes, past the 8 KB a call's parameters may be. `set(key, null)` removes it. Never synced. |
| `storage.setFile(key, bytes)`, `storage.getFile(key)`, `storage.fileKeys()` | With `storage`: a file kept on this device until the applet lets it go (`setFile(key, null)`): what it hasn't sent yet, a recording or a picture, so a dropped connection never loses it. 25 MB each, 100 MB in all; never synced; gone with the rest on Revoke. Rooms keeps what it sends here until the relay has it. |
| `vault.attachments(id)` | The files attached to a record it may read, each an `Attachment`: `{ id, path, name, type, kind, size, embed, recordId, width?, height?, seconds?, parts? }`. `kind` is one of `image`, `audio`, `video`, `pdf`, `text`, `file`; `embed` is the markdown that shows it in the record's words (`![name](/api/storage/<path>)`). A file `vault.upload` carried in pieces is one entry (`parts`: how many), with no `embed`, which `vault.file` and `vault.text` don't read. An app from before T-684 doesn't have it. |
| `vault.attach(id, source, { name?, type?, transcribe?, diarize?, seconds?, onProgress? })` | A file onto a record it may `update`. `source` is any of: bytes with a type (`{ bytes, type, name? }`, 25 MB at most), a `Blob` or `File`, a file picked with `app.pick({ bytes: false })` (carried in pieces, as `vault.upload` is), one of `voice.recordings()` (as `vault.attachRecording`), or an `Attachment` of a record it reads (a picture only, attached again with no new bytes, as `vault.attachFrom`). A picture's `width` and `height` are measured. The answer carries the name it was given; the hub stores the file under a name of its own and keeps the given one, ending in the extension its type is served by, as its `original_name` (core and cloud since T-700), so `vault.attachments` lists it by its name (an older hub, by the stored one). Offline, bytes or a picked file are kept on the device and sent once the vault can be reached: it resolves an `Attachment` with `waiting: true` and empty `path` and `embed` ([Writing offline](#writing-offline)); a picked file over 25 MB fails with `too_large` and "Too large to queue offline", and with no outbox on the screen it fails with `failed` and "Can't attach while offline. Try again once you're back online." `transcribe: true` asks the hub to transcribe audio: write the record with `_Transcript pending._` and the hub puts the words in its place. Optional `diarize` (`true`, `false`, or `"auto"`) sends `transcription: { diarize }`, asking for the speakers to be told apart, also when no words are asked (nothing is sent when unset). Resolves the `Attachment`, its `embed` ready to put in the record's words. The older `vault.attach(id, bytes, type, { transcribe, diarize })` still works and resolves the same. |
| `vault.detach(id, file)` | Takes a file (an `Attachment` or its `path`) off a record it may `update`; a file carried in pieces comes off whole. Resolves `null`. An app from before T-684 doesn't have it. |
| `vault.text(id, file, { offset?, length? })` | A text file attached to a record it may read, or a sound's transcript, read by characters: `{ text, total, next }` (`next`: the offset to ask next, `null` at the end; 16,000 characters by default, 100,000 at most). The hub writes a sound's words into its record's body, so a transcribed sound's text is that body; one not yet transcribed, or never asked to be, is refused with words saying which. An app from before T-684 doesn't have it. |
| `vault.upload(id, file, { onProgress })` | A file picked with `app.pick({ bytes: false })` (the picked object or its `file`), carried by the app onto a record it may `update`, in 8 MiB pieces; `onProgress({ sent, size })` as they go. The record's `upload` field says what landed (`{ name, type, size, parts: [{ path, size, sha256, id }] }`, one part for a file up to 8 MiB, which keeps its own name), and is what it resolves. A dropped network is waited out and tried again; if the upload stops (the app closed, the record changed hands), pick the same file again and upload it onto the same record: the pieces already there aren't sent again. Hand the file to an AI with a `job` record: [UPLOADS.md](design/UPLOADS.md). An app from before 11-24 doesn't have it. |
| `vault.attachRecording(id, recording, { transcribe, diarize?, onProgress })` | One of `voice.recordings()` onto a record it may `update`. The app sends it part by part (`onProgress({ sent, parts })`), and with `transcribe: true` the hub writes each part's words into the record, in order, as one paragraph (optional `diarize`: `true`, `false`, or `"auto"` sends `transcription: { diarize }` on every part, even with no words asked, and never on the archival whole file). Once it is stopped and sent, the record keeps it as one audio file: the parts come off the record once their words are in. Sending again goes on from what landed: send it again onto the same record. One still being recorded can be sent: the parts that are whole go (the answer says `done: false`), and sending again after it stops sends the rest. If that record is gone, the call fails with a message starting `gone:` (then make a new record); any other failure (the vault out of reach) means try the same record later. The recording stays on the device until `voice.remove`. |
| `vault.watch(pathPrefix, cb, onError)` | `cb({ upsert })` for each record under one of its read folders now, then each new or changed (fields, no body), `cb({ remove })` for one gone or moved out, as they land (the vault's live query, through the app); returns the function that stops it. Only a record it may read, and a remove only for one it was shown. After a dropped connection, what changed meanwhile comes the same way; the app watches again at once when it wakes or is back online. Eight at a time. An app from before 11-29 doesn't have it (`typeof vault.watch`). |
| `jobs.leave({ kind, target, input, name, do })`, `jobs.watch(job, cb, onError)` | Work for a helper the person's Parachute runs (a word's sound, a book's summary): a `job` record, `waiting`, in its `Jobs/` folder (its card must open `job` there), `target` the id of the record the result goes on, `input` text; then `cb(job)` as it is now and at each change (`status`: waiting, working, done, failed; `note`, `result`), `cb(null)` if it is removed. Show where it stands in words, never who took it. [JOBS.md](design/JOBS.md). An app from before 11-29 doesn't have it (`typeof jobs`). |
| `vault.file(id, file, { width? })` | A picture attached to a record in its folders, as a `Blob` (`file` an `Attachment`, or its path as its words link it, `/api/storage/…` or bare `<date>/<file>`), a text file, or a short sound to play in an `<audio>` (a word's, in Languages). Only a file the hub lists as that record's own and serves as a picture, 25 MB at most, or as a sound (`audio/mpeg`, `audio/ogg`, `audio/webm` or `audio/mp4`, its first bytes the same), 1 MB at most (512 KB before 11-29); a record outside its folders is refused as one that isn't there. Its first bytes must be the picture's (an SVG is never handed over). With `{ width }` (16 to 4096) a picture comes back made that wide on the device (never wider than it is), kept there so the next ask is quick: for thumbnails. `Note` asks it by itself when given the record's `id`, so an applet rarely calls it. An app from before 11-23 doesn't have it (`typeof vault.file`). [PICTURES.md](design/PICTURES.md) |
| `vault.view(id, file, { among? })` | Opens the app's shared full-screen Media Viewer for an attachment on a record it reads (`file` an `Attachment` or storage path). Pass `{ among }` (a list of sibling attachments) for prev/next swipe navigation. Images zoom and pan; text files read in place; PDFs, videos, and generic files offer Save / Share; SVGs are refused from image rendering and offered as plain text or Save. `vaults.view(vault, id, file, { among? })` does the same for `vaults`-enabled applets. Level 19. |
| `vault.attachFrom(id, fromId, path)` | A picture already attached to record `fromId` (one it reads) attached to record `id` (one it may `update`) too, with no new bytes: a picture shown on a second record is that record's own as well, so it draws there. Already there: nothing more. Resolves its `Attachment` (`{ id, path, type, … }`). Same as `vault.attach(id, attachment)`. An app from before 11-23 doesn't have it. |
| `props()`, `onProps(cb)` | In a component a page embeds: the plain data the page hands it (also its React props), and each change after. Empty in an applet. |
| `services.fetch(id, path, { method, headers, body, as })` | With `services`: a request to that server, under its url. `as`: `text`, `json` or `bytes`. Resolves `{ status, headers, body }`. |
| `services.relay(id)` | With `services`: the relay. `.subscribe(filters, onEvents, onEose?)` (returns a function that stops it; one room per subscription on a Buzz relay), `.query(filters)`, `.publish({ kind, content, tags })` (resolves `{ ok, id, message, event }`; given an event signed before, it sends that event as it is: a retry is never a second copy), `.sign({ kind, content, tags })` (the signed event, not sent: keep it, then publish it), `.loadPrivate(prefix)`, `.savePrivate(d, text)`, `.onStatus(cb)`. |
| `techne.me()`, `techne.call(method, { params, input })` | With `fields.techne` (above): who it acts as on Techne (`{ did, handle }`), and one call there, answered with the method's output. A write it hasn't been given asks the person first. Level 8. |
| `services.upload(id, bytes, type, { fitToServer? })`, `services.media(id, sha256, ext)` | With `media`: a file up (the server's descriptor) or down (`{ bytes, type }`, for a `blob:` address an `<img>`, `<audio>` or `<video>` plays), up to 200 MB each way. It goes up byte for byte, as given: to take a picture's metadata off first, call `services.cleanImage` (below, "Sharing a picture or a voice note"). `fitToServer: true` asks the server first and, if it says too large, sends a still picture smaller, only as far as it needs; without it a refusal comes back in the server's own words. |
| `services.cleanImage(bytes)` | With `services`: a picture without its hidden metadata (where and when it was taken, the phone or camera, the editing software, the colour profile), turned upright, at its own size; a GIF or an animation keeps its frames. A voice note or video is rebuilt without its tags, its sound and picture copied as they are: Opus in WebM or Ogg stays WebM or Ogg; MP4, MOV and M4A become MP4 with one H.264 and at most one AAC track, and sound alone gains a one-frame picture, since Buzz takes no audio-only MP4. What Buzz can't take (another codec, video in WebM, too long) fails in words. Anything else comes back as it is; a damaged file fails in words. An app from before 12-01 doesn't have it (`typeof services.cleanImage`); one from before 12-09 hands sound and video back as they are. |
| `services.me()` | Who the app signs as: `{ pubkey }`. |
| `services.card(id, event)` | With `approvals`: Uni's card in that signed message, as the app checked it: `{ kind, refused, rows: [{ rid, credential, action, class, scope, ttl_s, uses, expires, always_unlock, answer, … }] }`. Never a key. |
| `services.answer(id, event, "approve" \| "deny", rids)` | On a tap: the app asks for the unlock when it must, seals the answer with the approval key and sends it. Resolves `{ view, sent, failed? }`. A tap answers once. |
| `services.secret(id, event)`, `services.forgetSecret(id, event)` | On a tap: the app's own sheet takes the secret (`{ sent }`); or asks the requester to forget it. |
| `vaults.list()`, `vaults.hubs()`, `vaults.types(vault)`, `vaults.folders(vault, under?)` (the top folders that hold notes of no type, `[{ name, count }]`, from one read; `under` a folder, `"Notion/"`, the folders in it by their full names; an older app or vault has none), `vaults.query(vault, { type, tag, search, path, outside, where, sort, limit, offset })`, `vaults.get(vault, id)`, `vaults.attachments(vault, id)`, `vaults.attach(vault, id, file, { onProgress? })` (with `attach` too: a file picked with `app.pick({ bytes: false })` onto that record, kept in the outbox while the vault can't be reached; check `typeof vaults.attach`), `vaults.file(vault, id, file, { width? })`, `vaults.history(vault, id)`, `vaults.version(vault, id, ix)`, `vaults.update(vault, id, { if_updated_at, if_body_rev?, body?, fields?, types?, tags? })`, `vaults.create(vault, { path, body, types?, tags?, fields? })`, `vaults.watch(vault, type, cb)`, `vaults.packs(vault)`, `vaults.addPack(vault, id)`, `vaults.importNotion(vault)` | With `vaults` (Vault's, [VAULT.md](VAULT.md); its card says it, stressed): the vaults the person gave it, and no other (its pick, [ACCESS.md](ACCESS.md) proposal 5: a call naming another fails with "not one of the vaults you gave it") (`{ key, name, host, mine, home, level, connector, view, reach }`: `connector` where an AI connects, `view` where a published record is read (add its id; null where the hub has no such page, as on Parachute Cloud for now), `reach` who can open the vault's address: `this-device`, `network` or `anyone`), each hub they are on with its one address for an AI (`{ host, address, vaults }`: `<hub>/mcp`, every vault the person gives the AI; `null` where each vault keeps its own; an app from before 11-21 has no `hubs`), each one's types with counts and fields (`rules: true` on its working-rules type), a page of records (`{ records, more }`, 200 at most; a record says `own: true` when it is the app's own (its settings, approvals, receipts, saved views and theme, what sits in `Parachute/` or `.parachute/`, or an applet's or a component's record), which a list of what the person wrote leaves out; a record with no name of its own has a `title` made of its type and first words, or its date; `where` is `[{ field, op, value }]`, `op` one of eq, ne, gt, gte, lt, lte, in, not_in, exists; `sort` is `{ by, dir }`), one record with its links both ways, a picture attached to it as a `Blob` (`path` as its words link it, `/api/storage/…`; only a file the hub lists as that record's, 25 MB at most: give it to `Note` as `fetchBlob` to draw its pictures; an app from before 11-22 doesn't have it), its kept versions, a change (to the version read: `if_updated_at` must be the record's; a new body passes `if_body_rev`, the read's `body_rev`) or a new record in one call, and `cb({ upsert } \| { remove })` as changes land (it returns the function that stops it). `packs` lists Parachute's starter packs and the vault's installed ones; `addPack` applies one of Parachute's own ([PACKS.md](PACKS.md)); `importNotion`, during a tap, opens the app's own picker for a Notion export and brings it in as a pack; an app from before 11-21 doesn't have them (check `typeof vaults.addPack`, `typeof vaults.importNotion`). Never code, an applet's, a component's or the app's own records, nor publishing (the `publish`/`published` tag or field: that is `sharing`'s), and a change to a published record asks the person first; nor `Applets/`, `Parachute/` (but saved views in `Parachute/Views/`) or `.parachute/`. A change to a vault Parachute only reads asks the person first. |
| `vaults.changes(vault, since, offset?)`, `vaults.compare(vault, id, before, after)`, `vaults.restore(vault, id, ix, ifUpdatedAt?)`, `vaults.remove(vault, id, ifUpdatedAt, { ask }?)` | With `vaults`, level 5 (Vault's Changes, [VAULT.md](VAULT.md)): what changed since an ISO time, newest first (`{ changes, deletes, more, until }`, `until` the latest time a change not read yet can have, null when nothing more; each change `{ key, id, path, title, op: created \| changed \| deleted \| restored, at, via, kind, by, mine, before, after, gone, own }`, `before`/`after` the versions holding each side, null for none or for as it is now; `deletes: "hidden"` when the hub won't list deleted records to this app); a change's two sides (`{ before, after }`, each `{ path, body, fields, types?, tags? }` or null); putting a record back as a version holds it, a deleted one too (to the version read: `ifUpdatedAt` must be the record's, and none for a deleted one), which is a change of its own in history; and taking away a record an AI made (its tombstone is kept), or one of the person's own, or any with `{ ask: true }` (a Delete the person taps), after their yes on the app's own sheet (during a tap; `not_confirmed` when they say no). The same refusals as `update`: never code, an applet's, a component's or the app's own records; what comes back published, or a change to one that is, asks the person first. |
| `vaults.others()`, `vaults.hide(ref, hidden)`, `vaults.openOther(ref)` | Parachute's own Vault only (T-476); refused to any other applet. The vaults the person reaches that this device doesn't hold (`{ ref, name, host, mine, may, hidden, elsewhere, page }`), a vault hidden from its list or shown again, and one opened for reading (both during a tap). Its `vaults.list()` rows also carry `ref`, `may` (someone else's: what the person may do there, where its door said), `hidden` and `aiPage`. |
| `vaults.words(vault)`, `vaults.say(vault, line)` | Parachute's own Vault only (T-476); refused to any other applet. What the person says of a vault for their AI, kept by the vault's door and repeated to an AI connected to every vault: `{ for, main, shared }`, or `null` from a door that keeps none. `say` sets the one line (empty clears it), during a tap; it throws the door's own words when the sign-in may not say it. |
| `vaults.move(vault, id, ifUpdatedAt, to, folder, name?)` | With `vaults`, level 14: a note to another folder of the same vault (`to` the vault it is in; `folder` `""` for none), renamed to `name` when given (one plain name, no `/`): the same note, its id, history and links kept, as a change is (to the version read). `vaults.list()` marks the vault the applet runs in `here: true`. To another vault (a copy there, then the original deleted) is Parachute's own Vault's only, during a tap. Never code, an applet's, a component's or the app's own records, nor into `Applets/`, `Parachute/` or `.parachute/`; a published note moves (its link unchanged) only after the person's yes on the app's own sheet. |
| `vaults.ask()` | With `vaults`, during a tap: the shell's own sheet, which vaults this applet may reach (Vault has no pick and no sheet). `{ changed }`; after a change the applet starts again on its new pick. It never sees the list the person picked from. An app from before 11-23 doesn't have it (check `typeof vaults.ask`). |
| `vaults.access(vault)`, `vaults.publish(vault, id, on)`, `vaults.revoke(vault, noteId)`, `vaults.readOnly(vault)` | With `sharing`: what reaches a vault (this app's level, the applets allowed there on this device, the address an AI connects at); and, each after the person's yes on the app's own sheet over their tap (fails with `not_confirmed` otherwise): publish a record (the field `published`: anyone with its link can read it; unpublishing isn't asked; where the vault's `view` is null there is no link, and publishing fails with `out_of_scope` before any ask), take an applet's access back, or let Parachute only read the vault. `publish`/`published` is never a tag or field `vaults.update` or `create` gives or takes. A refused ask fails with `not_confirmed` (the person said no) or `needs_tap` (no live tap in the applet). |
| `vaults.reach(vault)`, `vaults.manage(vault)`, `vaults.giveKey(vault, { name, can, types })`, `vaults.endReach(vault, id)`, `vaults.stopManaging(vault)` | With `sharing`, level 6 (Vault's "Who reaches", [VAULT.md](VAULT.md)): who reaches a vault, `{ managing, rows }`, `rows` null until Parachute manages it (each `{ id, name, who, app, can: read \| change \| manage \| backup, types (null: every type), until, lastUsed, self, member? }`; `who` is `agent` for an AI's key; a person the vault is shared with is one row, `member: { key, role }`, with all their sign-ins in it; a key such a person made says whose in `of`); `manage` asks the hub for the vault's admin for this visit (the app's sheet first, then the page goes to the hub and comes back to Vault's Sharing); `giveKey` makes a key for an AI (listed as an agent's), `can` `read` or `write`, `types` null or a list; the app shows its secret once on its own sheet, and the applet gets `{ name, until, types, address }`, never the secret; `endReach` ends one by its `id` (a person's row ends their membership, as `end` does); `stopManaging` gives the admin back now. `manage`, `giveKey` and `endReach` each ask on the app's own sheet first. |
| `vaults.people(vault)`, `vaults.invite(vault, name, from?)`, `vaults.takeBack(vault, id)`, `vaults.end(vault, key, name?)` | With `sharing` (sharing a vault with a friend, [design/SHARING.md](design/SHARING.md)): for the vault's owner, who else is in it (`{ people: [{ key, name, role }], invites: [{ id, name, expires_at }] }`, or `{ people: null, why: no_key \| not_owner \| no_hub \| unknown_key }`); a link that lets one person in, to read and change everything (`{ url, id, expires_at }`; after the person's yes on the app's own sheet, so an applet never gets one unasked; `from` is the person's own name as the friend will see it); an invite taken back; a person's access ended, after the person's yes (their next request is refused). On a box each is a request the person's key signs at the vault's hub, so it needs Parachute on a phone or Mac. On Parachute Cloud it is by email, from any of the person's Parachutes: `vaults.invite(vault, name, from, { email, can })` mails the invite (`can`: `write` or `read`); a person's `key` is their account's id, with `email` and `signsIn` beside it; `vaults.leave(vault)` and `vaults.copy(vault)` are for a vault someone shared with you (leave it; save its export first). |
| `signal(id, count)` | Its own number for a signal its record declares (0 to 9999): the bar's count, and through the signal's gateway, the person's other devices'. Fails with `out_of_scope` for a signal it doesn't declare. |
| `theme.get()`, `theme.now()`, `theme.on(cb)` | The app's look, which the person can change ([THEME.md](THEME.md)): `get` asks for it, `now` gives the last one sent (or null), `on` calls back now and at each change and returns a function that stops it. Beside the derived tokens below, it reports `scheme` (`light` or `dark`), `look` (`paper` or `ink`; `daylight` while Daylight is on, as before), `corners` (`sharp`, `soft`, or `round`), `density`, `motion` (`flowing` or `still`), `daylight`, and `hour` (still reported for older applets; the hour's sky is retired). Every derived token is also a CSS variable: `--ground`, `--bg`, `--surface`, `--surface-raised`, `--fill`, `--track`, `--tint`, `--accent-fill`, `--ink`, `--text`, `--ink-muted`, `--muted`, `--ink-subtle`, `--accent`, `--accent-solid`, `--primary`, `--on-accent`, `--on-primary`, `--accent-text`, `--danger`, `--danger-fill`, `--success`, `--success-fill`, `--warning`, `--warning-fill`, `--info`, `--info-fill`, `--line`, `--line-strong`, `--bubble-mine`, `--bubble-mine-ink`, `--bubble-theirs`, `--bubble-theirs-ink`, `--bubble-border`, `--field-border`, `--card-border`, `--seg-track`, `--seg-active-bg`, `--seg-active-ink`, `--bar-bg`, `--current-bg`, `--current-ink`, `--meter-border`, `--tag-wants-bg`, `--tag-wants-ink`, `--radius`, `--radius-control`, `--radius-input`, `--radius-card`, `--radius-pill`, `--radius-seg`, `--radius-seg-inner`, `--border-w`, `--divider-w`, `--shadow-card`, `--shadow-sheet`, `--shadow-seg`, `--title-weight`, `--measure`, `--pad`, `--gap`, `--size`, `--leading`, `--serif`, `--sans`, `--mono`, `--display`, and the names older applets use ([THEME.md](THEME.md#older-names-kept)): `--card-fill`, `--field-fill`, `--entry-fill`, `--button-fill`, `--label-ink`, `--line-head`, `--line-row`, `--line-card`, `--line-quote`, `--field-line`, `--entry-line`, `--button-line`, `--card-edges`, `--field-edges`, `--field-pad`, `--radius-field`, `--radius-entry`, `--radius-button`, `--label-transform`, `--label-caps`, `--label-track`, `--sky-top`, `--sky-mid`, `--sky-foot`. |

A call outside what it was allowed fails with `out_of_scope` or `not_granted`. It never reaches anything else.

### Components, embeds and imports

A **component** is a record like an applet, typed `parachute/component` (legacy tag `component`), that a page shows rather than one that has a screen.
Its own frame, its own card, its own vault; or, from a vault you trust, imported into your code with
`import Events from "component:events"`. All of it, with a worked example, is in
[OTHER-PARACHUTES.md](OTHER-PARACHUTES.md). Three things for an applet's author:

- **A page with embeds scrolls as a whole.** An applet whose record has `fields.embeds` is drawn as tall as its content,
  with its embeds under it; `position: fixed` and its own inner scrolling scroll with the page. A page that grows by the
  same amount three times running is held at its height (that is how a layout sized to the screen stops growing for
  ever), so one that adds rows on a tap should page them rather than grow without end.
- **Check who a message is from.** The kit only reads messages from the app. An HTML applet that listens for
  `message` events itself must check `event.source === parent`: on a page with embeds, other frames can post to it.
- **Never ask for a key or a password.** Parachute never does inside a page, and the person is told so.
- **A `<form>` works as you'd write it.** The sealed frame has no `allow-forms`, so the browser drops a submit; the kit
  sends it to your `onSubmit` itself, from a submit button or Enter in a field (call `e.preventDefault()` as usual). A
  button's `onClick` works too.

### The parts (`import { … } from "parachute"`, TSX and JSX only)

The parts to build a screen from, drawn in the app's look: they follow the person's theme, as the rest of the app
does. Each takes plain props; a newer prop is only ever added, never changed. This table is made from the catalogue
([PARTS.md](PARTS.md): each part with when to use it, what to use instead, its props by type and an
example), so the two can't differ; change a part's words in `src/kit/catalogue.ts`.

<!-- parts table: made from src/kit/catalogue.ts by `npm run catalogue`; don't edit between the marks -->
| Part | What it draws |
|---|---|
| `<Page title? kicker? aside? back? onRefresh? onReread? wide? scroll? start? className?>…</Page>` | The applet's screen: a column that scrolls, as any phone app's ([LOOK.md](LOOK.md)); one width and margin for every applet (`--measure`: 760 px), its title in the display serif on the type scale (a small `kicker` above, `aside` at its right, `back: { label, onPress }` a way back above it: the older way; a screen of your own uses `onBack`, which the app's bar names, and Parachute's own Vault has no `back` since 12-01), with `onRefresh` pull down at the top to read again on a touch screen, press the small Refresh button with a mouse, or R on a keyboard, or Refresh in the applet's menu (not while typing or under a sheet; an applet that takes R for itself keeps it). The page is drawn at once from what it read before, and `onRefresh` runs again by itself when the vault's answer differs (`onFresh`), when the app comes back after 10 seconds or more away, and when it is back online; give `onReread` for those when a page with words being written in it should do less unasked. Offline, while it shows what the app kept of the vault, one quiet line above it says so and from when (*Offline · as of 10:42 AM*: `reach`). `wide` lets it grow to 1240 px on a computer, for a board or a table; put what sits side by side in a `<div className="pa-grid">`. `start="first"` opens it at its top each time it is shown (a home), `start="last"` at its foot (the newest). `scroll` is kept for applets written when places turned like pages (level 7, 11-22 to 11-23); every page scrolls now. ([example](PARTS.md#page)) |
| `<Tabs label tabs current onChange />` | Places to switch between in one screen (Inbox, Later, Sent): `tabs` is `[{ key, label, count?, icon? }]`, the one shown is marked. ([example](PARTS.md#tabs)) |
| `<Drawer open onClose title? label?>…</Drawer>` | A panel that rises from the foot of the screen over the page (level 4): a choice, a short form, a record's detail. Show it with `open`; `onClose` is asked to put it away (dragged down by its grip, or anywhere while its content fits; a tap outside; Escape; or your own button). It follows the finger; focus goes into it and back. In a page drawn at its content's height (one with embeds) it opens in place instead. ([example](PARTS.md#drawer)) |
| `<Split list detail? open onBack? backLabel? empty? ratio? className? />` | A list and the record open from it (level 23): `list` beside `detail` from 960px wide (`ratio="even"` halves them), one at a time below it, `open` saying which; `onBack` (`backLabel`) closes the record on a phone, and `empty` fills the right side on a computer when none is open. ([example](PARTS.md#split)) |
| `<Board label columns onMove? />` | Columns of cards (level 25): `columns` is `[{ key, title, tone?, items }]`, a card `{ key, title, meta?, tags?, tone?, onPress? }` (`tags` words, each drawn as a `Tag`; `tone` an edge at the card's start, said in its words too; `onPress` makes the whole card one button, named by its title). A column has no box: its title over a rule in its `tone`'s colour. Side by side from 960px (with `Page wide`); on a phone each column is 84% of the screen and snaps as it scrolls, and the edge fades where there are more columns to the side. With `onMove(itemKey, toColumn)` each card has a Move button that opens a `Drawer` of the columns, and Shift with the left or right arrow moves the focused card one column over; the card keeps the focus and a screen reader hears where it went. No drag in this version. A card's Move button is named "Move <title>", and a column in its drawer reads with its count. An empty column says so. Daylight: ink rules under the column titles, a 1.5px ink line round each card. ([example](PARTS.md#board)) |
| `<Section title note? aside? display?>…</Section>` | A titled group (level 24): `title` an <h2> at the head size (`display`: the display face), `note` a quiet line under it, `aside` an action or a count at its right, then its children. ([example](PARTS.md#section)) |
| `<Lead kicker? title value? note? tone? media? actions? plain? />` | The screen's focal block (level 24): `title`, `value` in the display face at the display size, `kicker`, `note`, `actions` (Buttons), `media` beside the kicker, title and figure, close to them, on a phone too (a `Ring` is smaller there; the note and actions run under both), on the accent's tint or a `tone`'s (`success`, `warning`…); paper with a 2px rule in Daylight. Level 25: `plain` puts it on the page with no surface, a rule under it (a `tone` is then an edge at its start), so every screen needn't open on a tinted card. One per screen. ([example](PARTS.md#lead)) |
| `<Pages start? name? handle? className?>…</Pages>` | A part of a screen that scrolls on its own, filling the room its box gives it (a talk between a head and the line you write in). `start="last"` opens at its foot (the newest) and stays there as more comes in while you are at the foot; scrolled up, a new line doesn't move you. `handle` (a ref) gives `toElement(el)`, `toEnd()` and `toStart()`. `name` is no longer drawn. Level 7: on an older app fall back to a box that scrolls (`const Talk = Pages ?? Scroller`). ([example](PARTS.md#pages)) |
| `<List label? hideLabel? rows more? />` | Rows under a label. A row is `{ key?, title, meta?, aside?, icon?, glyph?, check?, done?, go?, onPress?, badge?, strong?, current?, under?, label?, data?, action? }`: `meta` a line under the title, `aside` a word at the right (a date, a count), `icon` (level 23) or `glyph` (one character) a mark at the left, `check` a box to tick there (`true` ticked, `false` empty), `badge` a small count after the title, `strong` bold (what is new), `current` the row open now, `under` words across its foot in the colour of what to do next (`under: "Late"`), `go` a › for a row that opens a page of its own, `action: { label, onPress, aria }` a second, quiet button at its end, `done` struck through and quiet (level 24), `label` what a screen reader says. A long list costs little; `more: { label, onPress }` asks for the next page; `hideLabel` says the label to a screen reader only. ([example](PARTS.md#list)) |
| `<Card title? kicker? aside? footer? media? level? tone? onPress?>…</Card>` | A block that stands apart, with a title: a summary, one thing's detail, a choice to make. Buttons in it go in a `<div className="pa-actions">`. Rows of things are a `List`, not cards. Level 24 adds `kicker` over the title, `aside` at its right, `footer` under the rest, `media` a cover (`{ of: attachment }`, or `{ src, alt, width, height }` for a `data:` or `blob:` picture), `level` (`raised`, the default; `flat`; `sunken`), `tone` (an edge: say the status in words too) and `onPress`, which makes the whole card one button with a ›: a tile in a `pa-grid`. Never a card in a card. ([example](PARTS.md#card)) |
| `<Table label columns rows? groups? sort? onSort? more? />` | Records as rows and columns (level 3). `columns` is `[{ key, label, align?, width?, sortable? }]`, a row `{ key, cells: { [column key]: text }, onPress?, current?, label? }`; the first column stays in view as the rest scroll across, a header's tap calls `onSort(key)` (show it with `sort: { by, dir }`), `groups: [{ key, label, count?, rows }]` draws headings, and `more` reads the next page by itself as the foot comes near. A row off screen isn't drawn. ([example](PARTS.md#table)) |
| `<Fields label? fields onSave? />` | A record's fields, name and value (level 3). A field is `{ name, label?, kind?, choices?, value, readOnly? }`, `kind` one of `text`, `number`, `yesno`, `choice`, `date`, `list`, `long`; with `onSave(name, value)` each is changed where it stands (a choice, a box for yes or no, a number, a date) and saved on Enter, on leaving it or on the pick, the value typed back by its kind (`""` is `null`). ([example](PARTS.md#fields)) |
| `<Facts items columns? />` | A record's facts (level 24): `items` is `[{ label, value, icon? }]`, a <dl>; `columns` 1, 2 (from 640px, the default) or 3. An empty value is a dash. ([example](PARTS.md#facts)) |
| `<Days counts? times? days? label? inline? tone? />` | What changed, a day at a time: a tile a day in weeks under M T W T F S S, deeper in the accent for a busier day, today outlined. Give `times` (ISO times, counted by day) or `counts` (one number a day, oldest first, today last). `days` defaults to 28; `inline` draws a small strip inside a line (a row, a link). Level 25: `tone` draws the ramp in a status's colour, or `neutral`'s muted ink, so a screen needn't be all accent. ([example](PARTS.md#days)) |
| `<Timeline label items />` | A history (level 25): the items in the order given, under a heading a day (`when.day`: Today, Yesterday, a date), each with its time (none for a date alone), its `meta` and `body` under its title, and a mark on the line: its `icon`, or a dot, in its `tone` (say the status in its words too). `onPress` makes the whole item one button. In Daylight the marks are ink outlines on paper. ([example](PARTS.md#timeline)) |
| `<Month month counts? marks? selected? onSelect? onMonth? label tone? />` | A month (level 25): `month` is `"2026-12"`, weeks start on Monday as `Days` does; `counts` a number a day (`{ "2026-12-19": 3 }`), drawn as a dot and the figure, in the accent or `tone`'s colour; `marks` a tone a day (say in words beside it what a mark means); today's number on an ink disc; `selected` the day picked, outlined (never a block of colour). With `onSelect(day)` each day is a button: the arrow keys walk the days and weeks, Home and End go to the week's ends, Enter or Space picks. `onMonth(month)` adds the previous and next month's buttons, and lets the keys (and Page Up, Page Down) walk on into them. Each day is 44px or more on a phone. In Daylight the days have no box each: the picked day's ink outline is the only one. ([example](PARTS.md#month)) |
| `<Icon name size? strokeWidth? label? className? />` | A line drawing from the app's set (level 23): `name` (an `IconName`), `size` in px (18), `strokeWidth` (1.5; Daylight draws 1.75), `label` when it stands alone. Level 25 adds 85 by domain: money (`wallet`, `coins`, `receipt`, `piggy-bank`), health (`footprints`, `droplet`, `moon`, `heart-pulse`, `bed`), food (`utensils`, `coffee`, `chef-hat`), travel (`plane`, `map-pin`, `luggage`), weather (`sun`, `cloud-rain`, `snowflake`), media (`music`, `film`, `book`), people (`user`, `phone`, `gift`), work (`briefcase`, `kanban`, `target`, `flag`), home (`sofa`, `key`, `sprout`, `paw`), and `star-filled` and `heart-filled` for a rating; an older app draws nothing for them. ([example](PARTS.md#icon)) |
| `<StatGrid items columns? label? />` | A few figures in one strip (level 23): `items` is `[{ key?, label, value, delta?, icon?, tone? }]`, two or three across on a phone, up to four on a computer (`columns` sets it). ([example](PARTS.md#statgrid)) |
| `<Mark icon? text? tone? size? label? />` | A tinted square (level 23) with `text` (up to two letters) or an `icon`, its `tone` and `size`; ink and an outline in Daylight. `label` when it stands for something alone. ([example](PARTS.md#mark)) |
| `<Figure label value note? plain? />` | A figure that matters, with its name (level 12): `label` its name, `value` the figure (drawn large in the display face, figures lined up), `note` a quiet line under it; `plain` (level 24) drops its own box inside a Card or a Lead. Several at a screen's head are a `StatGrid`. ([example](PARTS.md#figure)) |
| `<Tag wants? tone?>…</Tag>` | A status as a word (level 12; `tone` 23): `tone` tints it (`success`, `warning`, `danger`, `info`, `accent`; ink and an outline in Daylight), `wants` draws it in the colour of what to do next. The word always says it. ([example](PARTS.md#tag)) |
| `<Meter value of label tone? limit? over? />` | How far along, as a bar (level 12): `value` of `of`, drawn full past it and empty for `of` 0. `label` is what a screen reader says (it is a `progressbar` with its values). It moves only by `transform`, on the theme's times, so under still it changes at once. Level 24: `tone`; `limit` marks a line on it (a budget inside a longer bar) and past it the bar is over, what is past drawn hatched; `over` says over in any case. Say it in words too. ([example](PARTS.md#meter)) |
| `<Row quiet?>…</Row>` | Things on one line, apart (level 12): its children at each end, wrapping under one another when there is no room. `quiet` draws them in the small quiet text, as the line under a card's title. ([example](PARTS.md#row)) |
| `<Spark values label tone? />` | A small line (level 24): `values` oldest first, `label` the finding in words (a screen reader hears it; the line is an image), `tone` its colour; ink in Daylight. ([example](PARTS.md#spark)) |
| `<Bars items label max? format? across? table? target? />` | Bars (level 24): `items` is `[{ label, value, tone?, limit? }]` (`tone: "neutral"` a muted bar, for the ones that aren't the point); `max` the full length (else the largest); `format(n)` each figure (`num.money`, `when.duration`), drawn on its bar's end, or across, in a column beside the bars; `across` lays them across; `target: { value, label }` a dashed line through them, named under them; a bar past its `limit` is hatched and says over, so it reads in Daylight and greyscale. Where the target line would run through a figure, the figure sits on the line. `label` says the finding in words; `table` adds the figures as a table for a screen reader. ([example](PARTS.md#bars)) |
| `<Ring value of label tone?>…</Ring>` | A ring (level 24): `value` of `of`, full past it; `children` in its middle; `label` what a screen reader hears; `tone`. The done part is thicker than its track, so it reads without colour. ([example](PARTS.md#ring)) |
| `<Trend series label area? format? formatX? table? target? order? />` | Lines (level 25): `series` is `[{ name, points: [{ x, y }], tone? }]`, up to four, `x` a number, a date (`2026-12-19`, spaced by the days between) or a label, oldest first; labels keep each series' order, and `order` (the labels in order; for labels only) says it where they can't, as when one series has Mon and another Tue; `order` wins over any series, and an earlier series over a later one, where they disagree. Up to five x are written under it, evenly spaced, the first and last always and three on a phone (`formatX(x)` writes one; a date is "Nov 17" by itself), the lowest and highest y beside it (`format(n)` writes them), and each line is named at its end's height (a name moved apart from another, or of a line that ends early, carries its line's end mark), with its own dash (solid, dashed, dotted, dash-dot) and end mark (a circle, a square, a diamond, a triangle), so Daylight and greyscale read every one. `area` shades under each line (not in Daylight); `target: { value, label }` draws a dashed line across, named under it. `label` says the finding in words; `table` adds the figures as a table for a screen reader. A series of one point is a mark, no line. ([example](PARTS.md#trend)) |
| `<Field label placeholder? action? onAction? value? onChange? clearOnAction? secret? />` | A line to write on, and one action (its button, or Enter): `onAction(text)` gets what was written. It keeps its own text unless `value` is given, and clears after the action unless `clearOnAction` is false. `secret` hides what is typed (a token) behind Show. `onAction` should catch its own errors and show them: a failed action leaves the text as it was. ([example](PARTS.md#field)) |
| `<Write label labelled? value onChange onSend? send? sendLabel? canSend? busy? enter? line? dock? maxLength? placeholder? inputRef? onKeyDown? onEscape?>…</Write>` | A box to write in and its action (Ctrl or ⌘ Enter; with `enter="send"`, Enter alone on a computer, as in a chat). `labelled` shows the label above it, as a Field's. Your own buttons (`Record`) sit beside the action; `line` makes it one line that grows; `dock` pins it at the foot of the screen, as a chat's box, always in reach as the page scrolls under it; `sendLabel` names the action for a screen reader, `canSend` says there is something to send without words (a file); `onEscape` is Escape in the box (leave writing). With no `onSend` there is no button: your own controls can sit elsewhere (Vault's Done, at the note's head). ([example](PARTS.md#write)) |
| `<Search label placeholder? value? onChange? onSearch live? />` | A search box: Enter searches (each pause in typing, with `live` ms); emptying it searches for "". ([example](PARTS.md#search)) |
| `<Record note? onRecorded? label? max_s? disabled? kind? small? transcribe? diarize?>…</Record>` | The microphone button: the app's own recorder (needs `reach: [voice]`), for as long as the person records. With `note(body, at)`, a voice note (`at`: when the recording began): the record is made your way when there is something to put in it, a long one is sent while it records so its words are mostly there by Send (a vault that transcribes long audio itself takes it as one file on Send instead), and `onRecorded({ note, type, duration })` follows. Without, `onRecorded({ bytes, type, duration })` on Send (the whole of it; a long one also `parts`, its pieces). Held pressed while it records; another tap on it changes nothing. `transcribe={false}` when the vault says not to ask for words (`vault.vaultInfo()` → `transcription.ask_transcribe`); its `transcription.notice` is the line to show before recording. Optional `diarize` (`true`, `false`, or `"auto"`) hints whether your Parachute should separate speakers. ([example](PARTS.md#record)) |
| `<Button kind? small? busy? icon? onClick>…</Button>` | A button in the app's look: `primary` (the one main action), `plain` (the default) or `quiet`; `icon` (level 23) before its word. ([example](PARTS.md#button)) |
| `<Switch checked onChange label? says? disabled? busy? id? />` | On or off (level 23): `checked`, `onChange(next)`, `label` and `says` for a row of its own, or `id` for a label elsewhere (as `Fields` does). A screen reader hears a switch. ([example](PARTS.md#switch)) |
| `<ChipGroup label options value onChange multiple? wrap? labelled? />` | Words to pick from (level 23): one by default, several with `multiple` (`value` is then a list). An option is `{ value, label, icon?, count?, disabled? }`; `wrap={false}` keeps one line; `labelled` (level 24) shows `label` above them. ([example](PARTS.md#chipgroup)) |
| `toast(text, { error? }?)` | A short word after an action ("Saved"), rising at the foot of the screen, gone by itself (held while pointed at or while the app is away; a tap or a swipe down puts it away). With `{ error: true }` it says what failed after an action. |
| `<Choice label options value onChange disabled? />` | One of two to four, side by side, and under it one line saying what the chosen one does (level 10): `options` is `[{ value, label, says? }]`. Five to seven (a 1 to 5 scale, the days of a week) from level 24, wrapping where they don't fit. More, or long words: a `List` of rows with `check`. ([example](PARTS.md#choice)) |
| `<Said then?>…</Said>` | The one line that says what a tap just did, under the thing tapped, in ink with a tick (level 10): "Motion is Still now." `then` adds what follows, quieter. Empty, it says nothing. After an action that leaves the screen, `toast`. ([example](PARTS.md#said)) |
| `<Empty icon? title? action?>…</Empty>` | What shows when there is nothing yet: a sprig and a line, or `icon` (level 23) in the sprig's place. Level 24: `title`, what this will become, over the line, and `action: { label, onPress }`, the one thing that starts it (an older app draws the line alone, so say the way in in the words too). ([example](PARTS.md#empty)) |
| `<Callout tone? icon? title? action?>…</Callout>` | A note in the flow (level 24): `tone` (info by default) gives its tint, edge and icon (`icon` sets another), `title` and its words, `action: { label, onPress }` one button. A note to a screen reader; ink on paper in Daylight. ([example](PARTS.md#callout)) |
| `<Loading>…</Loading>` | The quiet line while something is read: by itself it says Reading, unless you give it words. ([example](PARTS.md#loading)) |
| `<Problem error? onRetry? action?>…</Problem>` | What went wrong, said once: your words, Try again with `onRetry`, and the error's own words (an address, a code, your Parachute's answer) under Details. With no words of yours, the error's are said. ([example](PARTS.md#problem)) |
| `<Note id? body path? tags? fields? onLink? linkExists? fetchBlob? onView? />` | A record's text (give it the record's `body`) as the app's note view draws it: markdown, and rich notes (a recipe with servings and timers, tasks, logs, callouts, charts from tables); give the record's `tags` and `fields` so a typed note (tagged `recipe`) draws as its type, and its `path`, which tells one note from the next. Its links are the kit's ([Links](#links)): a `[[wikilink]]`, a `<vault>:<ULID>` and a note's address open the note in the app, a web address the browser. With `onLink(target)` a tap goes there instead, with a wikilink's target as written (`[[Green herb rice]]` gives `Green herb rice`), the `<vault>:<ULID>` or the address: open it yourself, or hand it to `link.follow`; give `linkExists(target)` with it and a wikilink to no note is drawn as not there yet (dashed), its tap still yours to say so. Give the record's `id` and it draws the pictures attached to it that its words link (`![owl](/api/storage/…)`), from `vault.file`. `fetchBlob(src)` (a `Blob` for a `/api/storage/…` src, kept the same between draws: `useCallback`) takes `id`'s place: Vault gives `src => vaults.file(vault, id, src)` for a record of any vault. Without either, or in an app from before 11-23, each picture's name shows in its place; a picture linked but not attached to the record says so; a web picture is never loaded (it shows as a link). A code block shows its language and a Copy button, which copies through the app's copy (the card asks `app: ["copy"]`). The renderer is large, so the app loads it only for an applet that imports `Note` (or `Markdown`, which shares it). It is drawn again only when what it is given changes, so a page of many notes stays quick to type in: keep `tags`, `fields`, `onLink` and `fetchBlob` the same between draws (the record's own arrays; `useCallback`). ([example](PARTS.md#note)) |
| `<Markdown text compact? breaks? copyCode? path? onLink? linkExists? renderLink? tokens? renderToken? className? />` | Markdown (CommonMark and GFM) as the kit draws it, for words that aren't a record: a list keeps its levels, a code block (in a list too) shows its language and a Copy button (it copies through the app's copy, so the card asks `app: ["copy"]`; `copyCode={false}` leaves Copy out), a table scrolls in its own frame, and a `javascript:` or `data:` link is drawn as plain words. `compact` sets it tighter, with small headings, for a message or a card. Its links are the kit's, as `Note`'s are: `onLink(target)` takes the tap instead, `renderLink` draws a link your way. `tokens` (each a `kind` and a `pattern`, matched outside code) marks words like `@name`: `renderToken` draws them (a `Button`, say). It shares `Note`'s renderer, loaded only for an applet that imports one of them. ([example](PARTS.md#markdown)) |
| `<Link to from?>…</Link>` | One link: a note's address, `<vault>:<ULID>`, `[[target]]` (with `from`, the path of the note it is in) or a link out (`http`, `https`, `mailto`, `matrix:`; any other scheme is plain text). See [Links](#links). ([example](PARTS.md#link)) |
| `<Linked text web? />` | Plain text with its note links drawn as `Link`s: a message, a mail. With `web`, its other web addresses too (they open only with `links`). ([example](PARTS.md#linked)) |
| `link (.to, .follow, .open, .parse, .find)` | The links as calls: `await link.to(record)` is the address to write for a note of the applet's vault; `link.follow(target, { from })` opens one on a tap; `link.open(record)` opens a note of its own vault on a tap (a row's `onPress`); `link.parse(text)` says what a link names (or null); `link.find(text)` gives the links in plain text. |
| `<Attachments record add? onRemove? />` | Every file attached to `record`: pictures as a `Gallery`, sounds as a `Player`, other files as rows that open the app's viewer. A file the `<Note id={record} />` on the same screen draws is left out. `add` shows an `Attach` (`add={{ accept, camera, multiple, label }}` to set it). A recording sent in parts shows once. Level 19. ([example](PARTS.md#attachments)) |
| `<Attachment of as? record? among? onPress? onRemove? />` | One `Attachment`, drawn for its `kind`: a picture as a thumbnail made on the device (`vault.file` with `{ width }`), a sound as a `Player`, a PDF, video or other file as a row with its name and size. A tap opens the app's full-screen viewer (`vault.view`), with `among` to swipe to the others. Level 19. ([example](PARTS.md#attachment)) |
| `<Gallery of record? columns? onPress? onRemove? />` | A grid of thumbnails, loaded as they scroll into view, each its picture's shape. A tap opens the app's viewer on that picture, with the rest of `of` to swipe through. Level 19. ([example](PARTS.md#gallery)) |
| `<Player of transcript? record? vault? />` | Plays on the app's own player: one sound at a time in the whole app, of any length (not `vault.file`'s 1 MB), a recording sent in parts as one. Leave the applet and it plays on, with Pause and Stop above the bar. `transcript` (`true` reads it with `vault.text`, or give the words) shows what was said. Level 19. ([example](PARTS.md#player)) |
| `<Attach to accept? camera? multiple? onAttached? kind? small? disabled?>…</Attach>` | Opens the picker (`camera` for the camera) and attaches each file with `vault.attach`, saying how far along it is; `useAttachments(to)` on the screen reads again when it lands. Give `to` a function to have the picked files instead. The applet's card asks for the picker with `app: ["attach"]` (and `vault.update` on the record); without it the pick is refused, saying so. Level 19. ([example](PARTS.md#attach)) |
| `useAttachments(recordId)` | `vault.attachments(recordId)` as state: `[files, { ready, error, reload }]`, read again when an `<Attach to={recordId} />` on the screen adds one. Level 19. |
| `when (.time, .day, .date, .short, .full, .ago, .stamp, .path, .ymd, .md, .month, .monthShort, .weekday, .until, .duration, .parse)` | Dates and times, one way in every applet, in the person's language: `when.short(t)` is "9:41 AM" today, "Yesterday", "Mon", "Nov 17"; `when.day(t)` "Today", "Yesterday" or the date; `when.date(t)` "Saturday, November 21"; `when.time(t)` "9:41 AM"; `when.full(t)` the date and time; `when.ago(t)` "now", "5m", "3h", then as `short`; `when.parse(t)` a `Date` (or null); level 24: `when.md(t)` "Nov 17" whatever day it is (an axis), `when.month(t)` "November", `when.until(t)` "in 5m", "in 3h", "Tomorrow", "Tue", then the date (a date alone as a day: "Today"), `when.duration(ms)` "1h 20m"; level 25: `when.weekday(t)` "Mon" (`"long"` Monday, `"narrow"` M), `when.monthShort(t)` "Nov" (`"narrow"` N), whatever the date. `t` is a Date, an ISO string, milliseconds or seconds; a date alone (`"2026-11-21"`, as a field holds one) is that day on this device, not midnight in London. Today as a field holds a date: `when.ymd()` (`"2026-11-21"`, this device's day; `when.ymd(t)` another's). `when.stamp(t)` is `"2026-11-21 09-41"`, this device's day and time (`when.stamp()` now, from level 25; "" for a `t` given that isn't a moment, so check a field before building a path from it). |
| `num (.count, .compact, .percent, .money)` | Numbers (level 24): `num.count(x, digits?)`, `num.compact(x)`, `num.percent(x, digits?)` (0.42 is 42%), `num.money(x, currency)` by its ISO code; "" for anything not a finite number. With `when` for dates. |
| `useSaved(key, initial)` | `useState` that the app keeps on this device: a draft, the box it was on, the item open. A set is kept at once, even from a view already closed (whose `(was) => …` starts from what is kept). See [Saved state](#saved-state). |
| `useSettings(name, defaults, opts?)` | `useSettings(name, defaults, { explain?, title?, store?, initialSave? })` is `[choices, save, { ready, saved, error, reload }]`: the defaults at first, then the record's choices once read (each default's own kind of value; what the record lacks stays the default). Reading writes nothing, but for the first run: with no record yet and the person's own main vault writable without asking, `initialSave` (a value, a function giving one, else the defaults; `false` for none) is written once. `save(next)` shows the new choices at once and keeps them in `Parachute/Settings/<name>` (reading legacy `Settings/<name>` if it is there, and moving it to the new place at the first save where `access` lets it only read the old one): its fields the choices, its body what they mean (`explain`). Ask for the record in `access`: `{ path: "Parachute/Settings/<name>", verbs: [read, create, update] }`. See [Its settings](#its-settings). Level 14; asking for `Parachute/Settings/<name>`, level 15. |
| `useQueued()` | `[{ id, record, kind, path, state, madeAt, last, recording?, copy? }]`, kept up to date; `[]` before an app of 12-11. See [Writing offline](#writing-offline). Level 18. |
| `settings (.vaults)` | `settings(name, defaults, { explain?, title?, store? })` gives `{ path, read(), save(values), body(values) }`. `read()` is `{ values, saved }`: the defaults until the record is there (nothing is written by reading). `save` makes the record the first time and after that changes it, naming the version it read (`if_updated_at`; one changed meanwhile is read again). The store is the applet's own vault through `vault` (the record named in `access`); `settings.vaults(key)` keeps it in a vault reached through `vaults`; any `{ get(path), create(rec), update(id, change) }` does. See [Its settings](#its-settings). Level 14. |
| `useTheme()` | The look as values, or null until the app has sent it: every token by its CSS variable's name without the `--` (`theme.accent`, `theme["accent-solid"]`, `theme.ink`, `theme.bg`, `theme.surface`, `theme.line`), and `scheme` (`light`, `dark`), `density` (`compact`, `regular`, `roomy`), `corners`, `motion` (`flowing`, `still`), `look` (`paper`, `ink`, `daylight`), `daylight` and `hour`. Every value is text: Daylight is `theme.daylight === "true"`. Most applets need only the CSS variables (`var(--accent)`); to draw differently in Daylight, CSS has `:root[data-daylight="true"]`. |
| `still()` | Whether nothing should move now: the device asks for less motion, an e-paper screen, Daylight on this screen, or a still theme ([LOOK.md](LOOK.md)). Ask it before any motion your own code makes (a `requestAnimationFrame` loop, `element.animate`, a drag that follows the finger): under still, land at once, and let a drag of 48 px do what letting go would. CSS on the theme's times (`--t-state`, …) needs nothing: they are 0 then. Level 7. |
| `voiceNote(recording, create, { transcribe?, diarize? }?)` | A recording made a note: `create(body)` makes the record (its path is yours), the recording is attached with transcription asked, and your Parachute writes the words in (`{ transcribe: false }`: attached with none asked, and no waiting line; optional `{ diarize: true \| false \| "auto" }` hints whether to separate speakers). A Record given `note` does this itself, and sends a long one while it records. |
| `useTranscripts(bodies, reload, { every?, times? }?)` | While a voice note waits for its words: reads again a few times; `say(body)` is the line to show, `strip(body)` the text without Parachute's marker, `again()` after a new recording. |
| `pa-actions`, `pa-grid`, `pa-stack`, `pa-cluster`, `pa-aside`, `pa-cols`, `pa-t`, `pa-tight` (class names) | Layout helpers on the theme's rhythm: `pa-actions`, buttons side by side, wrapping when there is no room: a card's, a drawer's, a form's; `pa-grid`, lists or cards side by side where there is room (about 280 px each), stacked on a phone. With `Page wide` for a board; `pa-stack`, one column on the rhythm, its parts apart by the density's gap: `data-gap` `tight`, `loose` or `section` for more or less; `pa-cluster`, things on one line that wrap when there is no room: tags, a figure and its word, small buttons; `pa-aside`, content with a 280 px column beside it from 960 px wide (its last child), one column below. With `Page wide`; `pa-cols`, twelve columns: a child takes `data-span="3"` to `"12"` of them from 640 px wide, and all twelve below. Never wider than the page; `pa-t`, type roles for markup of your own, each with its face, size, weight and colour from the look: `pa-t-display`, `pa-t-title`, `pa-t-head`, `pa-t-lead`, `pa-t-body`, `pa-t-small`, `pa-t-label`, and `pa-t-num` for figures that line up. Never a `font:` of your own; `pa-tight`, for buttons your own CSS stacks with no gap (a picker's choices): on a phone each tap stays in its own button. It lays nothing out. Each with an example, and eight screens built from the parts: [SCREENS.md](SCREENS.md). |
<!-- /parts table -->

**Keep state in fields.** A box the person ticks is a field on the record (`fields: { book_status: "read" }`), not a
`- [x]` in its body: the vault, the note view and any AI connected to the vault then read the same value. The type and
its fields are the AI's to define (`manage-types` over MCP; write access may make a new type). A field's value is
text (up to 10,000 characters), a number, yes/no, `null` (which removes it), a list of up to 400 texts, numbers or yes/no (a year of
daily check-ins), or a list of up to 200 small objects of those, up to 24 keys each (`ingredients: [{ name, qty,
checked }]`), as an AI writes them, so a record an AI made can be saved back. No deeper than that; at most 50 fields, the
lists of objects 64 KB together; never `published`. A refused field says which and why (`400`, `bad_params`: `field "highlights[0].meta":
nested objects more than 1 level deep aren't allowed`); an app from before T-888 took lists of up to 100 plain values
only. The only types an applet gives or takes away are the
ones its card names for that folder, what it opens there (`fields.opens`): a tag can put a note on the web, so no other.
It never changes a note of the app's own (`applet`, `component`, `parachute-*`, `parachute/*`). An app from before this (T-476) refuses a write
with fields, types or tags (`bad_params`), and its note view doesn't list fields.

**A day as a key.** `when.ymd(t?)` is the day where the person is as `2026-11-17` (today when no moment is given): a
key for a habit's check-ins or a day's note, never the UTC day that `toISOString().slice(0, 10)` gives in the evening.
`when.day` and `when.short` say `Tomorrow` as they say `Today` and `Yesterday`.

An HTML applet has no parts as components, but it is drawn in the look all the same: plain HTML (a title, a list, a
`<button>`, an `<input>`, a `<table>`) comes out in the theme with no CSS of its own, and the parts' classes work in it
(`<button class="pa-button pa-primary">`). It has the kit's calls and the theme tokens; what your own CSS says wins over the
kit's ([THEME.md](THEME.md#the-order-of-styles)).

**Older apps.** An applet lives in the vault, and each device's app updates on its own time, so an applet meets
older apps ([docs/design/VERSIONS.md](design/VERSIONS.md)). Each part has the level of the app it came in. All the
parts above are level 1, the floor: the kit of 11-20, with every prop it lists, but `Table` and `Fields`, which are level 3
(as are the `vaults` and `sharing` words), and `Drawer`, level 4; `vaults.changes`, `compare`, `restore`, `remove` and
the `changes` word are level 5; `vaults.reach`, `manage`, `giveKey`, `endReach` and `stopManaging` are level 6; `still` and `Pages`, and `Page`'s `scroll` and `start` and `Write`'s `dock`, are level 7 (an older app ignores the props; fall back for `still`: `import { still as kitStill } from "parachute"`, then `const still = kitStill ?? (() => getComputedStyle(document.documentElement).getPropertyValue("--t-state").trim() === "0ms")`, which asks what the kit's own `still()` asks); `techne` (and `fields.techne`) is level 8. `Choice`, `Said` and a List row's `go` are level 10; `voice.start` and the calls beside it are level 11; `Figure`, `Tag`, `Meter` and `Row` are level 12; an applet of several files is level 13; `settings`, `useSettings`, a rule naming a settings record and `vaults.move` within a vault are level 14; a rule naming `Parachute/Settings/<Name>` is level 15 (level 14 reads only `Settings/<Name>`); the `yaml` import is level 16; `methods` and `notify` on an http service are level 17 (an older app refuses every service of an applet that declares them; `scripts/check-applet.ts` asks for `needs`). `useQueued` (and `vault.queue`, `vault.queued`, `onQueued`, `vault.queueAttach`, `vault.queueAttachRecording`, `vaults.queue`, `vaults.queued`, `vaults.onQueued`, `vaults.openCompare`) is level 18. `Attachments`, `Attachment`, `Gallery`, `Player`, `Attach`, `useAttachments`, `vault.view`, and `vaults.view` are level 19. Room admin in `publish` (kinds 9000, 9002, 9007) is level 20 (an older app refuses every service of an applet that declares it; `scripts/check-applet.ts` asks for `needs`). `Markdown` is level 21. `Icon`, `StatGrid`, `Switch`, `ChipGroup`, `Split`, and `Mark` (plus `Tag`'s `tone`, and `icon` on `Button`, `List`, `Tabs`, and `Empty`) are level 23. `Section`, `Lead`, `Callout`, `Facts`, `Spark`, `Bars`, `Ring` and `num` (plus `when.md`, `.month`, `.until` and `.duration`; `Card`'s `kicker`, `aside`, `footer`, `media`, `level`, `tone` and `onPress`; `Empty`'s `title` and `action`; a List row's `done`; `Meter`'s `tone`, `limit` and `over`; `Figure`'s `plain`; `ChipGroup`'s `labelled`; `Choice` with five to seven; and the `pa-stack`, `pa-cluster`, `pa-aside`, `pa-cols` and `pa-t-*` classes) are level 24. `Trend`, `Board`, `Timeline` and `Month`, and the 85 icons by domain (`wallet` to `heart-filled`; an older app draws nothing for them), are level 25. `auth: oauth2` on an http service is level 26 (an older app refuses the whole `services` list). A newer prop counts as a newer part,
and an older app ignores it. If an applet uses a part above the floor, either fall back for it, or put
`"needs": <its level>` in `fields` (`"fields": { "contract": 2, "slug": …, "needs": 4 }`, a bare number). With `needs`, an older app lists the applet and says "Update
Parachute to open …" instead of running it (`src/kit/olderApp.test.ts` checks the shipped applets do one or the other).
If an applet touches a part this app has no such name for and then stops, the frame says "This Parachute has no part called Modal." and to tell you: an app can't tell a misspelled part from a newer one, so give the right name, or the `needs` that keeps it off an older app. A call of a newer kit it doesn't have (a lowercase name that isn't a hook, `useX`) says to update rather than that it broke.
A fallback:

```tsx
import { Newer as KitNewer } from "parachute";
const Newer = KitNewer ?? (({ children }: { children?: unknown }) => <>{children}</>);
```

### Saved state

An applet can stop at any moment and lose nothing. The app may unload it to make room (it keeps 6 running on a phone,
12 on a computer), the person may close the app, the phone may restart. What the applet gives the kit to save comes
back when it starts again, before its first paint:

```tsx
const [draft, setDraft] = useSaved("draft", "");      // what is being written
const [tab, setTab] = useSaved("tab", "inbox");        // where it was
<Write label="Your note" value={draft} onChange={setDraft} />
```

- **Saved as it changes.** The kit sends what changed 250 ms after the last change (at most a second while the person
  keeps typing; at once when the applet is hidden), and the app writes it to the device's disk then: a file of the
  applet's own in the app, localStorage in a browser. Nothing waits for a way out, so a force-stop or leaving the
  applet loses at most that last moment. A write that fails is tried again; keys are 1 to 100 plain characters.
- **Setting it back to `initial` forgets it.** Clear a draft when it is sent.
- **Where the page was scrolled** is kept by itself and put back once the page is tall enough again.
- **A new version of the applet waits for typed words.** When its code changes while it is open (the person's AI
  changed it), the app follows at once (the new version, or its card when it must be allowed again), unless the person
  has words typed in a field of it: then a line says a new version is ready, and it is taken once those fields are
  empty or on the person's tap. Clear a field when its words are sent, so a new version isn't held for nothing; keep a
  draft with `useSaved`, so it comes back in the new version.
- **On this device only**, never synced and never in a vault. A draft that should follow the person to another device
  is a note, written by the applet in its own folder. A choice of how the applet works is its settings (below).
- **Gone with Revoke.** When the person revokes the applet (its menu, Settings, or on another device with their key) or
  signs out of its vault, what it saved here is removed: a draft isn't left on the device for whatever is allowed there
  next. A new version the person allows keeps it.
- **256 KB per applet**, the same store as `storage` (`storage.get/set` and `useSaved` see each other's keys). Every
  applet that runs has it, someone else's too; no word in `fields.app` is needed.
- A plain `useState` is lost when the applet stops, as before. In an HTML applet, the calls are
  `parachute.saved.get(key)` (after `ready()`), `parachute.saved.set(key, value)` and `parachute.saved.flush()`.

### Writing offline

`vault.createRecord` and `vault.updateRecord` wait for the vault and fail when it can't be reached, as they always
have. For a write the person shouldn't lose to a train tunnel, use `vault.queue`: the app keeps it on this device and
sends it when the vault can be reached, in the order it was written, once.

```tsx
const { id } = await vault.queue({ path: `Journal/${when.path(Date.now())}`, body: words });  // a new record
await vault.queue({ id, body: words + "\nAnd then rain." });                                 // a change to it
const queued = useQueued();   // [{ id, record, kind, path, state, madeAt, last, recording?, copy? }]
```

- **Judged now, kept, then answered.** A queued write is held to the same card as a direct one (its folders, the types
  it opens there, never the app's own names), and `queue` answers `{ id, path, waiting: true }` only once the write is
  on the device's disk. A new record's `id` is made on the device: never give one. `getRecord(id)` answers a new
  record of yours at once, before it is sent.
- **A change** names a record read on this device (or one you queued), with `if_updated_at` (and `if_body_rev`) from
  that read. Several changes to one record before it is sent go as one. If someone changed it meanwhile, only its
  fields, yours is laid on theirs; if its words changed too, yours is saved beside it as `<name> (offline copy MM-DD
  HH-MM)` and theirs is left alone; if it was removed, yours is saved as a new note in its folder.
- **What the vault refuses** (a 400 or 422) waits for the person in the app's *Waiting to send* sheet, with what the vault
  said, and so does what waits on it (`after`); nothing else is held by it. A sign-in that ran out waits for the person
  to sign in again: nothing is dropped.
- **Files and recordings** go behind what they go onto:
  - `vault.attach(id, source, opts?)` with bytes or a picked file, while the vault can't be reached, keeps the file on
    the device (25 MB at most: a bigger one fails with *Too large to queue offline*) and sends it once it can, onto a
    note it may change, judged as an attach online is (never a code note or one the app guards). `id` may be a record
    you queued: the file goes after it. Its name, picture size, length, `transcribe` and `diarize` go with it. It
    resolves to an `Attachment` with `waiting: true`, `queuedId`, `id: null`, and empty `path` and `embed` until it is
    sent (so it isn't put into the note's words yet). `vault.attachments(id)`, `useAttachments(id)` and
    `<Attachments record={id} />` list it meanwhile, marked *Waiting to send* (*Sign in again to send*, with `waitingOn: "sign-in"`, when the vault's sign-in reads only or ran out), and the sent file takes its place; one the vault refused waits in the app's *Waiting to send* sheet instead.
  - `vault.queueAttach(id, bytes, type, { transcribe?, diarize?, after? })` explicitly stages a file on the device, and
    `vault.queueAttachRecording(id, recording, { transcribe?, diarize?, after? })` queues one of `voice.recordings()` once
    the vault can be reached; `id` may be a record you queued. A recording waiting to go is said so in its row
    (`useQueued()` rows of kind `attach` name it in `recording`); removing it from the device takes its send away too.
- **When it was written:** `vault.queue(record, { madeAt })` files a new record by the moment it was written (an ISO
  time), never by when the vault took it: a journal entry at 23:50 stays on its day.
- **Through `vaults`:** an applet with the `vaults` word queues anywhere it may write with `vaults.queue(vault, record,
  { after?, madeAt? })`, judged as `vaults.create` / `vaults.update` are (a type that publishes is refused; offline the
  vault's types are judged from the copy kept of its last read, and with none, names wait for the vault). `vaults.queued(vault?)`
  and `vaults.onQueued(cb)` list what waits for the vaults it was given; `vaults.openCompare(vault, id)`, during a tap,
  opens the app's Compare for an offline copy (`copy` on a row in state `conflict`).
- The app's foot line says "2 waiting to send" for every applet; `useQueued()` (or `vault.queued()` and
  `onQueued(cb)`) is for saying it in your own screen. An app from before 12-11 has none of these: check
  `typeof vault.queue === "function"` and fall back to `createRecord`.

### Keeping folders offline

To let an applet query records and open attached files while offline, declare the folders it keeps in `fields.offline`
or call `vault.keep` at runtime:

```json
"offline": {
  "keep": [{ "folder": "Books/", "files": "all" }]
}
```

```tsx
await vault.keep?.({ pathPrefix: "Books/", files: "all" });
const kept = await vault.kept?.();   // [{ pathPrefix, files, state, syncedAt, itemCount, byteSize, skippedFiles }]
await vault.unkeep?.({ pathPrefix: "Books/" });
```

- **Scoped to read grants:** `fields.offline.keep`, `vault.keep` and `vault.kept` take only folders the applet may read
  (`vault.unkeep` lets go of the applet's own keep of any folder, and never of another's). Every offline query, local search, and `vault.file` read enforces the exact same read-folder
  grant check as the hub.
- **Online vs offline:** while online, the hub remains the authority. When offline inside a kept folder, `vault.queryRecords`,
  `vault.getRecord`, `vault.listTags`, and `vault.file` evaluate locally over the kept records and files, merging pending
  outbox writes so offline creations and edits appear immediately. Local `search` runs a plain case-insensitive word match
  over title, path, tags, fields, and body ("On this device"; the answer carries `x-parachute-local-search`). A folder
  answers offline once it has been read from the hub (`syncedAt` set); before that, and outside a kept folder, reads fall
  back to the copies kept of earlier reads, otherwise fail with the message `"not on this device"`.
- **Storage limits & lifecycle:** per-vault defaults are 1 GB on native and 200 MB on web (adjustable in Settings → Storage),
  with a 100 MB single-file cap (files over 100 MB are skipped and listed in `skippedFiles`). Kept folders are never silently
  evicted; when a vault cap is reached, syncing pauses (`state: "paused_cap"`). Signing out wipes kept data; the hub
  refusing the sign-in itself wipes someone else's shared vault and locks your own (`state: "locked"`) until you sign in
  again (a refusal of one read is only that folder's `lastError`); revoking an applet removes folders kept only by that
  applet.
- **The person decides:** Settings → Applets lists each applet's kept folders with a toggle, and Settings → Storage shows
  every kept folder's size with **Remove from this device**. A folder the person turned off or removed isn't kept again
  from `fields.offline` when the applet next opens.

### Files and attachments

A record's words and its files take two lines:

```tsx
<Note id={rec.id} body={rec.body} />
<Attachments record={rec.id} add />
```

- **Each file once.** `Attachments` leaves out what the `Note` above draws (its pictures, and its sounds where it
  plays them), shows the other pictures as a `Gallery`, sounds as a `Player`, and other files as rows.
- **One viewer.** A tap on a picture or a file opens the app's full-screen viewer (`vault.view`), outside the frame:
  zoom, swipe to the next, read a text file, Save or Share the rest (64 MB at most). An SVG is never drawn as a picture.
- **One player.** `Player` plays on the app's player: one sound at a time, of any length, a recording sent in parts
  as one, and it plays on above the bar when the applet is left.
- **Your own layout.** `useAttachments(rec.id)` gives the files; draw them with `Gallery`, `Attachment` and
  `Player`, and add with `<Attach to={rec.id}>`. Level 19: set `"needs": 19`, or fall back.
- **As a website,** the same parts work on the vault the visitor linked; the viewer is drawn on the page.

### Its settings

**The one way an applet keeps the person's choices** (where things land, what shows, a default type): a record of their
own at `Parachute/Settings/<Name>` (a legacy `Settings/<Name>` from 0.9.0 is still read: see *Moving from Settings/*
below). Its fields hold the choices; its body says in plain words what they mean, so the person reading their vault,
and their AI, know what it is and can change it. Not in the applet's own record (a change there changes its code's
fingerprint, asks to be allowed again, and an update to the applet would write over the choices), and not in `useSaved`
(one device only: choices follow the person to every device). A rule naming `Parachute/Settings/<Name>` is level 15:
give the record `"needs": 15` (a level-14 app, 0.9.0, reads only `Settings/<Name>` and says to update instead).

Ask for the record in `access` like any note; a rule may name this one record (no trailing `/`), and it reaches that
note alone, never folder-wide `Parachute/Settings/` or `Settings/`. Name it for the applet (its manifest's `name` or
`id`): the card then says *Keep its settings in the note Parachute/Settings/Recipe cards*, quietly. A
`Parachute/Settings/` record named for another applet is refused; a legacy `Settings/<Other>` is said as a note it reads
and changes, stressed.

```yaml
access:
  - vault: here
    allow:
      - { path: Recipes/, verbs: [read, create, update] }
      - { path: Parachute/Settings/Recipe cards, verbs: [read, create, update] }
```

The kit does the rest (`settings` and `useSettings`):

```tsx
const DEFAULTS = { sort: "name", show: ["soup", "bread"] };
const explain = (c: typeof DEFAULTS) => `Recipes are sorted by ${c.sort}; the shelf shows ${c.show.join(", ")}.`;
const [choices, save, { ready, saved }] = useSettings("Recipe cards", DEFAULTS, { explain });
<Button onClick={() => void save({ ...choices, sort: "date" })}>Sort by date</Button>
```

- **Nothing until saved, bar one case.** With no record, `choices` are the defaults and nothing is written; the first `save` makes
  `Parachute/Settings/<Name>` (or changes a legacy `Settings/<Name>` already there, when `access` lets it), later ones
  change it. A save reads the record just before it writes and names that version (`if_updated_at`, read again if it changes in between):
  what the person saves last is what holds, over a change their AI made while the screen was open.
- **Written the first time.** `useSettings(name, defaults, { initialSave })`: on an applet's first run, when no settings note exists yet and the person's own main vault can be written without asking (never the write-ask), the kit writes `initialSave` (a value, or a function that returns one; else the defaults) once to `Parachute/Settings/<Name>`, so the person and their AI can see and change it. `initialSave: false` turns that off. The frame's `vault` object has an optional `vault.mayKeepSettings?(): Promise<boolean>` that says whether this is allowed here; an older app lacks it, and then nothing is written. Capture writes its four starter modes this way.
- **Read as written.** Each default takes the record's value when it holds one of the same kind (text, a number,
  yes/no, a list); a value of another kind, or a choice the applet dropped, leaves the default. A value of the right
  kind is handed over as it is: the person or their AI may have written it, so check it as you would their words
  (Capture reads a folder without its slash as that folder, and one it can't use as `Inbox/`).
- **Named for the applet.** `Parachute/Settings/<name>` is keyed by the applet's own name (or id).
- **Moving from Settings/.** An applet that kept `Settings/<name>` in 0.9.0 asks for the new record and keeps the old
  one to read only: `{ path: "Settings/<name>", verbs: [read] }` (Capture does). The kit reads the new record first,
  else the old one; the first save writes the new record, and the old one is left as it was (the applet can't change
  it). An applet that keeps `Settings/<name>` with `update` stays there: nothing moves it.
- **Through `vaults`.** An applet held to the vault the person picked passes `store: settings.vaults(key)` (the record
  goes in that vault, through `vaults.*`, at `Settings/<name>`: `vaults` can't tell whose a `Parachute/Settings/` record is); any `{ get(path), create(rec), update(id, change) }` does.
- Outside a screen: `settings(name, DEFAULTS, { explain }).read()` and `.save(values)`.

Capture is the worked case (`applets/capture.tsx`, `Parachute/Settings/Capture`, or legacy `Settings/Capture` where it
already is): its modes (each a name, a folder that may hold
`{year}`, `{month}`, `{day}` or `{date}`, and an optional type and tags; one line each, `journal | Journal |
Journal/{year}/{month}-{day}/ | #journal`) and which one is the default.

### Links

A link to a note is written one way, and stored that way: **the note's address on its hub**,

```
https://<hub>/vault/<vault>/view/<id>
```

the page the hub itself serves for the note (to anyone when the note is published, and to someone with a key for that
vault otherwise). So the link works outside Parachute too, and inside the app it opens the note. Get it with
`await link.to(record)` (a note of the applet's own vault) and put it in the text you write; never build it by hand.

The kit also reads two short forms, which applets read but never write:

- `<vault>:<ULID>`, a vault by its name and a note's id: `home:01KA3Z9V6B2W8XQJ4M7N5P0R1S`, as an AI writes in chat.
- `[[Path or Title]]` inside a note: a note in the same vault, by its path, or beside the note it is in, and only in the
  folders the applet may read (a path can be guessed: the app won't say what is there to an applet that can't read it).

And the address Parachute's web app shows for a note (`https://<hub>/surface/parachute/v/<vault>/n/<id>`), or its path alone
(`/surface/parachute/v/<vault>/n/<ULID>`, read as `<vault>:<ULID>`).

And an applet's address in the web app, as an AI hands it to the person after making one:
`https://<app>/v/<vault>/a/<applet's record id>`, with `?note=<id>` for a record opened in it. A tap opens the applet
in the app (handed the record when its `opens` claims it). Anything else of that shape (an id that isn't an applet's,
a vault they haven't added) is a web address like any other.

Draw links only with the kit: `Linked` for text you show as it is (a message, a mail), `Link` for one link you place,
and `Note` for a note's text. Each asks the app what a note link leads to, and the app answers from the vaults the
person has, without telling the applet which those are:

| The link | What the person sees | A tap |
|---|---|---|
| a note in a vault they have | a link | opens the note in the app: in the applet whose `opens` takes its kind, else the plain note view |
| a note in the applet's own vault whose Parachute can't be read now (off the network or the tailnet, say) | a link | opens the note's screen, which says why plainly, with Try again |
| an address of a vault they haven't added | a link | the app's link screen, which says so and offers to add that Parachute |
| an address in a vault they have whose note part isn't an id, or whose note isn't there | a link | the app's link screen, which opens what the vault has at that address, or says it isn't there |
| a `<vault>:<ULID>` of a vault they don't have, or of a note that isn't there (or, in another vault, that can't be asked now); a `[[wikilink]]` to nothing | plain text, asked again when they come back to the applet (at most once a minute) | nothing: no guess |
| any other `http`, `https` or `mailto` address | a link | the browser or mail app (with `links`) |
| a `matrix:` URI (`matrix:r/…`, `matrix:u/…`, `matrix:roomid/…[/e/…]`) | a link | its `https://matrix.to/#/…` page in the browser (with `links`); the raw `matrix:` never leaves the app |
| any other scheme given to `Link` (`mid:`, `file:`, `javascript:`, `data:`, `smb:`, a malformed `matrix:`…) | plain text | nothing |

The app looks a note up by its id only: an address or short form that names a path or a title is never asked for, and
a note found some other way doesn't count, so an applet can't learn which notes exist outside what it may read.

A long-press (a right-click on a computer) on a note link asks with **Open with…** instead. Note links need `open` in
`fields.app`; without it they are drawn as text (an address as a web address). The shipped applets link only through
the kit (`src/kit/links.test.ts` checks it): no `<a>` of their own, no `app.openLink` of their own, and no `app.open` but in a home applet (one that asks for `pins` or `recent`), for the app's own places.


## Make it look like Parachute

An applet looks like the rest of Parachute without any CSS of its own, and it may have a layout of its own as well.
Three steps, in this order:

1. **Draw it with the parts.** `Page` is the screen: its title in the display serif, its width and margins, a column
   that scrolls ([LOOK.md](LOOK.md)); a line to write in is pinned at its foot (`Write dock`). `Section` names a
   group and `Lead` says the one thing the screen is about. `List` holds rows, `Card` a block
   that stands apart, `Field`, `Search` and `Write` take words, `Button` acts (one `primary` on a screen), `Tabs`
   switch places, `Table` and `Fields` show records, `Facts` reads them, `Spark`, `Bars` and `Ring` chart them,
   `Empty`, `Loading` and `Problem` say what state it is in, `Callout` says what to know or do,
   `Drawer` holds a detail or a short form, and `toast` says what an action did. Each part follows the person's
   theme and their look (Paper or Ink, with Daylight as a mode), light and dark, on a phone and a computer. Every part,
   with when to use it and the code that draws it: [PARTS.md](PARTS.md); whole screens: [SCREENS.md](SCREENS.md);
   drawn live in the app at Applets › Parts for building applets.
2. **Plain HTML is drawn too.** `<h1>`, `<p>`, `<ul>`, `<table>`, `<blockquote>`, `<button>`, `<input>` and
   `<select>` come out in the theme. That is for an applet written as an HTML page, where the parts' classes give
   the same look as the parts (`<button class="pa-button pa-primary">`, `<div class="pa-card">`), and for text in
   TSX (a heading, a paragraph). In TSX, what a part draws (a button, an input, a list, a link) is the part.
3. **Your own layout is welcome.** A board, a week of days, a hero with a picture beside a list: arrange the parts
   and your own markup as the screen needs. The safe way:
   - **One root class.** Give the screen's outer element one class of your own (`className="habits"` on `Page`) and
     start every rule with it (`.habits .week`), so your names never meet the kit's or another applet's.
   - **Layout with grid and flex**, or the kit's classes first: `pa-stack`, `pa-cluster`, `pa-aside`, `pa-cols`,
     `pa-grid`, `pa-actions` ([SCREENS.md](SCREENS.md#layout)).
   - **Text with the type roles**, never a `font:` of your own: `pa-t-display`, `pa-t-title`, `pa-t-head`,
     `pa-t-lead`, `pa-t-body`, `pa-t-small`, `pa-t-label`, and `pa-t-num` for figures that line up.
   - **Colour, space, corners and depth from tokens**, never fixed values: colours `var(--ink)`, `var(--ink-muted)`,
     `var(--line)`, `var(--accent)`, `var(--accent-fill)`, `var(--surface)`, `var(--fill)`; space `var(--s1)` …
     `var(--s6)`, `var(--pad)` and `var(--gap)`; rules `var(--border-w)`, `var(--line-row)`; corners
     `var(--radius-card)`, `var(--radius-field)`; depth `var(--shadow-card)`. A fixed colour or size breaks in dark
     mode and on an e-paper screen. The tokens: [THEME.md](THEME.md#in-an-applet).
   - **The four rules** of [THEME.md](THEME.md#for-your-ai) for a style of your own: a colour that is not a token goes
     inside `:root:not([data-daylight="true"])`, so Daylight stays black on white; motion follows the theme's times or
     `still()`; fonts and pictures are `data:` URLs (the frame fetches nothing); a colour of your own comes in a light
     and a dark value, never your text on a token's background or the other way round.

   What you write wins over the kit's own rules ([THEME.md](THEME.md#the-order-of-styles)). Vault's stylesheet,
   `applets/vault/styles.css`, is a full example: everything under `.vlt`, columns from 1000 px wide, all on tokens.

```tsx
import { Page, Section, List, when } from "parachute";

const css = `
.habits .week { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: var(--s2); }
.habits .day { padding: var(--s2); border: var(--border-w) solid var(--line); border-radius: var(--radius-field); }
.habits .day[data-done] { background: var(--accent-fill); color: var(--accent-text); }
`;

export default function Habits({ days, rows }: { days: { key: string; at: string; done: boolean }[]; rows: { key: string; title: string }[] }) {
  return (
    <Page title="Habits" className="habits">
      <style>{css}</style>
      <Section title="This week">
        <div className="week">
          {days.map((d) => (
            <div key={d.key} className="day" data-done={d.done || undefined}>
              <span className="pa-t-label">{when.md(d.at)}</span>
            </div>
          ))}
        </div>
      </Section>
      <List label="Today" rows={rows} />
    </Page>
  );
}
```

### What to leave out

Check the screen against this list before you hand it over. Each is a thing a made screen doesn't do:

- every block in a card, or a card inside a card (a group is a `Section`);
- three equal stat tiles and nothing else (say what they mean: a `Lead`, a chart, what needs the person);
- the page's title said again in a card under it;
- an icon on every row that means nothing, or emoji where an `Icon` exists;
- everything centred, or labels in capitals everywhere;
- a gradient, or a tone used as decoration (a tone is a status, with a word or an icon);
- a second `primary` button;
- made-up sample rows left in;
- an empty screen that says only "Nothing yet" (say what will be here, and give the action that starts it);
- a computer's width filled by one stretched phone column (`Page` keeps a reading measure; `wide` with `pa-aside` or
  `pa-cols` for more);
- a fixed colour, size or font anywhere: it must read in light, in dark and on the Daylight's black and white.

And keep what a person expects: one title, with the content starting at the top (no empty hero, no big gaps); the
`Page` holds the column that scrolls, and what the person writes in as they read is a `Write dock`; every state has
words (`Loading`, `Empty` with what to do, `Problem` with Try again, a `toast` after an action); it works at 390 px (a
phone) and 1440 px (a computer); motion of your own asks `still()`.

With this repo checked out, `npx vite-node scripts/check-applet.ts applets/<name> --craft` reports what of this list
it can see in the code (more than one primary on the page or in one `Drawer`, a `Card` in a `Card`, an `Empty` with no
action, many parts and no focal one). A `Drawer` is a screen of its own: its one primary (Save, Add) is not a second on
the page. It is advice: it never fails the check.

### See it before you hand it over

With this repo checked out, draw it: `npm run bench -- applets/<name>.tsx --shots <dir>` runs the applet in the real
frame on a phone, a tablet, a computer and the Daylight's black and white, in each theme, empty and with sample data,
and writes a picture of each (`<theme>-<viewport>-<state>.png`; [BENCH.md](BENCH.md)). **Look at the pictures**, every
one: a test passes a screen nobody would want. It fails what a person would trip on: an error, sideways scroll, a
blank band, text under 4.5:1 contrast, a control under 44 px on a phone, motion when the person asked for none.

A chat AI without the repo sees the device's report instead ([below](#after-you-change-it-the-change-note-and-the-devices-report)):
whether the screen scrolled sideways, how tall it was against the screen, how many surfaces deep it went, and whether
it had a focal part.

## Start from the template, check before it goes in

With this repo checked out, the shortest way in is to copy the starter and check it before it goes into a vault:

- `applets/starter.json` and `applets/starter.tsx`: a small applet that lists, searches, adds, opens and edits notes in
  `Notes/`, and draws the pictures attached to them (`<Note id={…} />`). Change its `path` (two applets can't share one; put yours in `Parachute/Applets/`, the starter stays where it was first installed), its `slug` and `name`, and its folder, which is written in three
  places: `FOLDER` in the `.tsx`, the `access` rule's `path`, and the `opens` entry's `path`. Its name is `NAME` in the
  `.tsx`, the same as the `.json`'s `name`. `e2e/starter.spec.ts` runs
  it as shipped, against a real hub.
- `applets/parachute.d.ts`: types for `import { … } from "parachute"`, for an editor (a test holds it to the kit's parts
  and type-checks the starter against it).
- `npx vite-node scripts/check-applet.ts applets/<name> [--strict]`: reads the record as the app does (both the current
  Schema 34 `parachute/applet` flat-fields shape and the legacy `tags: ["applet"]` + `fields.applet` shape), compiles the
  code with the app's compiler, refuses what the frame won't load (an npm
  package, a relative file), and says which parts need a higher `needs` and what the kit would draw instead.
  `--strict` fails on a warning too. `--craft` also says what of [What to leave out](#what-to-leave-out) it can see
  (advice: it never fails the check).
- `npm run bench -- applets/<name>.tsx --shots <dir>`: draws it on each screen, look and vault, and writes the
  pictures; look at them ([See it before you hand it over](#see-it-before-you-hand-it-over)).

## An applet of several files

A small applet is one record. A big one (a few hundred lines and up) can be a folder: its main record, and files of
its own beside it, each a record in the folder named after it. The main record imports them by path:

```
Parachute/Applets/Reading          the applet: typed parachute/applet, its manifest in fields, its main module in body
Parachute/Applets/Reading/books    extension tsx: what a book is, the one read the screens share
Parachute/Applets/Reading/shelf    extension tsx: a part of its own
Parachute/Applets/Reading/styles   extension css: your own CSS, on the theme tokens
```

```tsx
import { Shelf } from "./shelf";
import { useBooks } from "./books";
import "./styles.css";
```

- A file is `./name` (a TSX or JSX module) or `./name.css` (CSS); `name` is lower-case letters, digits and dashes, 40
  at most. Only its own folder, one level: no `../`, no `./a/b`. 24 files at most, and keep nothing else in the folder.
  A file carries no types or tags (a record there typed `parachute/applet` or `parachute/component`, or tagged `applet` or `component`, is that, not a file).
- A file may import what the main record may (`react`, `parachute`) and the applet's other files; only the main record
  imports a component (`component:<id>`).
- The files are the applet's code. Its hash covers every file, so a change to any one is a change to the applet: the
  card asks again before the new version runs, lists the files ("Has 4 files of its own in its folder") and names the file that changed. A file written
  while the applet is open is seen at once, as a change to its record is. Vault's list of applets says the same.
- They are the app's own records, as the applet's is: no applet writes one, and they don't show among a vault's notes.
  That holds for every record with the extension `css`: a vault keeps CSS only as an applet's.
- Give the record `"needs": 13`: an older app can't load the files, and says "Update Parachute" instead.
- Write each file with `create-record` (`path: "Parachute/Applets/Reading/shelf"`, `extension: "tsx"`, no types or tags), and change one
  with `update-record`, as for the main record. Check the whole folder first: `npx vite-node scripts/check-applet.ts
  <stem> --strict` reads the files from a folder named `<stem>` beside `<stem>.json`.

Parachute's own applets are one record each, and bring in nothing from a vault: a copy made with Make it mine is one
record too, until Parachute's own are folders.

## A project of many files

An applet is one record of code, but it needn't be written as one file. A React project of many files (its own
modules, a context, npm packages) becomes one record with:

```bash
# from this repo; the paths are your project's
npx vite-node scripts/bundle-applet.ts ../my-applet/src/main.tsx --record ../my-applet/applet.json [--out dir] [--minify]
```

`applet.json` is the record's `path`, `types` (or legacy `tags`) and `fields`, as `applets/starter.json`. It writes `<stem>.bundled.json`
and `<stem>.bundled.jsx` (one ES module, JSX already compiled) and checks them as `check-applet.ts` does. What the frame
gives stays an import: `react`, `react-dom`, `react-dom/client`, `react/jsx-runtime`, `parachute`, `yaml` and `component:<id>`.
Everything else is folded in, built for production; any other path into those packages (`react-dom/server`) is refused,
as the frame would refuse it. Each import is said once at the top of the file, where the frame reads them. A stylesheet
or a picture is refused, with the reason: an applet draws with the kit and theme tokens. It may `await`
at its top level. `e2e/fixtures/bundled` is a small project done this way, and `e2e/bundled.spec.ts` runs it.

How big it may be:
- Opened from someone else's vault, the code may be 200 KB at most (`MAX_CODE_CHARS`). From your own, the app sets none.
- The device keeps an applet compiled when its compiled code is 250 KB or less (`KEEP_ONE_CHARS`, a quarter of the
  1 MB kept). A bigger one still runs, but it is compiled again on each open. `--minify` is the first thing to try.

## As a website

The same code, unchanged, can be a website people link their Parachute to (`packages/applet-kit`):

```bash
APPLET=applets/starter npx vite --config packages/applet-kit/site/vite.config.ts
```

The page asks for a Parachute's address and a vault, and the hub asks its person to approve the website for that
vault's read and write. Then the applet runs on it, in the app's look and fonts. What a folder applet uses crosses: the
kit's parts, `vault`, `useSaved` and `saved` (kept in this browser, per linked vault, forgotten on Unlink) and
`theme`. `app` only opens a web link. `vaults`, `services`, `storage`, `voice` and `signal` read as `undefined`, so
the applet still builds and can fall back; `component:` imports are the app's. A project of many files serves the
same way from its bundle: `APPLET=applets/applet.bundled`. On the website the scope is the whole vault the person approved, not the folders the card names, so a website
is for applets people trust with that vault. `e2e/website.spec.ts` links the starter to a real hub this way.

## A worked example

These are the exact arguments for the MCP tool `create-record` on a current Schema 34 vault (Core 0.9.2+; the same body
works for `POST /api/records`). On an older pre-Schema-34 hub (pre-0.9.2), use `"tags": ["applet"]` (or `"types":
["applet"]` on 0.9.0–0.9.1 if `applet` is defined as a type) with the manifest keys nested under `fields.applet` and
`"id"` in place of `"slug"`; a hub before 0.9 has only `create-note` and `/api/notes`, with `content` for `body` and
`metadata` for `fields`. Check the vault's own served authoring recipe (`docs {topic: "build/make-an-applet"}`) if
unsure which shape your hub uses. The note-named calls in the kit (`queryNotes`, `getNote`, `createNote`, `updateNote`)
work too.

```json
{
  "path": "Parachute/Applets/Recipe cards",
  "extension": "tsx",
  "types": [
    "parachute/applet"
  ],
  "fields": {
    "contract": 2,
    "slug": "recipe-cards",
    "name": "Recipe cards",
    "glyph": "❀",
    "note": "the recipes, to read and add to",
    "access": [
      {
        "vault": "here",
        "allow": [
          {
            "path": "Recipes/",
            "verbs": [
              "read",
              "create"
            ]
          }
        ]
      }
    ],
    "opens": [
      {
        "type": "recipe",
        "path": "Recipes/"
      }
    ]
  },
  "body": "import { useEffect, useRef, useState } from \"react\";\nimport { Button, Days, Empty, Field, List, Loading, Note, onOpen, Page, ready, vault, when } from \"parachute\";\n\ntype Recipe = { id: string; path: string; updatedAt: string | null; tags?: string[]; body?: string };\nconst nameOf = (r: Recipe) => r.path.replace(\"Recipes/\", \"\");\n\nexport default function RecipeCards() {\n  const [recipes, setRecipes] = useState<Recipe[] | null>(null);\n  const [open, setOpen] = useState<Recipe | null>(null);\n  const shown = useRef<HTMLElement>(null);\n  const load = () => vault.queryRecords({ pathPrefix: \"Recipes/\", tag: \"recipe\", includeBody: true }).then((rows: Recipe[]) => setRecipes(rows));\n  useEffect(() => {\n    ready().then(load);\n    return onOpen((o: { note: { id: string } }) => vault.getRecord(o.note.id).then(setOpen));\n  }, []);\n  // a recipe opened (or followed from a link) comes into view: below the list on a phone\n  useEffect(() => { if (open) shown.current?.scrollIntoView({ block: \"start\" }); }, [open]);\n  const add = async (name: string) => {\n    const made: Recipe = await vault.createRecord({ path: `Recipes/${name}`, body: `# ${name}\\n\\n## Ingredients\\n\\n## Steps\\n` });\n    await load();\n    setOpen(await vault.getRecord(made.id));\n  };\n  const follow = (target: string) => { const r = recipes?.find((x) => nameOf(x) === target || x.path === target); if (r) setOpen(r); };\n  return (\n    <Page title=\"Recipe cards\" wide onRefresh={load}>\n      <div className=\"pa-grid\">\n        <section>\n          <Days times={(recipes ?? []).map((r) => r.updatedAt)} label=\"changed, the last four weeks\" />\n          <Field label=\"New recipe\" placeholder=\"A name\" action=\"Add\" onAction={add} />\n          {recipes === null ? <Loading /> : recipes.length\n            ? <List label=\"Recipes\" rows={recipes.map((r) => ({ key: r.id, title: nameOf(r), aside: when.short(r.updatedAt), onPress: () => setOpen(r) }))} />\n            : <Empty>No recipes yet. Add one above, or ask your AI to.</Empty>}\n        </section>\n        {open && (\n          <section aria-label=\"Recipe\" ref={shown}>\n            <Button kind=\"quiet\" onClick={() => setOpen(null)}>Close</Button>\n            <Note body={open.body ?? \"\"} path={open.path} tags={open.tags} onLink={follow} />\n          </section>\n        )}\n      </div>\n    </Page>\n  );\n}\n"
}
```

The code in `body`, laid out:

```tsx
import { useEffect, useRef, useState } from "react";
import { Button, Days, Empty, Field, List, Loading, Note, onOpen, Page, ready, vault, when } from "parachute";

type Recipe = { id: string; path: string; updatedAt: string | null; tags?: string[]; body?: string };
const nameOf = (r: Recipe) => r.path.replace("Recipes/", "");

export default function RecipeCards() {
  const [recipes, setRecipes] = useState<Recipe[] | null>(null);
  const [open, setOpen] = useState<Recipe | null>(null);
  const shown = useRef<HTMLElement>(null);
  const load = () => vault.queryRecords({ pathPrefix: "Recipes/", tag: "recipe", includeBody: true }).then((rows: Recipe[]) => setRecipes(rows));
  useEffect(() => {
    ready().then(load);
    return onOpen((o: { note: { id: string } }) => vault.getRecord(o.note.id).then(setOpen));
  }, []);
  // a recipe opened (or followed from a link) comes into view: below the list on a phone
  useEffect(() => { if (open) shown.current?.scrollIntoView({ block: "start" }); }, [open]);
  const add = async (name: string) => {
    const made: Recipe = await vault.createRecord({ path: `Recipes/${name}`, body: `# ${name}\n\n## Ingredients\n\n## Steps\n` });
    await load();
    setOpen(await vault.getRecord(made.id));
  };
  const follow = (target: string) => { const r = recipes?.find((x) => nameOf(x) === target || x.path === target); if (r) setOpen(r); };
  return (
    <Page title="Recipe cards" wide onRefresh={load}>
      <div className="pa-grid">
        <section>
          <Days times={(recipes ?? []).map((r) => r.updatedAt)} label="changed, the last four weeks" />
          <Field label="New recipe" placeholder="A name" action="Add" onAction={add} />
          {recipes === null ? <Loading /> : recipes.length
            ? <List label="Recipes" rows={recipes.map((r) => ({ key: r.id, title: nameOf(r), aside: when.short(r.updatedAt), onPress: () => setOpen(r) }))} />
            : <Empty>No recipes yet. Add one above, or ask your AI to.</Empty>}
        </section>
        {open && (
          <section aria-label="Recipe" ref={shown}>
            <Button kind="quiet" onClick={() => setOpen(null)}>Close</Button>
            <Note body={open.body ?? ""} path={open.path} tags={open.tags} onLink={follow} />
          </section>
        )}
      </div>
    </Page>
  );
}
```

## A home applet

The applet the app opens on start, which the person or their agent chooses ([NAVIGATION.md](NAVIGATION.md)). Any
applet can be one; this one shows what changed lately across all the person's vaults, a day at a time, and their
pinned applets. It reads no folder of its own vault, so it has no `access`; it asks the app for the three things in
`fields.app`, and its card says so. Create it with `create-record`:

```json
{
  "path": "Parachute/Applets/Home",
  "extension": "tsx",
  "types": [
    "parachute/applet"
  ],
  "fields": {
    "contract": 2,
    "slug": "home",
    "name": "Home",
    "glyph": "⌂",
    "note": "what changed lately, and your pins",
    "app": [
      "recent",
      "pins",
      "open"
    ]
  },
  "body": "import { useEffect, useState } from \"react\";\nimport { app, Days, Empty, List, Loading, Page, ready, when } from \"parachute\";\n\ntype Recent = { vaultName: string; title: string; updatedAt: string | null; href: string };\ntype Place = { name: string; glyph: string; href: string; home: boolean };\n\nexport default function Home() {\n  const [recent, setRecent] = useState<Recent[] | null>(null);\n  const [pins, setPins] = useState<Place[]>([]);\n  const load = () => Promise.all([app.recent({ limit: 40 }), app.pins()])\n    .then(([r, p]: [Recent[], Place[]]) => { setRecent(r); setPins(p.filter((x) => !x.home)); }, () => setRecent([]));\n  useEffect(() => { ready().then(load); }, []);\n  const days: { label: string; notes: Recent[] }[] = [];\n  for (const n of (recent ?? []).slice(0, 12)) {\n    const label = when.day(n.updatedAt) || \"Earlier\";\n    if (days.at(-1)?.label !== label) days.push({ label, notes: [] });\n    days.at(-1)!.notes.push(n);\n  }\n  const vaults = new Set((recent ?? []).map((n) => n.vaultName)).size;\n  return (\n    <Page kicker={when.date(new Date())} title=\"Lately\" wide onRefresh={load}>\n      {recent === null ? <Loading /> : <p>{`${recent.length} notes lately, in ${vaults} ${vaults === 1 ? \"vault\" : \"vaults\"}.`}</p>}\n        <Days times={(recent ?? []).map((n) => n.updatedAt)} days={14} label=\"the last two weeks\" />\n      <div className=\"pa-grid\">\n        <section aria-label=\"Lately\">\n          {days.map((d) => <List key={d.label} label={d.label} rows={d.notes.map((n) => ({ key: n.href, title: n.title, meta: n.vaultName, aside: when.time(n.updatedAt), onPress: () => app.open(n.href) }))} />)}\n          {recent !== null && !recent.length && <Empty>Nothing written yet.</Empty>}\n        </section>\n        {pins.length > 0 && <List label=\"Pinned\" rows={pins.map((p) => ({ key: p.href, title: p.name, glyph: p.glyph, onPress: () => app.open(p.href) }))} />}\n      </div>\n    </Page>\n  );\n}\n"
}
```

Then make it the first screen: set `start` in the open setup's record (`Parachute/Setups/<id>`, or the older name the record already has,
[NAVIGATION.md](NAVIGATION.md#setups)):

```json
"start": { "vault": "<the vault's name>", "applet": "Parachute/Applets/Home" }
```

The next time the app starts, it opens on Home and shows its card; once the person taps Allow, it opens there by itself.
They can also choose it in Settings → **Your setup** → **Opens on** (it lists the applets on the bar), or long-press it in Applets
and tap **Open on start**, and pin it first on the bar.

No home applet ships with the app: Parachute's own `home` was retired on 12-05 (T-582; Vault is the starting layout's home), and the personal `today` applet is gone from the app. `app.open` also takes an applet
at a room, `/v/<vault>/a/<applet>?room=<id>[&event=<id>]`: the applet hears it as its launch (`onLaunch`), as from a
notification's tap (or `app.open(href, { room, event, record, thread })`, the table above). The installer fills a quoted `"{{name}}"` in an applet's code from `--set` (`applets/record.ts`), so
such a value is part of the code the person approves.

The code in `body`, laid out:

```tsx
import { useEffect, useState } from "react";
import { app, Days, Empty, List, Loading, Page, ready, when } from "parachute";

type Recent = { vaultName: string; title: string; updatedAt: string | null; href: string };
type Place = { name: string; glyph: string; href: string; home: boolean };

export default function Home() {
  const [recent, setRecent] = useState<Recent[] | null>(null);
  const [pins, setPins] = useState<Place[]>([]);
  const load = () => Promise.all([app.recent({ limit: 40 }), app.pins()])
    .then(([r, p]: [Recent[], Place[]]) => { setRecent(r); setPins(p.filter((x) => !x.home)); }, () => setRecent([]));
  useEffect(() => { ready().then(load); }, []);
  const days: { label: string; notes: Recent[] }[] = [];
  for (const n of (recent ?? []).slice(0, 12)) {
    const label = when.day(n.updatedAt) || "Earlier";
    if (days.at(-1)?.label !== label) days.push({ label, notes: [] });
    days.at(-1)!.notes.push(n);
  }
  const vaults = new Set((recent ?? []).map((n) => n.vaultName)).size;
  return (
    <Page kicker={when.date(new Date())} title="Lately" wide onRefresh={load}>
      {recent === null ? <Loading /> : <p>{`${recent.length} notes lately, in ${vaults} ${vaults === 1 ? "vault" : "vaults"}.`}</p>}
        <Days times={(recent ?? []).map((n) => n.updatedAt)} days={14} label="the last two weeks" />
      <div className="pa-grid">
        <section aria-label="Lately">
          {days.map((d) => <List key={d.label} label={d.label} rows={d.notes.map((n) => ({ key: n.href, title: n.title, meta: n.vaultName, aside: when.time(n.updatedAt), onPress: () => app.open(n.href) }))} />)}
          {recent !== null && !recent.length && <Empty>Nothing written yet.</Empty>}
        </section>
        {pins.length > 0 && <List label="Pinned" rows={pins.map((p) => ({ key: p.href, title: p.name, glyph: p.glyph, onPress: () => app.open(p.href) }))} />}
      </div>
    </Page>
  );
}
```

## An applet for an area

A page for one area of your life (the garden, a client, a class) where you talk about it beside its notes:
the area's room on a relay, and its folder in the vault. Two columns on a wide screen, the room kept in view; one
column on a phone (the area's note, the room, then the other notes).

### What it declares

The record for an area Garden. `<…>` are the values for this person: the relay, Garden's room (its NIP-29 id) and
a trusted key (hex).

```json
{
  "path": "Parachute/Applets/Garden",
  "extension": "tsx",
  "types": ["parachute/applet"],
  "fields": {
    "contract": 2, "slug": "garden", "name": "Garden", "glyph": "❦",
    "note": "the Garden room, to talk with Uni there, beside the area's notes",
    "access": [{ "vault": "here", "allow": [{ "path": "Areas/Garden/", "verbs": ["read"] }] }],
    "reach": ["voice"],
    "app": ["links", "save", "attach", "storage"],
    "services": [{
      "id": "rooms", "kind": "nostr-relay", "url": "<wss://relay.example>",
      "publish": [9, 7, 5, 40003, 20002], "media": true,
      "rooms": [{ "id": "<Garden's room>", "name": "Garden" }],
      "approvals": { "from": ["<Uni's key>"] },
      "notify": { "mentions": true, "from": ["<Uni's key>"] }
    }]
  }
}
```

- **One folder, to read.** The notes are `Areas/Garden/`; the area's own note, shown first, is the one in it named for
  the area (`Areas/Garden/Garden`). A rule is a folder, so a note at `Areas/Garden` beside the folder isn't in it.
- **One room.** `rooms` keeps every post, read and reaction to Garden's room: a filter without its `#h` is refused, and
  so is an event for another room. Media on the relay's server and private notes aren't limited to it, and the card
  says so.
- **Uni.** `approvals` lets Uni's cards in that room be answered here (high risk: the card says so); `notify` tells you
  of a mention, and of every message from Uni, while Parachute is closed. The room reads which key is Uni's from these.
- **What the room uses.** `links`, `save`, `attach`, `storage` (drafts) and `reach: [voice]` are what the Room
  component asks of the app. Leave one out and only that one thing stops working.

### The room is a component

```tsx
import Room from "component:room";
// …
<Room service="rooms" room={roomId} name="Garden" />
```

`Parachute/Components/Room` (a vault record typed `parachute/component`, slug `room`; legacy tag `component`) must be in the same vault; it runs inside the
applet's own frame, with its services and nothing more, so the scope above holds for it. A rooms applet and area
applets can import the same component, so a room looks and works the same in both. Reading the room and the folder from
`ready()` (`services`, `access`) keeps the page from drifting from its card.

### What the card says

The card's face says it short, by what it means to a person (one line per server, the approval key on its own line,
the small asks on one "Also" line: [design/PERMISSIONS.md](design/PERMISSIONS.md)). Under **Show details**, each line
in the app's own words, from the declaration:

> Read notes outside its own folder, in Areas/Garden/ ·
> With your everyday key: post as you only in «Garden» (3f2a1b…), named by the applet there: messages, reactions, edits
> of your messages and typing · It reads only those rooms there; files and private notes there aren't limited to them ·
> **High risk.** With your approval key: answer approval cards and secret requests there from Uni … ·
> Tell you about messages only in «Garden» (3f2a1b…), named by the applet there that name you, and every message from
> Uni, even when Parachute is closed · Includes «Room», a component from this vault: its code runs inside this applet

with the lines for links, files, drafts and the microphone. «Garden» is the applet's word for the room; the id beside
it is what is enforced.

### Another area

Each area is its own applet record, with its own card: the same code, other values. Put `Parachute/Components/Room` in first if
the vault doesn't have it, then each area's applet record with its own room id and folder. The room must exist on the
relay with the person in it; the folder may be empty, and the page says what to write first.

## What the person sees

1. The applet shows in Applets, beside its name and glyph.
2. The first time they open it, a card says what it asks for ("Read and add notes in Recipes/", "Open recipe notes in
   Recipes/ when you tap one"). Nothing runs until they tap **Allow**.
3. The app turns the TSX into JavaScript the first time that version is opened (before the card), and keeps it.
4. When you change the code or what it asks for, the card shows again before the new version runs.

If the code doesn't compile, the app says so, with the reason, and runs nothing. If it imports something the app doesn't
provide, throws while starting or drawing (even after it first drew), or is still starting after 20 seconds with nothing
drawn, the frame says **This applet stopped**, why in plain words, its error's first line, and "Tell the AI that made it
what this says, so it can fix it." When it stops as it loads or draws, the app adds a line under the bar: **Copy error** (the
applet's name, the error and its stack, to paste to that AI), **Reload** (a fresh run) and **Revoke** (not for
Parachute's own). A call the app or the hub refuses (a 400 or 403, or a missing grant) that the applet doesn't catch shows
the same at the foot of what it drew, which stays. Catch what you can say better yourself.

## Changing one of Parachute's own

Vault and Capture are Parachute's, and their code is the app's: an AI can't edit them in place. When a
person asks you to change Parachute's Vault (or Capture), ask them to tap **Make it mine** (on the applet's ⋯
menu, or its row in Applets). That writes a copy of their own, `Parachute/Applets/<Name>` in the home vault. Change that copy.
Vault and Capture are folders (a main record and their own files, `Parachute/Applets/Vault/helpers`, `…/sharing`, `…/styles` …): the copy
is too, so change the file that holds what you're changing, as for any [applet of several files](#an-applet-of-several-files).

The copy's record carries `copied_from` in its fields:

```json
"copied_from": { "publisher": "https://parachute.computer/applets/", "applet": "vault", "version": 5, "at": "2026-11-30T09:00:00Z" }
```

Leave it as it is. While the copy's code, its files and its fields (all but `copied_from`) are exactly what the app ships, it runs as
Parachute's own, with no card. Your first change makes it an ordinary applet, so its card asks once, as for any applet
you write; allowed, it runs. It stops following Parachute's updates: when Parachute's is newer, Applets says so, with
**Go back**, which puts Parachute's on the bar again and leaves the copy where it is. A record that says `copied_from` but
isn't Parachute's code gains nothing from it: it is an ordinary applet and its card asks
([design/PARACHUTE-SOURCE.md](design/PARACHUTE-SOURCE.md#make-it-mine)).

To change the screens around the notes instead (the list, a vault, a note), see
[CHANGE-YOUR-FRAME.md](CHANGE-YOUR-FRAME.md).

## After you change it: the change note and the device's report

When you change an applet the person already allowed, say what you changed in one plain line, in the record's own
fields at the top level (not inside `applet`, where contract 2 refuses a key it doesn't know):

```json
"change_note": "The Save button keeps the draft when the vault can't be reached."
```

The review card shows it as "What changed: …", marked as your words, and under **See code diff** the lines that differ
from the version this device approved. It is outside every hash, so writing it never makes the card ask for more. Write a
new one with each change: a note the approved version already carried is about that change, so the card leaves it out.
Keep it short: the card cuts it at 400 characters.

Then read whether it worked. Each time the applet runs on one of the person's devices, Parachute keeps what happened in
one note in the applet's own vault, `Parachute/Reports/<applet id>` (tagged `applet-report`), with these fields:

| Field | What it holds |
| --- | --- |
| `status` | `ok` (it drew, and 1.5 s later nothing had gone wrong) or `error` |
| `phase` | for an error: `compile` (its code or a module didn't load, or it never finished starting), `render` (a throw while it drew), `runtime` (an uncaught error), `call` (a `parachute.*` call refused that it didn't catch, such as a missing grant) |
| `message`, `stack` | the error's first line (300 characters at most) and a short stack (1 KB at most) |
| `code_hash`, `record` | the hash of the code that ran (compare it with your version's before you trust an `ok`) and the applet's record id |
| `viewport`, `device`, `reported_at` | the frame's size, the device's kind, and when |
| `layouts` | how its screen is laid out, one entry per kind of screen it ran on (`screen`: the device's kind and `narrow`, `middle` or `wide`; `code`: the code it ran; eight at most, the oldest going first), in numbers and yes/no only (level 24): `sideways` (it scrolls sideways: fix that), `height` (its content's height in px; against `viewport.h`, how many screens long), `depth` (how many surfaces deep it goes: a `Card` in a `Card` is 2; two at most), `focal` (a `Lead`, `Section`, `StatGrid` or `Figure` on its first screen). The body says each in words |

It is written only in a vault of the person's own that the device may change and no one shares, never while offline,
at most once every 30 seconds for the same code and outcome, and not again when it says the same thing (a kind of
screen not seen before, or one whose layout now scrolls sideways, goes deeper or loses its focal part, is new; its
height alone isn't). It holds nothing the applet
read, but its message is whatever the applet threw: don't put the person's notes in your errors.
