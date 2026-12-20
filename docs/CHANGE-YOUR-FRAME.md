# Change your frame

For a chat AI with the Parachute MCP, and for people. The **frame** is the screens around your notes: the home screen,
the list of applets, a vault, a note, and "Open with…". The Parachute app has a built-in frame. You can have your own
instead: **one note** in your home vault, plus, if you like, files beside it and components it imports. A frame can
also draw the navigation (its `Bar`). The app never takes sign-ins, grants or the permission card from a vault: those
stay in the app, and so do Applets, the Inbox and Settings.

## For your AI: the recipe

1. **Read what is there.** Query the home vault for the tag `parachute-frame`. If a note comes back, change that one
   (keep one frame note per vault). If none does, start from the built-in frame below.
2. **Write the module.** One TSX module whose **default export is the frame**. It may import only `react`, `react-dom`,
   `react-dom/client`, `react/jsx-runtime`, `react-router` and `@parachute/frame`, plus files of its own and components
   of the home vault (see [Files and components](#files-and-components)). Keep the routes it doesn't change: `/applets`,
   `/v/:vault`, `/v/:vault/n/:id`, and `*`. Draw `<Sheet />` once.
3. **Type it.** `src/frame/parachute-frame.d.ts` (with `applets/parachute.d.ts` beside it) types everything
   `@parachute/frame` gives. The three frames below type-check against it.
4. **Check it.** `npx vite-node scripts/check-applet.ts --frame Frame.tsx` (files of its own in `Frame/` beside it). It
   says whether it compiles, has a frame to show, imports only what a frame may, and draws the navigation.
5. **Say what changed.** Put one plain line in `metadata.change_note` ("Added a week page and a reading view"). The card
   shows it above the code's diff.
6. **Tell the person.** Their app shows a card the next time it reads the frame. Nothing runs until they tap **Use it**.
   Where frames run sealed, they can **Preview it first**.

## Start from the built-in frame

In the app, Settings → You → Frame → **Make this mine** (Settings shows Frame once you have a frame, or more than one vault of your
own; the main vault is shown, and changed, under Your setup). The app copies its built-in frame into your home vault as the note `Parachute/Frame`
and runs it. Or ask your AI to write that note from the built-in frame's code (`src/frame/default-frame.tsx` in the
app's repository). From then on it is yours. When a newer built-in frame comes with an app update,
Settings offers it; taking it keeps your old code beside it as a note of its own. It is never written over yours
without your tap.

## The note

| Part | What goes in it |
|---|---|
| `path` | `Parachute/Frame` (any path works; keep one frame note per vault). Its files sit under it: `Parachute/Frame/<name>` |
| `extension` | `tsx` or `jsx` |
| `tags` | `["parachute-frame"]` |
| `metadata.frame.based_on` | Set by "Make this mine": which built-in frame it was copied from. Leave it as it is. |
| `metadata.change_note` | One line on what this version changes. The card shows it. |
| `content` | One module. Its **default export is the frame**, a React component. An export named `Bar` draws the navigation. |

The frame runs inside the app's router, so `react-router`'s `Routes`, `Route`, `Link`, `useParams` and `useLocation`
work. It runs sealed: no network, no storage of its own, no reach into the app's page. It reads your vaults through
`@parachute/frame`, and it moves you only when you tap.

## Files and components

A frame's note may import:

- **Files of its own**, beside it: `import { Week } from "./week"` reads `Parachute/Frame/week` (TSX or JSX), and
  `import "./styles.css"` reads the CSS note `Parachute/Frame/styles`. A name is lower-case letters, digits and `-`, up
  to 40 characters. Files may import each other, and the runtime; not components. Up to 24 files.
- **Components of your home vault**: `import Clock from "component:clock"` reads the component whose id is `clock`
  from your main vault (its own, not a pointer to someone else's). A component may import only the runtime. Up to 8.

Everything a frame imports is read with its note, and is **inside what you approve**: a change to the note, a file or a
component makes the card ask again, and says what changed. A frame that imports nothing and has no `Bar` is approved
exactly as before.

## Pages of your own

A frame can have pages of its own at **`/f/<slug>`**: one lower-case word, or words joined by `-` (`/f/week`,
`/f/reading-list`). Add a `<Route path="/f/week" …/>` and link to it. `call("nav.go", { to: "/f/week" })` works on a tap.
A slug the app uses for itself (`/f/settings`, `/f/applets`, `/f/inbox` and the like) is refused, so a frame's page can
never pass for one of the app's own screens.

## The navigation: `Bar`

Export a component named **`Bar`** from the frame's note and it draws your navigation in place of the app's own
places ([NAVIGATION.md](NAVIGATION.md#a-frames-own-navigation)):

- It runs in a second sealed frame, in the box the places take: a strip at the foot on a phone, a column at the side
  from 960px. **Applets, the Inbox and Settings stay the app's own**, beside it and outside it; it can't cover, move or
  remove them.
- `useBar()` gives it what to draw: the places (`href`, `name`, `glyph`, `count`, `current`, and `home` or `fresh`),
  where you are (`here`), and `layout` (`strip` or `column`). Navigation on a tap — either `<Link to={p.href}>` or
  `call("nav.go", { to })` — is the only bridge call answered for a `Bar`: it reads no vault and writes nothing.
- If it throws, leaves its page, or goes quiet for 10 seconds (a hung loop, or drawing nothing at all: a `Bar` that
  returns `null` counts as quiet), the app's own places come back. Settings says what it
  said and offers **Try its navigation again**.
- The card says **Draws your navigation.** for a frame that has one.

(`Bar` *imported* from `@parachute/frame` is something else: the top bar of a screen, with Back and a title. When a
frame both uses that top bar and exports `export function Bar()`, alias the import:
`import { Bar as ScreenBar } from "@parachute/frame"`.)

Note also that `useTheme()` is **not** exported from `@parachute/frame`: style with CSS custom properties (`var(--ground)`,
`var(--surface)`, `var(--ink)`, `var(--accent)`, …) and check `still()` when deciding whether to animate.

## What `@parachute/frame` gives

Types for all of it, with every prop: `src/frame/parachute-frame.d.ts`.

| Export | Props or signature | What it is |
|---|---|---|
| `Launcher`, `Home` | none | Applets: every applet, one list (`/applets`). `Home` is its older name |
| `NotesHome` | none | Every vault's newest notes in one list, a search, a new note ([SIMPLE.md](SIMPLE.md)) |
| `VaultView` | none (reads `:vault`) | A vault: in Vault when it is there and allowed, else its notes and a search ([VAULT.md](VAULT.md)) |
| `NoteRoute` | none (reads `:vault`, `:id`); key it by `location.key` | A note: opens it in the applet that opens its kind, else shows it |
| `NoteView` | `{ note?, above? }` | A note, read: title, folder, tags, fields, body. `above`: drawn over it |
| `NoVault` | none | "Not here": an address in a vault this device doesn't hold |
| `Sheet` | none; draw it once | The "Open with…" sheet |
| `openSheet`, `closeSheet` | `(vault, noteId, asked?)`, `()` | Open or close it |
| `installLongPress` | `()`, returns how to stop | A long-press (or right-click) on a link to a note opens the sheet |
| `useOpenWith` | `(vault, noteId, fresh? \| "copy-first")` | What opens a note: its applet, or a choice. `"copy-first"` decides at once from this device's copy when that only shows the note |
| `Bar` | `{ title, glyph?, back?, onMenu?, children? }` | A screen's top bar: Back, the title, ⋯. Not the navigation |
| `useVaults`, `useVault` | `()`, `(key)` | The vaults this device holds (`key`, `vault`, `host`, `home`, `level`…), or one by key |
| `useVaultQuery` | `(vault, (reader) => Promise, deps)` | A read, as `{ state: "loading" \| "error" \| "ok", data }`; read again quietly when the frame shows again |
| `readerFor` | `(vault)` | `{ queryNotes(query), getNote(id) }`, read-only |
| `useApplets`, `useDefaults` | `(vault, fresh?)`, `(vault)` | A vault's applets and their status; which applet opens which kind of note |
| `useHome` | `()` | The bar's pins, the home applet, groups (`{ index, name, glyph?, places }`), your Parachutes |
| `pinApplet`, `startApplet` | `(vault, noteId, on)`, `(vault, noteId \| null)` | Pin or unpin; choose the home applet. On a tap only |
| `useShownAgain` | `()` | A number that grows each time the frame shows again after a shell screen: a dependency for a read that should be fresh on return |
| `useBar` | `()` | Inside your `Bar`: `{ here, layout, places }`, or null until the app has said |
| `call` | `(method, params)` | The app's bridge, for anything else. `call("vault.note", { vault, id, kept: true })` answers from this device's copy at once; a `changed` event follows when the hub's answer differs |
| `noteHref`, `titleOf`, `folderOf` | `(vault, id)`, `(note)`, `(note)` | A note's address in the app, its title, its folder |
| `Note`, `Markdown`, `Days`, `List`, `Card`, `Field`, `Empty`, `Page`, `Loading`, `Problem`, `Button` | as for applets | The kit's parts, in the theme's look. Their props: [WRITE-AN-APPLET.md](WRITE-AN-APPLET.md) and `applets/parachute.d.ts`. The rest of the kit is there too |
| `Section`, `Lead`, `Callout`, `Facts`, `Board`, `Timeline`, `Month`, `Bars`, `Ring`, `Spark`, `Trend`, `num` | as for applets | The kit's level-24 and 25 parts (and `when`'s newer members: `md`, `month`, `until`, `duration` at 24; `monthShort`, `weekday`, a bare `stamp()` at 25). A frame has no `needs`: an app older than level 24 doesn't have them, so a frame that draws one works only where every device has an app that new |

## Three frames

Each is a whole note's `content`. Copy one, change it, check it.

### A home dashboard

The home screen shows what changed lately and what is on the bar, with a page of its own for the week.

```tsx
import { useEffect } from "react";
import { Link, Route, Routes, useLocation } from "react-router";
import { Card, closeSheet, Empty, installLongPress, Launcher, Loading, NoteRoute, noteHref, Sheet, titleOf, useHome, useVaultQuery, useVaults, VaultView } from "@parachute/frame";

function Presses() {
  const location = useLocation();
  useEffect(() => installLongPress(), []);
  useEffect(() => { closeSheet(); }, [location.key]);
  return null;
}

function NoteRouteKeyed() {
  const location = useLocation();
  return <NoteRoute key={location.key} />;
}

/** Notes in the main vault changed since `since` (an ISO date), newest first. */
function Changed({ since, limit }: { since?: string; limit: number }) {
  const home = useVaults().find((v) => v.home) ?? null;
  const read = useVaultQuery(home, (r) => r.queryNotes({ orderBy: "updated_at", sort: "desc", limit }), [home?.key, limit]);
  if (!home || read.state === "loading") return <Loading />;
  if (read.state === "error") return <p>{read.error}</p>;
  const notes = read.data.filter((n) => !since || (n.updatedAt ?? n.createdAt) >= since);
  if (notes.length === 0) return <Empty>Nothing changed.</Empty>;
  return <ul>{notes.map((n) => <li key={n.id}><Link to={noteHref(home.key, n.id)}>{titleOf(n)}</Link></li>)}</ul>;
}

function Today() {
  const { bar } = useHome();
  return (
    <main className="screen">
      <h1>Today</h1>
      <Card title="Lately"><Changed limit={8} /></Card>
      <Card title="On your bar"><p>{bar.length} applets pinned. <Link to="/applets">All applets</Link> · <Link to="/f/week">This week</Link></p></Card>
    </main>
  );
}

function Week() {
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  return (
    <main className="screen">
      <h1>This week</h1>
      <Changed since={since} limit={50} />
      <p><Link to="/">Back to today</Link></p>
    </main>
  );
}

export default function Frame() {
  return (
    <>
      <Presses />
      <Routes>
        <Route path="/" element={<Today />} />
        <Route path="/f/week" element={<Week />} />
        <Route path="/applets" element={<Launcher />} />
        <Route path="/v/:vault" element={<VaultView />} />
        <Route path="/v/:vault/n/:id" element={<NoteRouteKeyed />} />
        <Route path="*" element={<Today />} />
      </Routes>
      <Sheet />
    </>
  );
}
```

### A grouped launcher, with its own navigation

The home screen lists your bar's groups, each with its applets, then every applet. Its `Bar` draws the places as a
plain list of names, with their counts.

```tsx
import { useEffect } from "react";
import { Link, Route, Routes, useLocation } from "react-router";
import type { FramePlace } from "@parachute/frame";
import { closeSheet, installLongPress, Launcher, NoteRoute, Sheet, useApplets, useBar, useHome, VaultView } from "@parachute/frame";

function Presses() {
  const location = useLocation();
  useEffect(() => installLongPress(), []);
  useEffect(() => { closeSheet(); }, [location.key]);
  return null;
}

function NoteRouteKeyed() {
  const location = useLocation();
  return <NoteRoute key={location.key} />;
}

function Place({ vault, noteId }: FramePlace) {
  const applets = useApplets(vault);
  const a = applets?.ok ? applets.entries.find((e) => e.noteId === noteId) : undefined;
  return <li><Link to={`/v/${vault}/a/${noteId}`}>{a ? `${a.manifest.glyph} ${a.manifest.name}` : "…"}</Link></li>;
}

function Groups() {
  const { groups = [] } = useHome();
  return (
    <main className="screen">
      {groups.map((g) => (
        <section key={g.index}>
          <h2>{g.glyph ? `${g.glyph} ` : ""}{g.name}</h2>
          <ul>{g.places.map((p) => <Place key={`${p.vault}/${p.noteId}`} {...p} />)}</ul>
        </section>
      ))}
      <section><h2>Every applet</h2><Launcher /></section>
    </main>
  );
}

/** The navigation: the bar's places, by name. Applets, the Inbox and Settings are drawn beside it by the app. */
export function Bar() {
  const bar = useBar();
  if (!bar) return null;
  const column = bar.layout === "column";
  return (
    <nav aria-label="Places" style={{ display: "flex", flexDirection: column ? "column" : "row", gap: 8, padding: 8, overflow: "auto" }}>
      {bar.places.map((p) => (
        <Link key={p.href} to={p.href} aria-current={p.current ? "page" : undefined} style={{ fontWeight: p.current ? 700 : 400, whiteSpace: "nowrap" }}>
          {p.name}{p.count > 0 ? ` (${p.count})` : ""}
        </Link>
      ))}
    </nav>
  );
}

export default function Frame() {
  return (
    <>
      <Presses />
      <Routes>
        <Route path="/" element={<Groups />} />
        <Route path="/applets" element={<Launcher />} />
        <Route path="/v/:vault" element={<VaultView />} />
        <Route path="/v/:vault/n/:id" element={<NoteRouteKeyed />} />
        <Route path="*" element={<Groups />} />
      </Routes>
      <Sheet />
    </>
  );
}
```

### A reading-first note screen

A note opens to be read, in a narrow column, with **Open with…** above it, in place of going straight to its applet.

```tsx
import { useEffect } from "react";
import { Link, Route, Routes, useLocation, useParams } from "react-router";
import { closeSheet, Empty, installLongPress, Launcher, Loading, NoteView, NoVault, openSheet, Problem, Sheet, useVault, useVaultQuery, VaultView } from "@parachute/frame";

function Presses() {
  const location = useLocation();
  useEffect(() => installLongPress(), []);
  useEffect(() => { closeSheet(); }, [location.key]);
  return null;
}

function Reading() {
  const { vault, id } = useParams();
  const v = useVault(vault);
  const read = useVaultQuery(v, (r) => r.getNote(id ?? ""), [id]);
  if (!v) return <NoVault />;
  if (read.state === "loading") return <Loading />;
  if (read.state === "error") return <Problem error={read.error} />;
  const note = read.data;
  if (!note) return <Empty>This note isn't here any more.</Empty>;
  return (
    <main className="screen" style={{ maxWidth: "38em", marginInline: "auto" }}>
      <NoteView note={note} above={
        <p><Link to={`/v/${v.key}`}>{v.vault}</Link> · <button type="button" onClick={() => openSheet(v.key, note.id, true)}>Open with…</button></p>
      } />
    </main>
  );
}

export default function Frame() {
  return (
    <>
      <Presses />
      <Routes>
        <Route path="/" element={<Launcher />} />
        <Route path="/applets" element={<Launcher />} />
        <Route path="/v/:vault" element={<VaultView />} />
        <Route path="/v/:vault/n/:id" element={<Reading />} />
        <Route path="*" element={<Launcher />} />
      </Routes>
      <Sheet />
    </>
  );
}
```

## What the person sees

1. A frame in the home vault runs only once the app's self-test has passed on the device.
2. The first time, whenever its code (or anything it imports) changes, and when the device starts running approved
   code only, a card asks: **Use it**, or **Use the built-in frame**. It says first, in bold, **Can read all your
   vaults.** Then:
   - the change note, and **See code diff** against the version allowed on this device;
   - "Changed in what it imports:", when a file or component changed;
   - **Draws your navigation.** Applets, the Inbox and Settings stay the app's own, beside it (for a frame with a `Bar`);
   - what any frame can do, its files and each component it includes, by name.

   On a device that holds the person's key, Use it is a signed approval of that exact code, as an applet's Allow is
   (after the device unlock, and the Parachute PIN when one is set; kept in `Parachute/Approvals/`), and nothing runs
   when it can't be signed. "Make this mine" and a newer built-in frame run without a card: that code is the app's own.
3. Where frames run sealed, **Preview it first** runs the card's code under the app's own line **Preview · not
   approved**. It can read, to draw itself; everything that moves or writes is refused, and nothing it does is kept. **Back to
   its card** ends it. If the app stops while a preview shows, its card says so at the next start. A device that
   runs approved code only has no preview: the diff is there instead.
4. A frame can't open anything outside the app by itself: when it asks to, the app shows the whole address and asks,
   one question at a time. Settings is always on the bar, under a frame of yours too, and its `Bar` can't hide it.
5. The last version allowed is kept on the device, so it also runs when the vault can't be reached. It is dropped when
   the vault itself answers that the frame note is gone, or that there are two, and on signing out of that vault.
6. If the frame stops with an error, the built-in one takes its place (also at the next start) until its code changes,
   and Settings says what it said. If the app stopped while it showed, its card asks again at the next start. If its
   `Bar` stops, only the navigation goes back to the app's own.

## How to go back

- **Settings → You → Frame → Use the built-in frame.** Yours stays in the vault; **Look at my frame again** brings its
  card back.
- **Try its navigation again**, when its `Bar` stopped.
- On the card itself: **Use the built-in frame**.
- Or delete the note `Parachute/Frame` (or take its `parachute-frame` tag off): the app goes back to the built-in frame.

## Set up someone's bar

A person's bar, first screen and groups are their setup: one note in their main vault. An AI can write it. Nothing in it runs code or grants access: each applet still asks the first time. The app writes a starting note by itself, so look for `Parachute/Setups/<id>` (or `Parachute/Bundles/<id>`, `Parachute/Apps/<id>`, the older names) before you make one. Change the record that is there, under the names it has.

```json
{
  "path": "Parachute/Setups/start",
  "types": ["parachute/setup"],
  "fields": {
    "slug": "start",
    "name": "Parachute's own",
    "bar": [
      { "screen": "home" },
      { "vault": "kitchen", "applet": "Applets/Recipes" },
      { "vault": "kitchen", "applet": "Applets/Cook mode" },
      { "vault": "letters", "applet": "Applets/Post" }
    ],
    "groups": [
      { "name": "Kitchen", "places": [
        { "vault": "kitchen", "applet": "Applets/Recipes" },
        { "vault": "kitchen", "applet": "Applets/Cook mode" }
      ] }
    ]
  }
}
```

On a Parachute that doesn't declare `parachute/setup` yet (every released core today), write the same fields as `"types": ["parachute/bundle"]` at `Parachute/Bundles/start`. The bar stays a flat list; a group draws where its first member on the bar is, and a place in no group is drawn as it is. At most 16 groups of 50 applets, a name up to 24 characters; groups past 8, past 12 in one, or with members not on the bar need `"needs": 22`. The rest is in [NAVIGATION.md](NAVIGATION.md#groups).
