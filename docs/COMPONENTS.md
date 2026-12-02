# The parts

<!-- MADE FROM src/kit/catalogue.ts by `npm run catalogue`. Don't edit this page: change the catalogue (the words and examples) or applets/parachute.d.ts (the props) and run it again. src/kit/catalogue.test.tsx fails when it is stale. -->

Every part an applet draws with, from `"parachute"`: what it is, when to use it, what to use instead, its props and
an example. Build from these and an applet looks like the rest of Parachute, in the person's look, light and dark, on
a phone and a computer, with no CSS of its own. (The calls that read and write, `vault`, `app`, `ready` and the rest,
are in the applet guide, linked below.)

- **Live:** the app draws most of these examples in your own look: Settings › Your AI › Parts for building applets.
- **How an applet is made** (the record, the manifest, the calls): [WRITE-AN-APPLET.md](WRITE-AN-APPLET.md).
- **The look and its tokens**, for what no part draws: [THEME.md](THEME.md). **The rules:** [DESIGN-RULES.md](DESIGN-RULES.md).

## Find a part

| To | Use |
|---|---|
| The applet's screen: its title, one width and margin, a way back, pull to read again | [`Page`](#page) |
| Places to switch between in one screen. The one shown is marked | [`Tabs`](#tabs) |
| A panel that rises from the foot of the screen over the page | [`Drawer`](#drawer) |
| A part of a screen that scrolls on its own: a talk between a head and the line you write in | [`Pages`](#pages) |
| Things of a kind, as rows under a label | [`List`](#list) |
| A block that stands apart from the rows around it, with a title | [`Card`](#card) |
| Records as rows and columns. The first column stays in view; a header can sort | [`Table`](#table) |
| A record's fields, name and value, each changed where it stands | [`Fields`](#fields) |
| What happened, a day at a time: a strip of marks, weeks set apart, today marked | [`Days`](#days) |
| A figure that matters, with its name: a count, a total | [`Figure`](#figure) |
| A status as a word in a quiet box | [`Tag`](#tag) |
| How far along, as a bar | [`Meter`](#meter) |
| Things on one line, apart, wrapping when there is no room | [`Row`](#row) |
| One line to write on, with its one action | [`Field`](#field) |
| A box to write in, and its action | [`Write`](#write) |
| A search box. Enter searches; emptying it searches for nothing | [`Search`](#search) |
| The microphone button: the app's own recorder | [`Record`](#record) |
| A button in the app's look | [`Button`](#button) |
| A short word after an action, rising at the foot of the screen and gone by itself | [`toast`](#toast) |
| One of two to four, side by side, with a line under it saying what the chosen one does | [`Choice`](#choice) |
| The one line that says what a tap just did, under the thing tapped | [`Said`](#said) |
| What shows when there is nothing yet: a sprig and a line | [`Empty`](#empty) |
| The quiet line while something is read | [`Loading`](#loading) |
| What went wrong, said once, with Try again | [`Problem`](#problem) |
| A note's text as the app's note view draws it: markdown, and typed notes as their type | [`Note`](#note) |
| A message's body as a good mail app draws it, its HTML made safe | [`MailBody`](#mailbody) |
| One link to a note or a web address | [`Link`](#link) |
| Plain text with the links in it drawn as `Link`s | [`Linked`](#linked) |
| The links as calls: open a note, follow a link, find the links in text | [`link`](#link-1) |
| Dates and times, said one way in every applet, in the person's language | [`when`](#when) |
| `useState` that the app keeps on this device | [`useSaved`](#usesaved) |
| The person's look as values: its colours, `scheme`, `density`, `motion` | [`useTheme`](#usetheme) |
| Whether nothing should move now: reduced motion, an e-paper screen, a still theme | [`still`](#still) |
| A recording made a note: the record is created, the sound attached, the hub asked for its words | [`voiceNote`](#voicenote) |
| While a voice note waits for its words: reads again a few times, and says the line to show meanwhile | [`useTranscripts`](#usetranscripts) |
| Buttons side by side, wrapping when there is no room: a card's, a drawer's, a form's | [`pa-actions`](#pa-actions) |
| Lists or cards side by side when there is room (about 280 px each), one under another on a phone. With `Page wide` for a board | [`pa-grid`](#pa-grid) |
| For a box where your own CSS stacks buttons with no gap between them (a picker's choices): on a phone each button's tap stays inside its own box, so none takes its neighbour's. It lays nothing out itself | [`pa-tight`](#pa-tight) |

## The screen

### Page

The applet's screen: its title, one width and margin, a way back, pull to read again.

**When.** Start every applet with it. Give `onRefresh` your load function; `wide` for a board or a table on a computer.

**Instead.** Never a main element or a page title of your own.

**In full.** The applet's screen: a column that scrolls, as any phone app's ([LOOK.md](LOOK.md)), with the hour's sky behind the title at its head; one width and margin for every applet (`--measure`: 760 px, 700 in Book), its title in the display serif on the type scale (a small `kicker` above, `aside` at its right, `back: { label, onPress }` a way back above it), with `onRefresh` pull down at the top to read again (and the page is drawn at once from what it read before, then `onRefresh` runs again by itself when the vault's answer differs: `onFresh`). `wide` lets it grow to 1240 px on a computer, for a board or a table; put what sits side by side in a `<div className="pa-grid">`. `start="first"` opens it at its top each time it is shown (a home), `start="last"` at its foot (the newest). `scroll` is kept for applets written when places turned like pages (level 7, 11-22 to 11-23); every page scrolls now.

```tsx
<Page title="Reading" kicker="Shelf" aside={<Button small>Sort</Button>} onRefresh={load}>
  <List label="Reading" rows={rows} />
</Page>
```

Not drawn in the app's Parts page, because the Parts page is itself a Page (its title, its width and its margins).

| Prop | Type |
|---|---|
| `title?` | `ReactNode` |
| `kicker?` | `ReactNode` |
| `aside?` | `ReactNode` |
| `back?` | `{ label: string; onPress: () => void }` |
| `onRefresh?` | `() => unknown` |
| `wide?` | `boolean` |
| `scroll?` | `boolean` |
| `start?` | `"first" \| "last"` |
| `className?` | `string` |
| `children?` | `ReactNode` |

### Tabs

Places to switch between in one screen. The one shown is marked.

**When.** A few views of the same things (Open, Done; Want, Reading, Finished). More than fit scroll sideways.

**Instead.** Not for filters that combine, and not for navigation between applets.

**In full.** Places to switch between in one screen (Inbox, Later, Sent): `tabs` is `[{ key, label, count? }]`, the one shown is marked.

```tsx
const [tab, setTab] = useState("reading");

<Tabs label="Shelves" current={tab} onChange={setTab}
  tabs={[{ key: "reading", label: "Reading", count: 2 }, { key: "want", label: "Want to read" }, { key: "read", label: "Read" }]} />
```

| Prop | Type |
|---|---|
| `label` | `string` |
| `tabs` | `readonly { key: string; label: ReactNode; count?: number }[]` |
| `current` | `string` |
| `onChange` | `(key: string) => void` |

### Drawer

A panel that rises from the foot of the screen over the page.

**When.** A record's detail, a short form or a choice, opened from a row. It follows the finger and gives focus back.

**Instead.** Not a second screen: a long form or a reading view is a screen of its own (hold `onBack`).

**In full.** A panel that rises from the foot of the screen over the page (level 4): a choice, a short form, a record's detail. Show it with `open`; `onClose` is asked to put it away (dragged down by its grip, or anywhere while its content fits; a tap outside; Escape; or your own button). It follows the finger; focus goes into it and back. In a page drawn at its content's height (one with embeds) it opens in place instead.

```tsx
const [open, setOpen] = useState(false);

<Button onClick={() => setOpen(true)}>Open the drawer</Button>
<Drawer open={open} onClose={() => setOpen(false)} title="The Overstory">
  <p>Richard Powers. Page 212 of 502.</p>
  <div className="pa-actions">
    <Button kind="primary" onClick={() => setOpen(false)}>Finished</Button>
    <Button kind="quiet" onClick={() => setOpen(false)}>Close</Button>
  </div>
</Drawer>
```

| Prop | Type |
|---|---|
| `open` | `boolean` |
| `onClose` | `() => void` |
| `title?` | `ReactNode` |
| `label?` | `string` |
| `children?` | `ReactNode` |

Level 4: an older app doesn't have it. Fall back for it, or give the record `"needs": 4` ([WRITE-AN-APPLET.md](WRITE-AN-APPLET.md), "Older apps").

### Pages

A part of a screen that scrolls on its own: a talk between a head and the line you write in.

**When.** Only for a part of a screen that scrolls on its own, under a head that stays: a conversation. A whole screen that opens at its newest is `<Page start="last">`; every other screen scrolls as a `Page`.

**In full.** A part of a screen that scrolls on its own, filling the room its box gives it (a talk between a head and the line you write in). `start="last"` opens at its foot (the newest) and stays there as more comes in while you are at the foot; scrolled up, a new line doesn't move you. `handle` (a ref) gives `toElement(el)`, `toEnd()` and `toStart()`. `name` is no longer drawn. Level 7: on an older app fall back to a box that scrolls (`const Talk = Pages ?? Scroller`).

```tsx
<Pages start="last">
  {messages.map((m) => <p key={m.id}>{m.text}</p>)}
</Pages>
```

Not drawn in the app's Parts page, because it fills the room its box gives it, so it needs a screen of its own.

| Prop | Type |
|---|---|
| `start?` | `"first" \| "last"` |
| `name?` | `string` |
| `handle?` | `Ref<{ toElement(el: Element): void; toEnd(): void; toStart(): void } \| null>` |
| `className?` | `string` |
| `children?` | `ReactNode` |

Level 7: an older app doesn't have it. Fall back for it, or give the record `"needs": 7` ([WRITE-AN-APPLET.md](WRITE-AN-APPLET.md), "Older apps").

## Showing things

### List

Things of a kind, as rows under a label.

**When.** Any list: tasks, clients, books, orders. A row has a title, a line under it (`meta`), a word at the right (`aside`), a mark (`glyph`), a box to tick (`check`), a count (`badge`), and words across its foot for what wants the person (`under`). A row with `onPress` is a button; one that opens a page of its own says so with `go` (a ›), and its `aside` says what is set there now.

**Instead.** Never a list element of your own, and never one `Card` per row. A status is a word: in `aside`, or a `Tag` in `meta` or `aside`, never a colour of your own.

**In full.** Rows under a label. A row is `{ key?, title, meta?, aside?, glyph?, check?, go?, onPress?, badge?, strong?, current?, under?, label?, data? }`: `meta` a line under the title, `aside` a word at the right (a date, a count), `glyph` one character in a mark at the left, `check` a box to tick in that mark (`true` the tick, `false` the same circle empty; a button row says pressed or not), `badge` a small count after the title, `strong` bold (what is new), `current` the row open now, `under` words across the row's foot in the colour of what to do next (`--primary`: coral in Paper, the text's own colour in the other looks) (what wants the person: `under: "Late"`, not `true`), `go` a › at its end, for a row that opens a page of its own, `label` what a screen reader says for it; one with `onPress` is a button. A long list costs little (a row off screen isn't drawn); `more: { label, onPress }` asks for the next page; `hideLabel` says the label to a screen reader only.

```tsx
<List label="Reading · 2" rows={[
  { key: "1", title: "The Overstory", meta: "Richard Powers", aside: "p. 212", glyph: "❧", onPress: () => {} },
  { key: "2", title: "Braiding Sweetgrass", meta: "Robin Wall Kimmerer", badge: 3, strong: true, onPress: () => {} },
  { key: "3", title: "Return the library copy", check: false, under: "Late", onPress: () => {} },
]} />
```

| Prop | Type |
|---|---|
| `label?` | `ReactNode` |
| `hideLabel?` | `boolean` |
| `rows` | `readonly Row[]` |
| `more?` | `{ label: string; onPress: () => void; busy?: boolean }` |
| `rows[].key?` | `string` |
| `rows[].title` | `ReactNode` |
| `rows[].meta?` | `ReactNode` |
| `rows[].aside?` | `ReactNode` |
| `rows[].glyph?` | `string` |
| `rows[].check?` | `boolean` |
| `rows[].onPress?` | `() => void` |
| `rows[].badge?` | `ReactNode` |
| `rows[].strong?` | `boolean` |
| `rows[].current?` | `boolean` |
| `rows[].under?` | `ReactNode` |
| `rows[].label?` | `string` |
| `rows[].data?` | `Record<string, string>` |
| `rows[].go?` | `boolean` |

### Card

A block that stands apart from the rows around it, with a title.

**When.** A summary, the one thing to decide, a figure that matters. Buttons in it go in a `pa-actions` row.

**Instead.** Use few: rows are a `List`, not cards. A figure that matters is a `Figure`. For cards side by side, put them in a `pa-grid`.

**In full.** A block that stands apart, with a title: a summary, one thing's detail, a choice to make. Buttons in it go in a `<div className="pa-actions">`. Rows of things are a `List`, not cards.

```tsx
<Card title="Seed order">
  <p>Rye, late kale, the striped beans from last year.</p>
  <div className="pa-actions"><Button small kind="primary">Send it</Button><Button small>Later</Button></div>
</Card>
```

| Prop | Type |
|---|---|
| `title?` | `ReactNode` |
| `children?` | `ReactNode` |

### Table

Records as rows and columns. The first column stays in view; a header can sort.

**When.** When the columns are the point: orders with a total and a date, figures to compare.

**Instead.** On a phone a `List` reads better for anything with fewer than three columns.

**In full.** Records as rows and columns (level 3). `columns` is `[{ key, label, align?, width?, sortable? }]`, a row `{ key, cells: { [column key]: text }, onPress?, current?, label? }`; the first column stays in view as the rest scroll across, a header's tap calls `onSort(key)` (show it with `sort: { by, dir }`), `groups: [{ key, label, count?, rows }]` draws headings, and `more` reads the next page by itself as the foot comes near. A row off screen isn't drawn.

```tsx
<Table label="Orders" columns={[{ key: "customer", label: "Customer" }, { key: "placed", label: "Placed" }, { key: "total", label: "Total", align: "end" }]}
  rows={[
    { key: "1041", cells: { customer: "June Halloran", placed: "Nov 29", total: "64.50" }, onPress: () => {} },
    { key: "1040", cells: { customer: "Chidi Abara", placed: "Nov 28", total: "18.00" }, onPress: () => {} },
  ]} />
```

| Prop | Type |
|---|---|
| `label` | `string` |
| `columns` | `readonly { key: string; label: ReactNode; align?: "start" \| "end"; width?: number; sortable?: boolean }[]` |
| `rows?` | `readonly { key: string; cells: Record<string, ReactNode>; onPress?: () => void; current?: boolean; label?: string }[]` |
| `groups?` | `readonly { key: string; label: ReactNode; count?: number; rows: readonly { key: string; cells: Record<string, ReactNode>; onPress?: () => void; current?: boolean; label?: string }[] }[]` |
| `sort?` | `{ by: string; dir: "asc" \| "desc" }` |
| `onSort?` | `(key: string) => void` |
| `more?` | `{ label: string; onPress: () => void; busy?: boolean }` |

Level 3: an older app doesn't have it. Fall back for it, or give the record `"needs": 3` ([WRITE-AN-APPLET.md](WRITE-AN-APPLET.md), "Older apps").

### Fields

A record's fields, name and value, each changed where it stands.

**When.** A record's detail or a short form over its fields: a choice, a number, a date, yes or no, a line of text. `onSave(name, value)` runs on Enter or on leaving a field, and on the pick for a choice. Say what went wrong in it (a `toast`) and throw: a rejection puts the old value back.

**Instead.** Not for a note's body or a long answer: that is `Write`.

**In full.** A record's fields, name and value (level 3). A field is `{ name, label?, kind?, choices?, value, readOnly? }`, `kind` one of `text`, `number`, `yesno`, `choice`, `date`, `list`, `long`; with `onSave(name, value)` each is changed where it stands (a choice, a box for yes or no, a number, a date) and saved on Enter, on leaving it or on the pick, the value typed back by its kind (`""` is `null`).

```tsx
<Fields label="This book" onSave={() => {}} fields={[
  { name: "status", kind: "choice", choices: ["want", "reading", "finished"], value: "reading" },
  { name: "pages", kind: "number", value: 502 },
  { name: "lent", label: "Lent out", kind: "yesno", value: false },
]} />
```

| Prop | Type |
|---|---|
| `label?` | `string` |
| `fields` | `readonly { name: string; label?: ReactNode; kind?: "text" \| "number" \| "yesno" \| "choice" \| "date" \| "list" \| "long"; choices?: readonly string[]; value: unknown; readOnly?: boolean }[]` |
| `onSave?` | `(name: string, value: unknown) => Promise<unknown> \| void` |

Level 3: an older app doesn't have it. Fall back for it, or give the record `"needs": 3` ([WRITE-AN-APPLET.md](WRITE-AN-APPLET.md), "Older apps").

### Days

What happened, a day at a time: a strip of marks, weeks set apart, today marked.

**When.** A habit's last four weeks, a streak, how often something was written. Give `counts` (one number a day, today last) or `times`. With `inline` it sits in a row's `meta`.

**Instead.** It shows; it is not a control. How far along toward one goal (3 of 5 this week) is a `Meter`.

**In full.** What changed, a day at a time: a column of ink marks per day, weeks set apart, today marked. Give `times` (ISO times, counted by day) or `counts` (one number a day, oldest first, today last: `1` and `0` for done or not). It shows; it is not a control. `days` defaults to 28; `inline` draws it inside a line (a row, a link).

```tsx
<Days counts={[1, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1, 0, 1, 1, 1, 0, 1, 1, 1, 1, 1, 0, 1, 1, 1, 1, 1]} label="Stretching, the last four weeks" />
```

| Prop | Type |
|---|---|
| `counts?` | `readonly number[]` |
| `times?` | `readonly (string \| number \| null \| undefined)[]` |
| `days?` | `number` |
| `label?` | `string` |
| `inline?` | `boolean` |

### Figure

A figure that matters, with its name: a count, a total.

**When.** The few numbers at the head of a dashboard (in progress, overdue, budget). Several side by side go in a `pa-grid`; `note` is a quiet line under the figure.

**Instead.** Never a font size of your own for a big number. Rows of things are a `List`.

**In full.** A figure that matters, with its name (level 12): `label` its name, `value` the figure (a number or words, drawn large in the display face with figures that line up), `note` a quiet line under it. It stands apart as a card does; several go side by side in a `pa-grid`.

```tsx
<div className="pa-grid">
  <Figure label="In progress" value={2} />
  <Figure label="Overdue" value={1} note="Seed swap poster" />
  <Figure label="Budget" value="4,500" />
</div>
```

| Prop | Type |
|---|---|
| `label` | `ReactNode` |
| `value` | `ReactNode` |
| `note?` | `ReactNode` |

Level 12: an older app doesn't have it. Fall back for it, or give the record `"needs": 12` ([WRITE-AN-APPLET.md](WRITE-AN-APPLET.md), "Older apps").

### Tag

A status as a word in a quiet box.

**When.** A record's state beside its name (Active, Paused, Done): in a row's `meta` or `aside`, or in a `Row`. `wants` marks the one that wants the person (Overdue).

**Instead.** Never a coloured pill, and never colour alone: the word says it. Something new is a row's `badge`.

**In full.** A status as a word in a quiet box (level 12): the word is its children. `wants` draws it in the colour of what to do next (`--primary`: coral in Paper, the text's own colour in the other looks), for the one that wants the person. It is never colour alone.

```tsx
<List label="Clients" rows={[
  { key: "1", title: "Dana Whitlow", meta: <Tag>Active</Tag>, aside: "Fri" },
  { key: "2", title: "Priya Raman", meta: <Tag>Paused</Tag>, aside: "Oct 30" },
  { key: "3", title: "Seed swap poster", meta: <Tag wants>Overdue</Tag>, aside: "Sat" },
]} />
```

| Prop | Type |
|---|---|
| `wants?` | `boolean` |
| `children?` | `ReactNode` |

Level 12: an older app doesn't have it. Fall back for it, or give the record `"needs": 12` ([WRITE-AN-APPLET.md](WRITE-AN-APPLET.md), "Older apps").

### Meter

How far along, as a bar.

**When.** Progress toward one number: 3 of 5 this week, 212 of 502 pages. `label` is what a screen reader says; say the numbers in words beside it too.

**Instead.** It shows; it is not a control. A run of days is `Days`; a choice of how much is `Fields` with a number.

**In full.** How far along, as a bar (level 12): `value` of `of`, drawn full past it and empty for `of` 0. `label` is what a screen reader says (it is a `progressbar` with its values). It moves only by `transform`, on the theme's times, so under still it changes at once.

```tsx
<Card title="Stretch">
  <Row quiet><span>3 of 5 this week</span><Tag>12-day streak</Tag></Row>
  <Meter value={3} of={5} label="Stretch: 3 of 5 this week" />
</Card>
```

| Prop | Type |
|---|---|
| `value` | `number` |
| `of` | `number` |
| `label` | `string` |

Level 12: an older app doesn't have it. Fall back for it, or give the record `"needs": 12` ([WRITE-AN-APPLET.md](WRITE-AN-APPLET.md), "Older apps").

### Row

Things on one line, apart, wrapping when there is no room.

**When.** A line inside a `Card` or a `Drawer`: a word at each end (3 of 5 this week · a streak). `quiet` draws it in the small quiet text, as a line under a title.

**Instead.** Never a flex box of your own. Buttons side by side are `pa-actions`; rows of things are a `List`.

**In full.** Things on one line, apart (level 12): its children at each end, wrapping under one another when there is no room. `quiet` draws them in the small quiet text, as the line under a card's title.

```tsx
<Row><strong>The Overstory</strong><Tag>Reading</Tag></Row>
<Row quiet><span>Richard Powers</span><span>p. 212 of 502</span></Row>
```

| Prop | Type |
|---|---|
| `quiet?` | `boolean` |
| `children?` | `ReactNode` |

Level 12: an older app doesn't have it. Fall back for it, or give the record `"needs": 12` ([WRITE-AN-APPLET.md](WRITE-AN-APPLET.md), "Older apps").

## Taking words

### Field

One line to write on, with its one action.

**When.** Adding a thing by name: a task, a book, a client. `onAction(text)` runs on the button or Enter, and the line clears itself.

**Instead.** Never a raw input. Several values at once are `Fields`; more than a line is `Write`.

**In full.** A line to write on, and one action (its button, or Enter): `onAction(text)` gets what was written. It keeps its own text unless `value` is given, and clears after the action unless `clearOnAction` is false. `onAction` should catch its own errors and show them: a failed action leaves the text as it was.

```tsx
<Field label="Add a book" placeholder="A title" action="Add" onAction={(title) => toast(`Added ${title}`)} />
```

| Prop | Type |
|---|---|
| `label` | `ReactNode` |
| `placeholder?` | `string` |
| `action?` | `string` |
| `onAction?` | `(text: string) => unknown` |
| `value?` | `string` |
| `onChange?` | `(text: string) => void` |
| `clearOnAction?` | `boolean` |

### Write

A box to write in, and its action.

**When.** A note, a message, a longer answer. `line` makes it one line that grows; `dock` pins it at the foot of the screen, as a chat's box.

**Instead.** Never a raw textarea.

**In full.** A box to write in and its action (Ctrl or ⌘ Enter; with `enter="send"`, Enter alone on a computer, as in a chat). `labelled` shows the label above it, as a Field's. Your own buttons (`Record`) sit beside the action; `line` makes it one line that grows; `dock` pins it at the foot of the screen, as a chat's box, always in reach as the page scrolls under it; `sendLabel` names the action for a screen reader, `canSend` says there is something to send without words (a file).

```tsx
const [draft, setDraft] = useState("");

<Write label="A note about it" labelled value={draft} onChange={setDraft} onSend={() => { toast("Kept"); setDraft(""); }} send="Keep" />
```

| Prop | Type |
|---|---|
| `label` | `string` |
| `labelled?` | `boolean` |
| `value` | `string` |
| `onChange` | `(text: string) => void` |
| `onSend?` | `() => unknown` |
| `send?` | `ReactNode` |
| `sendLabel?` | `string` |
| `canSend?` | `boolean` |
| `busy?` | `boolean` |
| `enter?` | `"send" \| "newline"` |
| `line?` | `boolean` |
| `dock?` | `boolean` |
| `maxLength?` | `number` |
| `placeholder?` | `string` |
| `inputRef?` | `Ref<HTMLTextAreaElement \| null>` |
| `onKeyDown?` | `(e: KeyboardEvent<HTMLTextAreaElement>) => void` |
| `children?` | `ReactNode` |

### Search

A search box. Enter searches; emptying it searches for nothing.

**When.** Finding among more rows than fit a screen. With `live`, it searches at each pause in typing.

**In full.** A search box: Enter searches (each pause in typing, with `live` ms); emptying it searches for "".

```tsx
const [found, setFound] = useState("");

<Search label="Search the shelf" placeholder="Search" live={300} onSearch={setFound} />
<p>{found ? `Looking for “${found}”` : "Nothing typed yet."}</p>
```

| Prop | Type |
|---|---|
| `label` | `string` |
| `placeholder?` | `string` |
| `value?` | `string` |
| `onChange?` | `(text: string) => void` |
| `onSearch` | `(text: string) => void` |
| `live?` | `number` |

### Record

The microphone button: the app's own recorder.

**When.** A voice note: `note(body, at)` makes the record at a path of yours (`at`: when it began) and the hub writes the words in, a long one while it records. Without `note`, `onRecorded({ bytes, type, duration })` gets the sound on Send.

**Instead.** Never the browser's microphone: the frame has none.

**In full.** The microphone button: the app's own recorder (needs `reach: [voice]`), for as long as the person records. With `note(body, at)`, a voice note (`at`: when the recording began): the record is made your way when there is something to put in it, a long one is sent while it records so its words are mostly there by Send, and `onRecorded({ note, type, duration })` follows. Without, `onRecorded({ bytes, type, duration })` on Send (the whole of it; a long one also `parts`, its pieces). Held pressed while it records; another tap on it changes nothing.

```tsx
<Write label="Say something" value={text} onChange={setText} onSend={send} send="Send">
  <Record note={(body, at) => vault.createRecord({ path: `Journal/${when.path(at)}`, body })} />
</Write>
```

Not drawn in the app's Parts page, because it opens the app's recorder, which an applet reaches only with `reach: [voice]` on its card.

| Prop | Type |
|---|---|
| `note` | `(body: string, at: Date) => Promise<R>` |
| `onRecorded?` | `(r: { note: R; type: string; duration: number }) => unknown` |
| `label?` | `string` |
| `max_s?` | `number` |
| `disabled?` | `boolean` |
| `kind?` | `"primary" \| "plain" \| "quiet"` |
| `small?` | `boolean` |
| `children?` | `ReactNode` |

## Actions

### Button

A button in the app's look.

**When.** `primary` for the one main action of a screen; plain (the default) for the rest; `quiet` for a way out. `small` inside a row or a card. It takes `onClick`.

**Instead.** Never a raw button element, and never a colour of your own on one. Side by side, they go in a `pa-actions` row.

**In full.** A button in the app's look: `primary` (the one main action), `plain` (the default) or `quiet`.

```tsx
<div className="pa-actions">
  <Button kind="primary" onClick={() => toast("Saved")}>Save</Button>
  <Button>Later</Button>
  <Button kind="quiet">Cancel</Button>
  <Button small>Small</Button>
</div>
```

| Prop | Type |
|---|---|
| `kind?` | `"primary" \| "plain" \| "quiet"` |
| `small?` | `boolean` |
| `busy?` | `boolean` |

It also takes a button's own attributes (`onClick`, `disabled`, `aria-label`…).

### toast

A short word after an action, rising at the foot of the screen and gone by itself.

**When.** Saying what a tap did: "Saved", "Not sent: offline". With `{ error: true }` for what failed after an action.

**Instead.** Not for what failed while reading: that is `Problem`, which stays and offers Try again.

**In full.** A short word after an action ("Saved"), rising at the foot of the screen, gone by itself (held while pointed at or while the app is away; a tap or a swipe down puts it away). With `{ error: true }` it says what failed after an action.

```tsx
<div className="pa-actions">
  <Button onClick={() => toast("Saved")}>Say it worked</Button>
  <Button onClick={() => toast("Not saved: it changed somewhere else", { error: true })}>Say it failed</Button>
</div>
```

```ts
toast(text: string, opts?: { error?: boolean }): void
```

### Choice

One of two to four, side by side, with a line under it saying what the chosen one does.

**When.** A setting: light or dark, how often, which view. Each option may say what it does (`says`), so the choice explains itself before and after the tap.

**Instead.** More than four, or options with long words: a `List` of rows with `check`. Never radios of your own.

**In full.** One of two to four, side by side, and under it one line saying what the chosen one does (level 10): `options` is `[{ value, label, says? }]`. More than four, or long words: a `List` of rows with `check`.

```tsx
const [motion, setMotion] = useState<"flowing" | "still">("flowing");

<Choice label="Motion" value={motion} onChange={setMotion} options={[
  { value: "flowing", label: "Flowing", says: "Sheets rise and pages ease in, briefly." },
  { value: "still", label: "Still", says: "Nothing moves." },
]} />
```

| Prop | Type |
|---|---|
| `label` | `string` |
| `options` | `readonly { value: T; label: string; says?: ReactNode }[]` |
| `value` | `T` |
| `onChange` | `(value: T) => void` |
| `disabled?` | `boolean` |

Level 10: an older app doesn't have it. Fall back for it, or give the record `"needs": 10` ([WRITE-AN-APPLET.md](WRITE-AN-APPLET.md), "Older apps").

### Said

The one line that says what a tap just did, under the thing tapped.

**When.** After a change that stays on the screen: a setting, a form you keep using. In ink with a tick; `then` says what follows, quieter.

**Instead.** After an action that leaves the screen or finishes a task, `toast`. While reading, `Loading`. Never a status line of your own.

**In full.** The one line that says what a tap just did, under the thing tapped, in ink with a tick (level 10): "Motion is Still now." `then` adds what follows, quieter. Empty, it says nothing. After an action that leaves the screen, `toast`.

```tsx
const [said, setSaid] = useState("");

<div>
  <Button onClick={() => setSaid("Saved to Inbox.")}>Keep it</Button>
  <Said then="It shows in Vault.">{said}</Said>
</div>
```

| Prop | Type |
|---|---|
| `children?` | `ReactNode` |
| `then?` | `ReactNode` |

Level 10: an older app doesn't have it. Fall back for it, or give the record `"needs": 10` ([WRITE-AN-APPLET.md](WRITE-AN-APPLET.md), "Older apps").

## States

### Empty

What shows when there is nothing yet: a sprig and a line.

**When.** An empty list. Say what to do next, in the person's words.

**In full.** What shows when there is nothing yet: a sprig and a line.

```tsx
<Empty>No books yet. Add one above, or ask your AI.</Empty>
```

| Prop | Type |
|---|---|
| `children?` | `ReactNode` |

### Loading

The quiet line while something is read.

**When.** While the first read is on its way. It shows only after 300 ms, so a quick read never flashes it.

**Instead.** Never a line or a spinner of your own.

**In full.** The quiet line while something is read: by itself it says Reading, unless you give it words.

```tsx
<Loading>Reading the shelf…</Loading>
```

| Prop | Type |
|---|---|
| `children?` | `ReactNode` |

### Problem

What went wrong, said once, with Try again.

**When.** A read that failed. Your words first; the error's own words sit under Details.

**Instead.** After an action that failed, a `toast` with `{ error: true }`.

**In full.** What went wrong, said once: your words, Try again with `onRetry`, and the error's own words (an address, a code, the hub's answer) under Details. With no words of yours, the error's are said.

```tsx
<Problem error={new Error("The vault didn't answer (timeout)")} onRetry={() => toast("Trying again")}>Couldn't read the shelf.</Problem>
```

| Prop | Type |
|---|---|
| `error?` | `unknown` |
| `onRetry?` | `() => unknown` |
| `children?` | `ReactNode` |

## Notes and links

### Note

A note's text as the app's note view draws it: markdown, and typed notes as their type.

**When.** Showing a record's body. Give its `id` and its attached pictures are drawn; give `tags` and `fields` so a typed note draws as its type.

**Instead.** Never render markdown yourself.

**In full.** A note's text as the app's note view draws it: markdown, and rich notes (a recipe with servings and timers, tasks, logs, callouts, charts from tables); give the record's `tags` and `fields` so a typed note (tagged `recipe`) draws as its type, and its `path`, which tells one note from the next. Its links are the kit's ([Links](WRITE-AN-APPLET.md#links)): a `[[wikilink]]`, a `<vault>:<ULID>` and a note's address open the note in the app, a web address the browser. With `onLink(target)` a tap goes there instead, with a wikilink's target as written (`[[Green herb rice]]` gives `Green herb rice`), the `<vault>:<ULID>` or the address: open it yourself, or hand it to `link.follow`. Give the record's `id` and it draws the pictures attached to it that its words link (`![owl](/api/storage/…)`), from `vault.file`. `fetchBlob(src)` (a `Blob` for a `/api/storage/…` src, kept the same between draws: `useCallback`) takes `id`'s place: Vault gives `src => vaults.file(vault, id, src)` for a record of any vault. Without either, or in an app from before 11-23, each picture's name shows in its place; a picture linked but not attached to the record says so; a web picture is never loaded (it shows as a link). The renderer is large, so the app loads it only for an applet that imports `Note`. It is drawn again only when what it is given changes, so a page of many notes stays quick to type in: keep `tags`, `fields`, `onLink` and `fetchBlob` the same between draws (the record's own arrays; `useCallback`).

```tsx
<Note path="Recipes/Rye bread" body={"## Rye bread\n\nMix 500 g rye with water and **rest it overnight**.\n\n- [ ] Feed the starter\n- [x] Buy caraway"} />
```

| Prop | Type |
|---|---|
| `id?` | `string` |
| `body` | `string` |
| `path?` | `string` |
| `tags?` | `readonly string[]` |
| `fields?` | `Record<string, unknown>` |
| `onLink?` | `(target: string) => void` |
| `fetchBlob?` | `(src: string) => Promise<Blob>` |

### MailBody

A message's body as a good mail app draws it, its HTML made safe.

**When.** Mail, or any text or HTML that came from someone else. Its addresses are links (they open with `links` on the card), a quoted reply is folded, and web pictures wait for the person's yes.

**In full.** A message's body as a good mail app draws it ([design/MAIL-READING.md](design/MAIL-READING.md)). `html`: cleaned (DOMPurify, vendored, and the kit's own rules) and drawn in a shadow root inside another, so its CSS and the app's don't meet and nothing in it leaves its box; as tall as it is, narrowed to fit a phone when the sender made it wider; on paper when it sets colours of its own, in the app's look when it doesn't. No script, form, frame or media runs; its links open in the browser (the applet needs `links`), showing where they go while pointed at or held. Web pictures and CSS backgrounds wait for `pictures` (with the app's `pictures`); until then it draws "Show pictures" when it has some and `onShowPictures` is given (Mail remembers the sender). Tracking pixels (drawn 3 px or less, or hidden on the picture) never load. `inline(cid)`: one of the message's own parts as a `Blob`, for an inline (`cid:`) picture, shown at once. `text` (when there is no `html`): wrapped, its web and mail addresses links, a quoted reply at its end folded. Level 9.

```tsx
<MailBody text={"Hello Dana,\n\nThe proofs are ready. Tell me which cover you want.\n\n> On Monday you wrote:\n> Send them when they're ready."} />
```

| Prop | Type |
|---|---|
| `html?` | `string \| null` |
| `text?` | `string \| null` |
| `pictures?` | `boolean` |
| `onShowPictures?` | `() => void` |
| `inline?` | `(cid: string) => Promise<Blob \| null>` |

Level 9: an older app doesn't have it. Fall back for it, or give the record `"needs": 9` ([WRITE-AN-APPLET.md](WRITE-AN-APPLET.md), "Older apps").

### Link

One link to a note or a web address.

**When.** Naming a note inside your own words. A note opens in the app; a web address in the browser (with `links`).

**Instead.** Never an anchor of your own. To open a row's record, `link.open(record)` in its `onPress`.

**In full.** One link: a note's address, `<vault>:<ULID>`, `[[target]]` (with `from`, the path of the note it is in) or a web address. See [Links](WRITE-AN-APPLET.md#links).

```tsx
<p>See <Link to="[[Rye bread]]" from="Recipes/Index">the rye bread</Link> for the timings.</p>
```

Not drawn in the app's Parts page, because it asks the app where a note lives, which an applet does with `open` on its card.

| Prop | Type |
|---|---|
| `to` | `string` |
| `from?` | `string` |
| `children?` | `ReactNode` |

### Linked

Plain text with the links in it drawn as `Link`s.

**When.** A message or a line someone wrote that may name notes. With `web`, its web addresses too.

**In full.** Plain text with its note links drawn as `Link`s: a message, a mail. With `web`, its other web addresses too (they open only with `links`).

```tsx
<Linked text="Proofs are in [[Autumn catalogue]]; the brief is at https://example.com/brief" web />
```

Not drawn in the app's Parts page, because it asks the app where each note lives, which an applet does with `open` on its card.

| Prop | Type |
|---|---|
| `text` | `string` |
| `web?` | `boolean` |

### link

The links as calls: open a note, follow a link, find the links in text.

**When.** `link.open(record)` in a row's `onPress` opens that note in the app. `link.follow(target, { from })` follows a link as written.

**In full.** The links as calls: `await link.to(record)` is the address to write for a note of the applet's vault; `link.follow(target, { from })` opens one on a tap; `link.open(record)` opens a note of its own vault on a tap (a row's `onPress`); `link.parse(text)` says what a link names (or null); `link.find(text)` gives the links in plain text.

```tsx
<List label="Books" rows={books.map((b) => ({ key: b.id, title: b.path.replace("Books/", ""), onPress: () => link.open(b) }))} />
```

Not drawn in the app's Parts page, because it opens notes in the app, which an applet does with `open` on its card.

| Call | Type |
|---|---|
| `to` | `(record: string \| { id: string }) => Promise<string>` |
| `follow` | `(target: string, opts?: { from?: string; choose?: boolean }) => Promise<boolean>` |
| `open` | `(record: string \| { id: string }) => Promise<boolean>` |
| `parse` | `(text: string) => unknown` |
| `find` | `(text: string) => unknown[]` |

## Time and state

### when

Dates and times, said one way in every applet, in the person's language.

**When.** Every date and time you show. `when.short` for a row's `aside`, `when.day` for a heading, `when.ago` for how long since. A date alone (`"2026-11-21"`) is that day on this device.

**Instead.** Never the browser's own date formatting (`toLocaleDateString`, `Intl`, `getHours`) or a slice of an ISO string.

**In full.** Dates and times, one way in every applet, in the person's language: `when.short(t)` is "9:41 AM" today, "Yesterday", "Mon", "Nov 17"; `when.day(t)` "Today", "Yesterday" or the date; `when.date(t)` "Saturday, November 21"; `when.time(t)` "9:41 AM"; `when.full(t)` the date and time; `when.ago(t)` "now", "5m", "3h", then as `short`; `when.parse(t)` a `Date` (or null). `t` is a Date, an ISO string, milliseconds or seconds; a date alone (`"2026-11-21"`, as a field holds one) is that day on this device, not midnight in London. Today as a field holds a date: `when.stamp(Date.now()).slice(0, 10)` (`when.stamp` is `"2026-11-21 09-41"`, this device's day and time).

```tsx
const t = Date.now() - 26 * 60 * 60 * 1000;

<List label="One time, six ways" rows={[
  { key: "short", title: "when.short(t)", aside: when.short(t) },
  { key: "day", title: "when.day(t)", aside: when.day(t) },
  { key: "date", title: "when.date(t)", aside: when.date(t) },
  { key: "time", title: "when.time(t)", aside: when.time(t) },
  { key: "ago", title: "when.ago(t)", aside: when.ago(t) },
  { key: "full", title: "when.full(t)", aside: when.full(t) },
]} />
```

| Call | Type |
|---|---|
| `time` | `(t: unknown) => string` |
| `day` | `(t: unknown, now?: Date) => string` |
| `date` | `(t: unknown, now?: Date) => string` |
| `short` | `(t: unknown, now?: Date) => string` |
| `full` | `(t: unknown, now?: Date) => string` |
| `ago` | `(t: unknown, now?: Date) => string` |
| `stamp` | `(t: unknown) => string` |
| `path` | `(t: unknown, seconds?: boolean) => string` |
| `parse` | `(t: unknown) => Date \| null` |

### useSaved

`useState` that the app keeps on this device.

**When.** A draft, the tab it was on, the item open: anything that should be there when the applet opens again.

**Instead.** Never the browser's own storage: the frame has none. What should follow the person to another device is a field on a record.

**In full.** `useState` that the app keeps on this device: a draft, the box it was on, the item open. See [Saved state](WRITE-AN-APPLET.md#saved-state).

```tsx
const [count, setCount] = useSaved("catalogue-count", 0);

<div className="pa-actions">
  <Button onClick={() => setCount(count + 1)}>Count one more</Button>
  <span>{count} so far</span>
</div>
```

```ts
useSaved<T>(key: string, initial: T): [T, (next: T | ((prev: T) => T)) => void]
```

### useTheme

The person's look as values: its colours, `scheme`, `density`, `motion`.

**When.** Rarely: when code, not CSS, needs a value (a canvas, a chart). CSS reads the same values as variables (`var(--accent)`).

**In full.** The look as values (`accent`, `bg`, …, `scheme`, `density`, `motion`), or null until the app has sent it. Most applets need only the CSS variables.

```tsx
const theme = useTheme();

<p>{theme ? `This screen is ${theme.scheme}, ${theme.density}, ${theme.motion}.` : "Asking the app for the look…"}</p>
```

```ts
useTheme(): Record<string, string> | null
```

### still

Whether nothing should move now: reduced motion, an e-paper screen, a still theme.

**When.** Before any motion your own code makes (a drag, `requestAnimationFrame`). CSS on the theme's times needs nothing: they are 0 then.

**In full.** Whether nothing should move now: the device asks for less motion, an e-paper screen, Daylight on this screen, or a still theme ([LOOK.md](LOOK.md)). Ask it before any motion your own code makes (a `requestAnimationFrame` loop, `element.animate`, a drag that follows the finger): under still, land at once, and let a drag of 48 px do what letting go would. CSS on the theme's times (`--t-state`, …) needs nothing: they are 0 then. Level 7.

```tsx
<p>{still() ? "Nothing moves on this screen." : "This screen may move."}</p>
```

```ts
still(): boolean
```

Level 7: an older app doesn't have it. Fall back for it, or give the record `"needs": 7` ([WRITE-AN-APPLET.md](WRITE-AN-APPLET.md), "Older apps").

### voiceNote

A recording made a note: the record is created, the sound attached, the hub asked for its words.

**When.** For sound you have as bytes. A Record with `note` does this itself. `create(body)` makes the record at a path of yours.

**In full.** A recording made a note: `create(body)` makes the record (its path is yours), the recording is attached with transcription asked, and the hub writes the words in. A Record given `note` does this itself, and sends a long one while it records.

```tsx
<Record onRecorded={(r) => voiceNote(r, (body) => vault.createRecord({ path: `Journal/${when.path(Date.now())}`, body }))} />
```

Not drawn in the app's Parts page, because it writes a record and attaches the recording, so it needs a vault.

```ts
voiceNote(recording: { bytes: ArrayBuffer; type: string; duration: number; parts?: ArrayBuffer[] }, create: (body: string) => Promise<{ id: string; updatedAt?: string | null }>): Promise<unknown>
```

### useTranscripts

While a voice note waits for its words: reads again a few times, and says the line to show meanwhile.

**When.** With `voiceNote`, on the list that shows the new note: `say(body)` is the waiting line (or null once the words are in), `strip(body)` the text without the hub's marker.

**In full.** While a voice note waits for its words: reads again a few times; `say(body)` is the line to show, `strip(body)` the text without the hub's marker, `again()` after a new recording.

```tsx
const words = useTranscripts(notes.map((n) => n.body), load);

<List label="Notes" rows={notes.map((n) => ({ key: n.id, title: words.say(n.body) ?? words.strip(n.body) }))} />
```

Not drawn in the app's Parts page, because it reads records again while the hub writes a voice note's words, so it needs a vault.

```ts
useTranscripts(bodies: readonly (string | null | undefined)[], reload: () => unknown, opts?: { every?: number; times?: number }): { /** the line to show while this note waits for its words; null once they are in */ say(body: string | null | undefined): string | null; /** the note's text without the hub's marker */ strip(body: string | null | undefined): string; again(): void }
```

## Layout

Class names that lay parts out, with no CSS of yours.

### pa-actions

Buttons side by side, wrapping when there is no room: a card's, a drawer's, a form's.

```tsx
<div className="pa-actions"><Button kind="primary">Save</Button><Button kind="quiet">Cancel</Button></div>
```

### pa-grid

Lists or cards side by side when there is room (about 280 px each), one under another on a phone. With `Page wide` for a board.

```tsx
<div className="pa-grid">
  <List label="Doing" rows={[{ key: "1", title: "Seed swap poster" }, { key: "2", title: "Fernhill shop rebrand" }]} />
  <List label="Ideas" rows={[{ key: "3", title: "Cargo bike zine" }, { key: "4", title: "Hall signage" }]} />
</div>
```

### pa-tight

For a box where your own CSS stacks buttons with no gap between them (a picker's choices): on a phone each button's tap stays inside its own box, so none takes its neighbour's. It lays nothing out itself.

```tsx
<div className="pa-tight"><Button small>Mon</Button><Button small>Tue</Button></div>
```

## Plain HTML

An applet written as an HTML page has no parts to import, and is drawn in the theme all the same: a heading, a
paragraph, a link, a `<blockquote>`, a `<table>`, a bare `<button>` or `<input>`. The parts' classes work there:
`<button class="pa-button pa-primary">`, `<div class="pa-card">`, `<ul>` inside `<div class="pa-list">`.
In TSX, text is fine as it is (a paragraph, a quotation, a heading under the page's title: `<h2>`, `<h3>`); the
page's title is `Page`'s, and anything a part draws (a button, an input, a list, a link) is the part.

## Adding a part

A part is a promise to every applet written against it, so the kit grows slowly and by one path:

1. **Start in the applet.** Draw it there first, as a small component of the applet's own, on the theme's tokens
   ([THEME.md](THEME.md)). Most things stay here.
2. **Wait for the second use.** When another applet needs the same thing, or an AI keeps redrawing it, it is a
   candidate ([INVENTORY.md](INVENTORY.md) is where the first parts came from).
3. **Move it into the kit** in one change. Each of these fails the type check or a test if left out:
   - the component in `src/kit/`, drawn on the tokens only, and its `pa-` rules in `src/kit/parts.css`;
   - its name and level in `PART_LEVEL` (`src/applet/kits/modules.ts`): the next level, and `APP_LEVEL`
     (`src/applet/level.ts`) rises to it;
   - both kit entries, which hand it to applets (`src/applet/kits/reactEntry.ts`, `reactNoteEntry.ts`), and
     `src/frame/lib.ts`, which hands it to a frame of the person's;
   - its type in `applets/parachute.d.ts` (its props here come from there);
   - its entry in `src/kit/catalogue.ts` (what, when, instead, an example), with its finer points as `detail`, which
     `npm run catalogue` writes into the parts table of
     [WRITE-AN-APPLET.md](WRITE-AN-APPLET.md); say the level it came in, there and in the guide's "Older apps".
4. **Run `npm run catalogue`.** This page and the Parts applet are made again. `npm test` fails until the part is in
   the catalogue, its example follows the design rules, and the three files it makes are fresh.
5. **Move the applets onto it**, and add a rule to `src/kit/conformance.ts` if applets should no longer draw their own.

A newer prop is only ever added, never changed.
