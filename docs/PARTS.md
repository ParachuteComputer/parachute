# The parts

<!-- MADE FROM src/kit/catalogue.ts by `npm run catalogue`. Don't edit this page: change the catalogue (the words and examples) or applets/parachute.d.ts (the props) and run it again. src/kit/catalogue.test.tsx fails when it is stale. -->

Every part an applet draws with, from `"parachute"`: what it is, when to use it, what instead, its props and an
example. Built from these, an applet looks like the rest of Parachute, in the person's look, light, dark and Daylight,
on a phone and a computer. A layout of your own uses the [theme's tokens](THEME.md).

- **Live:** most examples are drawn in your own look at Applets › Parts. **How an applet is made**, and each part's
  finer points: [WRITE-AN-APPLET.md](WRITE-AN-APPLET.md). **The rules:** [DESIGN-RULES.md](DESIGN-RULES.md).
- **Level N** beside a part: not in older apps; fall back, or set `"needs": N` ([Older apps](WRITE-AN-APPLET.md)).

## Find a part

- **The screen:** [`Page`](#page), [`Tabs`](#tabs), [`Drawer`](#drawer), [`Split`](#split), [`Pages`](#pages)
- **Showing things:** [`List`](#list), [`Card`](#card), [`Table`](#table), [`Fields`](#fields), [`Days`](#days), [`Icon`](#icon), [`StatGrid`](#statgrid), [`Mark`](#mark), [`Figure`](#figure), [`Tag`](#tag), [`Meter`](#meter), [`Row`](#row)
- **Taking words:** [`Field`](#field), [`Write`](#write), [`Search`](#search), [`Record`](#record)
- **Actions:** [`Button`](#button), [`Switch`](#switch), [`ChipGroup`](#chipgroup), [`toast`](#toast), [`Choice`](#choice), [`Said`](#said)
- **States:** [`Empty`](#empty), [`Loading`](#loading), [`Problem`](#problem)
- **Notes and links:** [`Note`](#note), [`Markdown`](#markdown), [`Link`](#link), [`Linked`](#linked), [`link`](#link-1)
- **Files and media:** [`Attachments`](#attachments), [`Attachment`](#attachment), [`Gallery`](#gallery), [`Player`](#player), [`Attach`](#attach), [`useAttachments`](#useattachments)
- **Time and state:** [`when`](#when), [`useSaved`](#usesaved), [`useSettings`](#usesettings), [`useQueued`](#usequeued), [`settings`](#settings), [`useTheme`](#usetheme), [`still`](#still), [`voiceNote`](#voicenote), [`useTranscripts`](#usetranscripts)
- **Layout:** [`pa-actions`](#pa-actions), [`pa-grid`](#pa-grid), [`pa-tight`](#pa-tight)

## The screen

### Page

The applet's screen: its title, one width and margin, a way back, pull to read again.
**When.** Start every applet with it. Give `onRefresh` your load function; `wide` for a board or a table on a computer. **Instead.** Never a main element or a page title of your own.

```tsx
<Page title="Reading" kicker="Shelf" aside={<Button small>Sort</Button>} onRefresh={load}>
  <List label="Reading" rows={rows} />
</Page>
```

Not drawn in Parts: the Parts page is itself a Page.

**Props.** `title?: ReactNode; kicker?: ReactNode; aside?: ReactNode; back?: { label: string; onPress: () => void }; onRefresh?: () => unknown; wide?: boolean; scroll?: boolean; start?: "first" | "last"; className?: string; children?: ReactNode`

### Tabs

Places to switch between in one screen. The one shown is marked.
**When.** A few views of the same things (Open, Done; Want, Reading, Finished). More than fit scroll sideways. **Instead.** Not for filters that combine (a `ChipGroup`), and not for navigation between applets.

```tsx
const [tab, setTab] = useState("reading");

<Tabs label="Shelves" current={tab} onChange={setTab}
  tabs={[{ key: "reading", label: "Reading", icon: "book-open", count: 2 }, { key: "want", label: "Want" }, { key: "read", label: "Read" }]} />
```

**Props.** `label: string; tabs: readonly TabItem[]; current: string; onChange: (key: string) => void`

### Drawer

A panel that rises from the foot of the screen over the page. *(level 4)*
**When.** A record's detail, a short form or a choice, opened from a row. It follows the finger and gives focus back. **Instead.** Not a second screen: a long form or a reading view is a screen of its own (hold `onBack`).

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

**Props.** `open: boolean; onClose: () => void; title?: ReactNode; label?: string; children?: ReactNode`

### Split

A list and the record open from it: side by side on a computer, one at a time with a way back on a phone. *(level 23)*
**When.** A mailbox, a vault, clients: anything picked from a list and read beside it, in `<Page wide>`. `open` when a record is open; `onBack` closes it on a phone. **Instead.** One column is a `Page`; a short detail over the page is a `Drawer`.

```tsx
const [picked, setPicked] = useState<string | null>("1");

<Split open={!!picked} onBack={() => setPicked(null)} empty={<Empty icon="file-text">Pick a note.</Empty>}
  list={<List label="Notes" rows={[{ key: "1", title: "Garden plan", current: picked === "1", onPress: () => setPicked("1") }]} />}
  detail={<Card title="Garden plan"><p>Plant rye and late kale.</p></Card>} />
```

**Props.** `list: ReactNode; detail?: ReactNode; open: boolean; onBack?: () => void; backLabel?: string; empty?: ReactNode; ratio?: "default" | "even"; className?: string`

### Pages

A part of a screen that scrolls on its own: a talk between a head and the line you write in. *(level 7)*
**When.** Only for part of a screen that scrolls on its own under a head that stays: a conversation. A whole screen opening at its newest is `<Page start="last">`.

```tsx
<Pages start="last">
  {messages.map((m) => <p key={m.id}>{m.text}</p>)}
</Pages>
```

Not drawn in Parts: it fills the room its box gives it, so it needs a screen of its own.

**Props.** `start?: "first" | "last"; name?: string; handle?: Ref<{ toElement(el: Element): void; toEnd(): void; toStart(): void } | null>; className?: string; children?: ReactNode`

## Showing things

### List

Things of a kind, as rows under a label.
**When.** Any list: tasks, clients, books. A row has a `title`, `meta` under it, `aside` at its right, an `icon` or `glyph`, a `check` box, a `badge` count, `under` for what wants the person. `onPress` makes it a button, `go` adds a ›, `action` a second quiet button. **Instead.** Never a list element of your own, nor a `Card` per row. A status is a word (`aside`, or a `Tag`).

```tsx
<List label="Reading · 2" rows={[
  { key: "1", title: "The Overstory", meta: "Richard Powers", aside: "p. 212", icon: "book-open", onPress: () => {} },
  { key: "2", title: "Braiding Sweetgrass", meta: "Robin Wall Kimmerer", badge: 3, strong: true, onPress: () => {} },
  { key: "3", title: "Return the library copy", check: false, under: "Late", onPress: () => {} },
]} />
```

**Props.** `label?: ReactNode; hideLabel?: boolean; rows: readonly Row[]; more?: { label: string; onPress: () => void; busy?: boolean }; rows[].key?: string; rows[].title: ReactNode; rows[].meta?: ReactNode; rows[].aside?: ReactNode; rows[].glyph?: string; rows[].icon?: IconName; rows[].check?: boolean; rows[].onPress?: () => void; rows[].badge?: ReactNode; rows[].strong?: boolean; rows[].current?: boolean; rows[].under?: ReactNode; rows[].label?: string; rows[].data?: Record<string, string>; rows[].go?: boolean; rows[].action?: { label: string; onPress: () => void; aria?: string }`

### Card

A block that stands apart from the rows around it, with a title.
**When.** A summary, the one thing to decide, a figure that matters. Buttons in it go in a `pa-actions` row. **Instead.** Use few: rows are a `List`, not cards; a figure that matters is a `Figure`. Side by side, in a `pa-grid`.

```tsx
<Card title="Seed order">
  <p>Rye, late kale, the striped beans from last year.</p>
  <div className="pa-actions"><Button small kind="primary">Send it</Button><Button small>Later</Button></div>
</Card>
```

**Props.** `title?: ReactNode; children?: ReactNode`

### Table

Records as rows and columns. The first column stays in view; a header can sort. *(level 3)*
**When.** When the columns are the point: orders with a total and a date, figures to compare. **Instead.** On a phone a `List` reads better for anything with fewer than three columns.

```tsx
<Table label="Orders" columns={[{ key: "customer", label: "Customer" }, { key: "placed", label: "Placed" }, { key: "total", label: "Total", align: "end" }]}
  rows={[
    { key: "1041", cells: { customer: "June Halloran", placed: "Nov 29", total: "64.50" }, onPress: () => {} },
    { key: "1040", cells: { customer: "Chidi Abara", placed: "Nov 28", total: "18.00" }, onPress: () => {} },
  ]} />
```

**Props.** `label: string; columns: readonly TableColumn[]; rows?: readonly TableRow[]; groups?: readonly TableGroup[]; sort?: { by: string; dir: "asc" | "desc" }; onSort?: (key: string) => void; more?: { label: string; onPress: () => void; busy?: boolean }`

### Fields

A record's fields, name and value, each changed where it stands. *(level 3)*
**When.** A record's detail or a short form: a choice, a number, a date, yes or no, a line of text. `onSave(name, value)` runs on Enter, on leaving a field, or on a pick. On failure, `toast` what went wrong and throw: the old value comes back. **Instead.** Not for a note's body or a long answer: that is `Write`.

```tsx
<Fields label="This book" onSave={() => {}} fields={[
  { name: "status", kind: "choice", choices: ["want", "reading", "finished"], value: "reading" },
  { name: "pages", kind: "number", value: 502 },
  { name: "lent", label: "Lent out", kind: "yesno", value: false },
]} />
```

**Props.** `label?: string; fields: readonly FieldItem[]; onSave?: (name: string, value: unknown) => Promise<unknown> | void`

### Days

What happened, a day at a time: a tile a day in weeks under M T W T F S S, deeper for a busier day, today marked.
**When.** A habit's last four weeks, how often something was written. Give `counts` (one number a day, today last) or `times`. With `inline` it sits in a row's `meta`. **Instead.** It shows; it is not a control. How far along toward one goal (3 of 5 this week) is a `Meter`.

```tsx
<Days counts={[1, 0, 1, 2, 0, 1, 3, 2, 1, 0, 1, 2, 0, 1, 1, 2, 0, 1, 3, 1, 2, 1, 0, 1, 2, 1, 3, 2]} label="Stretching, last 4 weeks" />
```

**Props.** `counts?: readonly number[]; times?: readonly (string | number | null | undefined)[]; days?: number; label?: string; inline?: boolean`

### Icon

A small line drawing from the app's own set: plus, search, folder, calendar, trash and fifty more. *(level 23)*
**When.** Mostly through a part's `icon` (`Button`, a `List` row, `Tabs`, `Empty`, `StatGrid`, `ChipGroup`, `Mark`). Alone, give `label`: what a screen reader says. **Instead.** Never an icon font or package of your own, nor an emoji for an action.

```tsx
<div className="pa-actions">
  <Icon name="sparkles" size={18} />
  <Icon name="folder-open" size={18} />
  <Icon name="calendar" size={18} />
  <Icon name="flame" size={18} />
</div>
```

**Props.** `name: IconName; size?: number; strokeWidth?: number; label?: string; className?: string`

### StatGrid

A few figures that matter, side by side in one short strip, on a phone too. *(level 23)*
**When.** Two to four figures at the head of a screen (a streak, what is due). Each takes `icon`, `delta` (+3) and `tone`. **Instead.** One large figure is a `Figure`; rows of things are a `List`.

```tsx
<StatGrid label="This week" items={[
  { key: "streak", label: "Streak", value: "12d", delta: "+3", icon: "flame", tone: "success" },
  { key: "done", label: "Today", value: "4 / 5", icon: "check" },
  { key: "due", label: "Overdue", value: 1, tone: "danger" },
]} />
```

**Props.** `items: readonly StatItem[]; columns?: 2 | 3 | 4; label?: string`

### Mark

A small tinted square with a letter or two, or an icon: a vault's, a person's, an applet's. *(level 23)*
**When.** Beside a name, to tell things apart at a glance. `tone` tints it; `size` `sm`, `md` or `lg`. **Instead.** A status is a word: a `Tag`.

```tsx
<div className="pa-actions">
  <Mark text="P" tone="accent" />
  <Mark icon="folder" tone="success" />
  <Mark text="JV" tone="info" size="lg" />
</div>
```

**Props.** `icon?: IconName; text?: string; tone?: Tone; size?: "sm" | "md" | "lg"; label?: string`

### Figure

A figure that matters, with its name: a count, a total. *(level 12)*
**When.** One figure to stand out, in a card or a record's detail. `note` is a quiet line under it. **Instead.** Never a font size of your own for a big number. Several at a screen's head are a `StatGrid`.

```tsx
<Figure label="Budget remaining" value="4,500" note="Q4 garden fund" />
```

**Props.** `label: ReactNode; value: ReactNode; note?: ReactNode`

### Tag

A status as a word in a small tinted box. *(level 12)*
**When.** A record's state beside its name (Active, Paused, Overdue). `tone` tints it; `wants` marks the one that wants the person. **Instead.** Never colour alone: the word says it. Something new is a row's `badge`.

```tsx
<div className="pa-actions">
  <Tag tone="success">Active</Tag>
  <Tag tone="warning">Pending</Tag>
  <Tag tone="danger">Overdue</Tag>
  <Tag tone="info">Draft</Tag>
  <Tag>Paused</Tag>
</div>
```

**Props.** `wants?: boolean; tone?: Tone; children?: ReactNode`

### Meter

How far along, as a bar. *(level 12)*
**When.** Progress toward one number: 3 of 5 this week, 212 of 502 pages. `label` is what a screen reader says; say the numbers in words beside it too. **Instead.** It shows; it is not a control. A run of days is `Days`; a choice of how much is `Fields` with a number.

```tsx
<Card title="Stretch">
  <Row quiet><span>3 of 5 this week</span><Tag>12-day streak</Tag></Row>
  <Meter value={3} of={5} label="Stretch: 3 of 5 this week" />
</Card>
```

**Props.** `value: number; of: number; label: string`

### Row

Things on one line, apart, wrapping when there is no room. *(level 12)*
**When.** A line inside a `Card` or a `Drawer`: a word at each end (3 of 5 this week · a streak). `quiet`: small quiet text. **Instead.** Buttons side by side are `pa-actions`; rows of things are a `List`; a list beside its record is a `Split`.

```tsx
<Row><strong>The Overstory</strong><Tag tone="accent">Reading</Tag></Row>
<Row quiet><span>Richard Powers</span><span>p. 212 of 502</span></Row>
```

**Props.** `quiet?: boolean; children?: ReactNode`

## Taking words

### Field

One line to write on, with its one action.
**When.** Adding a thing by name: a task, a book, a client. `onAction(text)` runs on the button or Enter, and the line clears itself. **Instead.** Never a raw input. Several values at once are `Fields`; more than a line is `Write`.

```tsx
<Field label="Add a book" placeholder="A title" action="Add" onAction={(title) => toast(`Added ${title}`)} />
<Field label="Token" secret action="Save" onAction={() => toast("Saved")} />
```

**Props.** `label: ReactNode; placeholder?: string; action?: string; onAction?: (text: string) => unknown; value?: string; onChange?: (text: string) => void; clearOnAction?: boolean; secret?: boolean`

### Write

A box to write in, and its action.
**When.** A note, a message, a longer answer. `line` makes it one line that grows; `dock` pins it at the foot of the screen, as a chat's box. **Instead.** Never a raw textarea.

```tsx
const [draft, setDraft] = useState("");

<Write label="A note about it" labelled value={draft} onChange={setDraft} onSend={() => { toast("Kept"); setDraft(""); }} send="Keep" />
```

**Props.** `label: string; labelled?: boolean; value: string; onChange: (text: string) => void; onSend?: () => unknown; send?: ReactNode; sendLabel?: string; canSend?: boolean; busy?: boolean; enter?: "send" | "newline"; line?: boolean; dock?: boolean; maxLength?: number; placeholder?: string; inputRef?: Ref<HTMLTextAreaElement | null>; onKeyDown?: (e: KeyboardEvent<HTMLTextAreaElement>) => void; onEscape?: () => void; children?: ReactNode`

### Search

A search box. Enter searches; emptying it searches for nothing.
**When.** Finding among more rows than fit a screen. With `live`, it searches at each pause in typing.

```tsx
const [found, setFound] = useState("");

<Search label="Search the shelf" placeholder="Search" live={300} onSearch={setFound} />
<p>{found ? `Looking for “${found}”` : "Nothing typed yet."}</p>
```

**Props.** `label: string; placeholder?: string; value?: string; onChange?: (text: string) => void; onSearch: (text: string) => void; live?: number`

### Record

The microphone button: the app's own recorder.
**When.** A voice note: `note(body, at)` makes the record at a path of yours (`at`: when it began), your Parachute writes the words in, and `onRecorded` gets `{ note, type, duration }`. Without `note`, `onRecorded` is required and gets the sound on Send: `{ bytes, type, duration, parts? }`. **Instead.** Never the browser's microphone: the frame has none.

```tsx
<Write label="Say something" value={text} onChange={setText} onSend={send} send="Send">
  <Record note={(body, at) => vault.createRecord({ path: `Journal/${when.path(at)}`, body })} />
</Write>
```

Not drawn in Parts: it opens the app's recorder (`reach: [voice]` on its card).

**Props.** `note?: (body: string, at: Date) => Promise<R>; onRecorded?: ((r: { bytes: ArrayBuffer; type: string; duration: number; parts?: ArrayBuffer[] }) => unknown) | ((r: { note: R; type: string; duration: number; again?: true }) => unknown); label?: string; max_s?: number; disabled?: boolean; kind?: "primary" | "plain" | "quiet"; small?: boolean; children?: ReactNode; transcribe?: boolean; diarize?: boolean | "auto"`

## Actions

### Button

A button in the app's look.
**When.** `primary` for the one main action of a screen; plain (the default) for the rest; `quiet` for a way out. `small` inside a row or a card; `icon` before its word. **Instead.** Never a raw button element, and never a colour of your own on one. Side by side, they go in a `pa-actions` row.

```tsx
<div className="pa-actions">
  <Button kind="primary" icon="plus" onClick={() => toast("Saved")}>New</Button>
  <Button icon="share">Share</Button>
  <Button kind="quiet">Cancel</Button>
  <Button small>Small</Button>
</div>
```

**Props.** `kind?: "primary" | "plain" | "quiet"; small?: boolean; busy?: boolean; icon?: IconName`

It also takes a button's own attributes (`onClick`, `disabled`, `aria-label`…).

### Switch

On or off, for one setting. *(level 23)*
**When.** A yes or no that takes effect at once: a setting, a drawer's option. `says` adds a line. **Instead.** Never a checkbox of your own. One of a few is a `Choice` or a `ChipGroup`.

```tsx
const [speakers, setSpeakers] = useState(true);

<Switch checked={speakers} onChange={setSpeakers} label="Identify speakers" says="Separates voices in recordings." />
```

**Props.** `checked: boolean; onChange: (checked: boolean) => void; label?: ReactNode; says?: ReactNode; disabled?: boolean; busy?: boolean; id?: string`

### ChipGroup

Words to pick from, in a row of small pills: one, or several. *(level 23)*
**When.** A filter, a note's type, tags. `multiple` picks several; `wrap={false}` keeps one line. **Instead.** Places in a screen are `Tabs`; two to four options with a line each are a `Choice`.

```tsx
const [kind, setKind] = useState("book");

<ChipGroup label="Note type" value={kind} onChange={setKind} options={[
  { value: "note", label: "Note", icon: "file-text" },
  { value: "book", label: "Book", icon: "book-open", count: 4 },
  { value: "journal", label: "Journal", icon: "calendar" },
]} />
```

**Props.** `label: string; options: readonly ChipOption<T>[]; value: T | readonly T[]; onChange: ((value: T) => void) | ((value: T[]) => void); multiple?: false | true; wrap?: boolean`

### toast

A short word after an action, rising at the foot of the screen and gone by itself.
**When.** Saying what a tap did: "Saved", "Not sent: offline". With `{ error: true }` for what failed after an action. **Instead.** Not for what failed while reading: that is `Problem`, which stays and offers Try again.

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

One of two to four, side by side, with a line under it saying what the chosen one does. *(level 10)*
**When.** A setting: light or dark, how often, which view. Each option may say what it does (`says`), before and after the tap. **Instead.** More than four, or options with long words: a `List` of rows with `check`. Never radios of your own.

```tsx
const [motion, setMotion] = useState<"flowing" | "still">("flowing");

<Choice label="Motion" value={motion} onChange={setMotion} options={[
  { value: "flowing", label: "Flowing", says: "Sheets rise and pages ease in, briefly." },
  { value: "still", label: "Still", says: "Nothing moves." },
]} />
```

**Props.** `label: string; options: readonly { value: T; label: string; says?: ReactNode }[]; value: T; onChange: (value: T) => void; disabled?: boolean`

### Said

The one line that says what a tap just did, under the thing tapped. *(level 10)*
**When.** After a change that stays on the screen: a setting, a form you keep using. In ink with a tick; `then` says what follows, quieter. **Instead.** After an action that leaves the screen or finishes a task, `toast`. While reading, `Loading`. Never a status line of your own.

```tsx
const [said, setSaid] = useState("");

<div>
  <Button onClick={() => setSaid("Saved to Inbox.")}>Keep it</Button>
  <Said then="It shows in Vault.">{said}</Said>
</div>
```

**Props.** `children?: ReactNode; then?: ReactNode`

## States

### Empty

What shows when there is nothing yet: a sprig, or an `icon`, and a line.
**When.** An empty list. Say what to do next, in the person's words.

```tsx
<Empty icon="book-open">No books yet. Add one above, or ask your AI.</Empty>
```

**Props.** `icon?: IconName; children?: ReactNode`

### Loading

The quiet line while something is read.
**When.** While the first read is on its way. It shows only after 300 ms, so a quick read never flashes it. **Instead.** Never a line or a spinner of your own.

```tsx
<Loading>Reading the shelf…</Loading>
```

**Props.** `children?: ReactNode`

### Problem

What went wrong, said once, with Try again.
**When.** A read that failed. Your words first; the error's own words sit under Details. **Instead.** After an action that failed, a `toast` with `{ error: true }`.

```tsx
<Problem error={new Error("The vault didn't answer (timeout)")} onRetry={() => toast("Trying again")}>Couldn't read the shelf.</Problem>
```

**Props.** `error?: unknown; onRetry?: () => unknown; action?: ReactNode; children?: ReactNode`

## Notes and links

### Note

A record's `body` as the app's note view draws it: markdown, typed notes as their type. Not a caption (that is a `<p>`).
**When.** Showing a record's body. Give its `id` and its attached pictures are drawn; give `tags` and `fields` so a typed note draws as its type. **Instead.** Never render markdown yourself.

```tsx
<Note path="Recipes/Rye bread" body={"## Rye bread\n\nMix 500 g rye with water and **rest it overnight**.\n\n- [ ] Feed the starter\n- [x] Buy caraway"} />
```

**Props.** `id?: string; body: string; path?: string; tags?: readonly string[]; fields?: Record<string, unknown>; onLink?: (target: string) => void; linkExists?: (target: string) => boolean; fetchBlob?: (src: string) => Promise<Blob>; onView?: (src: string, among?: readonly string[]) => unknown`

### Markdown

Markdown in a message or a card. *(level 21)*
**When.** Chat (`compact`). **Instead.** A body: `Note`.

```tsx
<Markdown compact text={"- Run:\n\n  ```sh\n  echo ok\n  ```"} />
```

**Props.** `text: string; compact?: boolean; breaks?: boolean; copyCode?: boolean; path?: string; onLink?: (target: string) => void; linkExists?: (target: string) => boolean; renderLink?: MarkdownLinkRenderer; tokens?: readonly MarkdownToken[]; renderToken?: MarkdownTokenRenderer; className?: string`

### Link

One link to a note or a web address.
**When.** Naming a note inside your own words. A note opens in the app; a web address in the browser (with `links`). **Instead.** Never an anchor of your own. To open a row's record, `link.open(record)` in its `onPress`.

```tsx
<p>See <Link to="[[Rye bread]]" from="Recipes/Index">the rye bread</Link> for the timings.</p>
```

Not drawn in Parts: it asks the app where a note lives (`open` on its card).

**Props.** `to: string; from?: string; children?: ReactNode`

### Linked

Plain text with the links in it drawn as `Link`s.
**When.** A message or a line someone wrote that may name notes. With `web`, its web addresses too.

```tsx
<Linked text="Proofs are in [[Autumn catalogue]]; the brief is at https://example.com/brief" web />
```

Not drawn in Parts: it asks the app where each note lives (`open` on its card).

**Props.** `text: string; web?: boolean`

### link

The links as calls: open a note, follow a link, find the links in text.
**When.** `link.open(record)` in a row's `onPress` opens that note in the app. `link.follow(target, { from })` follows a link as written.

```tsx
<List label="Books" rows={books.map((b) => ({ key: b.id, title: b.path.replace("Books/", ""), onPress: () => link.open(b) }))} />
```

Not drawn in Parts: it opens notes in the app (`open` on its card).

**Calls.** `to: (record: string | { id: string }) => Promise<string>; follow: (target: string, opts?: { from?: string; choose?: boolean }) => Promise<boolean>; open: (record: string | { id: string }) => Promise<boolean>; parse: (text: string) => unknown; find: (text: string) => unknown[]`

## Files and media

### Attachments

Every file on a record that a `Note` above it doesn't already show. *(level 19)*
**When.** Under `<Note id={rec.id} />`; `add` puts an Add file button under it.

```tsx
<Attachments record={rec.id} add />
```

Not drawn in Parts: it reads a vault.

**Props.** `record: string; add?: boolean | { accept?: string; camera?: boolean; multiple?: boolean; label?: ReactNode }; onRemove?: (attachment: Attachment) => unknown`

### Attachment

One file, drawn for its kind: `thumb`, `row` or `full`. *(level 19)*
**When.** A file from `useAttachments` on a screen of your own. A tap opens it in the app's viewer.

```tsx
<Attachment of={file} as="row" />
```

Not drawn in Parts: it reads a vault.

**Props.** `of: Attachment; as?: "thumb" | "row" | "full"; record?: string; among?: readonly Attachment[]; onPress?: (attachment: Attachment) => void; onRemove?: (attachment: Attachment) => unknown`

### Gallery

Pictures in a grid; a tap opens them full screen, to swipe through. *(level 19)*
**When.** A record's photos, or photos from many records.

```tsx
<Gallery of={photos} />
```

Not drawn in Parts: it reads a vault.

**Props.** `of: readonly Attachment[]; record?: string; columns?: number; onPress?: (attachment: Attachment) => void; onRemove?: (attachment: Attachment) => unknown`

### Player

A sound to play, on the app's one player. *(level 19)*
**When.** Any sound attached to a record; `transcript` shows its words.

```tsx
<Player of={clip} transcript />
```

Not drawn in Parts: it plays from a vault.

**Props.** `of: Attachment; transcript?: boolean | string; record?: string; vault?: string`

### Attach

A button that picks a file or takes a photo and attaches it. *(level 19)*
**When.** Adding photos, sounds or documents to a record; `to` a function to have the picked files yourself. The applet's card asks for `app: ["attach"]`, or the pick is refused.

```tsx
<Attach to={rec.id} accept="image/*" camera>Add photo</Attach>
```

Not drawn in Parts: it opens the picker and writes to a vault.

**Props.** `to: string | ((files: (PickedFile | { name: string; type: string; bytes: ArrayBuffer })[]) => unknown); accept?: string; camera?: boolean; multiple?: boolean; onAttached?: (attached: Attachment[]) => void; kind?: "primary" | "plain" | "quiet"; small?: boolean; disabled?: boolean; children?: ReactNode`

### useAttachments

A record's files, read again when one is added: `[files, { ready, error, reload }]`. *(level 19)*
**When.** Files on a screen of your own: pick by `kind`, then `Gallery`, `Attachment`, `Player`.

```tsx
const [files, { ready }] = useAttachments(rec.id);

<span>{ready ? files.length : "…"} files</span>
```

Not drawn in Parts: it reads a vault.

```ts
useAttachments(recordId: string | null | undefined): [Attachment[], { ready: boolean; error: unknown; reload(): Promise<void> }]
```

## Time and state

### when

Dates and times, said one way in every applet, in the person's language.
**When.** Every date and time you show. `when.short` for a row's `aside`, `when.day` for a heading, `when.ago` for how long since. A date alone (`"2026-11-21"`) is that day on this device. **Instead.** Never the browser's own date formatting (`toLocaleDateString`, `Intl`, `getHours`) or a slice of an ISO string.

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

**Calls.** `time: (t: unknown) => string; day: (t: unknown, now?: Date) => string; date: (t: unknown, now?: Date) => string; short: (t: unknown, now?: Date) => string; full: (t: unknown, now?: Date) => string; ago: (t: unknown, now?: Date) => string; stamp: (t: unknown) => string; path: (t: unknown, seconds?: boolean) => string; parse: (t: unknown) => Date | null`

### useSaved

`useState` that the app keeps on this device.
**When.** A draft, the tab it was on, the item open: anything that should be there when the applet opens again. **Instead.** Never the browser's own storage: the frame has none. What should follow the person to another device is a field on a record.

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

### useSettings

An applet's settings as state: its choices, kept in a record of their own, `Parachute/Settings/<Name>`. *(level 14)*
**When.** For how the applet works that the person chooses once (where things land, what shows): it follows them to every device, and their AI can read and change it. **Instead.** Not `useSaved` (one device only), and never a field on the applet's own record (a change there asks to allow it again, and an update writes over it).

```tsx
const [choices, save, state] = useSettings("Capture", { folder: "Inbox/" }, { explain: (v) => `Captures land in ${v.folder}.` });

<Field label="Captures land in" value={choices.folder} onChange={(folder) => void save({ ...choices, folder })} />
```

Not drawn in Parts: it reads and keeps the applet's settings record, so it needs a vault.

```ts
useSettings<T extends Record<string, unknown>>(name: string, defaults: T, opts?: SettingsOptions<T>): [T, (next: T) => Promise<void>, { ready: boolean; saved: boolean; error: unknown; reload(): Promise<void> }]
```

### useQueued

Its writes kept on this device until its vault is reached (`vault.queue`). *(level 18)*
**When.** To say in its own screen what hasn't gone yet: the app's foot line already says it for every applet. **Instead.** Not `useSaved` for a write that should reach the vault.

```tsx
const queued = useQueued();

<span>{queued.length} kept</span>
```

Not drawn in Parts: it needs a vault.

```ts
useQueued(): Queued[]
```

### settings

An applet's settings record, `Parachute/Settings/<Name>`, outside React: read it, save it. *(level 14)*
**When.** Where `useSettings` doesn't fit (a job, a load before the screen). `store: settings.vaults(key)` for an applet working through `vaults` on a picked vault. **Instead.** In a screen, `useSettings`.

```tsx
<Button onClick={() => void settings("Capture", DEFAULTS, { store: settings.vaults(key) }).save({ folder: "Ideas/" })}>Land in Ideas/</Button>
```

Not drawn in Parts: it reads and keeps the applet's settings record, so it needs a vault.

**Calls.** `vaults: (key: string) => SettingsStore`

### useTheme

The person's look as values: its colours, `scheme`, `density`, `motion`.
**When.** Rarely: when code, not CSS, needs a value (a canvas, a chart). CSS reads the same values as variables (`var(--accent)`).

```tsx
const theme = useTheme();

<p>{theme ? `This screen is ${theme.scheme}, ${theme.density}, ${theme.motion}.` : "Asking the app for the look…"}</p>
```

```ts
useTheme(): Record<string, string> | null
```

### still

Whether nothing should move now: reduced motion, an e-paper screen, a still theme. *(level 7)*
**When.** Before any motion your own code makes (a drag, `requestAnimationFrame`). CSS on the theme's times needs nothing: they are 0 then.

```tsx
<p>{still() ? "Nothing moves on this screen." : "This screen may move."}</p>
```

```ts
still(): boolean
```

### voiceNote

A recording made a note: the record is created, the sound attached, your Parachute asked for its words.
**When.** For sound you have as bytes (a Record's `onRecorded` without `note`; with `note`, Record does this itself). `create(body)` makes the record at a path of yours; it returns that record.

```tsx
<Record onRecorded={(r) => voiceNote(r, (body) => vault.createRecord({ path: `Journal/${when.path(Date.now())}`, body }))} />
```

Not drawn in Parts: it writes a record and attaches the recording, so it needs a vault.

```ts
voiceNote<R extends { id: string; updatedAt?: string | null; body_rev?: string | null }>(recording: { bytes: ArrayBuffer; type: string; duration: number; parts?: ArrayBuffer[] }, create: (body: string) => Promise<R>, opts?: { transcribe?: boolean; diarize?: boolean | "auto" }): Promise<R>
```

### useTranscripts

While a voice note waits for its words: reads again a few times, and says the line to show meanwhile.
**When.** With `voiceNote`, on the list showing the new note: `say(body)` is the waiting line (null once the words are in), `strip(body)` the text without Parachute's marker. Once its reads run out with a note still waiting, `stalled` is true: offer a quiet "Check again" that calls `again()` and reads once.

```tsx
const words = useTranscripts(notes.map((n) => n.body), load);

<List label="Notes" rows={notes.map((n) => ({ key: n.id, title: words.say(n.body) ?? words.strip(n.body) }))} />
```

Not drawn in Parts: it reads a vault again while your Parachute writes a voice note's words.

```ts
useTranscripts(bodies: readonly (string | null | undefined)[], reload: () => unknown, opts?: { every?: number; times?: number }): { say(body: string | null | undefined): string | null; strip(body: string | null | undefined): string; again(): void; stalled?: boolean }
```

## Layout

Class names that lay parts out, on the theme's spacing.

### pa-actions

Buttons side by side, wrapping when there is no room: a card's, a drawer's, a form's.

```tsx
<div className="pa-actions"><Button kind="primary">Save</Button><Button kind="quiet">Cancel</Button></div>
```

### pa-grid

Lists or cards side by side where there is room (about 280 px each), stacked on a phone. With `Page wide` for a board.

```tsx
<div className="pa-grid">
  <List label="Doing" rows={[{ key: "1", title: "Seed swap poster" }, { key: "2", title: "Fernhill shop rebrand" }]} />
  <List label="Ideas" rows={[{ key: "3", title: "Cargo bike zine" }, { key: "4", title: "Hall signage" }]} />
</div>
```

### pa-tight

For buttons your own CSS stacks with no gap (a picker's choices): on a phone each tap stays in its own button. It lays nothing out.

```tsx
<div className="pa-tight"><Button small>Mon</Button><Button small>Tue</Button></div>
```

## Plain HTML

An applet written as an HTML page is drawn in the theme all the same, and the parts' classes work there:
`<button class="pa-button pa-primary">`, `<div class="pa-card">`. In TSX, text is fine as it is (a paragraph, a
heading under the page's title); anything a part draws (a button, an input, a list, a link) is the part.

## Adding a part

A part is a promise to every applet written against it, so the kit grows slowly:

1. **Start in the applet**, on the theme's tokens; **wait for a second use** ([INVENTORY.md](INVENTORY.md)).
2. **Move it into the kit** in one change: `src/kit/` and its `pa-` rules; `PART_LEVEL` and `APP_LEVEL`;
   `reactEntry.ts`, `reactNoteEntry.ts`, `src/frame/lib.ts`; `applets/parachute.d.ts`; its catalogue entry.
3. **Run `npm run catalogue`**; `npm test` fails until it is fresh.

A newer prop is only ever added, never changed.
