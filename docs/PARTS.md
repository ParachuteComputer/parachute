# The parts

<!-- MADE FROM src/kit/catalogue.ts by `npm run catalogue`. Don't edit this page: change the catalogue (the words and examples) or applets/parachute.d.ts (the props) and run it again. src/kit/catalogue.test.tsx fails when it is stale. -->

Every part an applet draws with, from `"parachute"`: what it is, when to use it, what instead, its props and an
example. Built from these, an applet looks like the rest of Parachute, in the person's look, light and dark, on a
phone and a computer, with no CSS of its own.

- **Live:** most examples are drawn in your own look at Applets › Parts.
- **How an applet is made** (the record, the manifest, the calls `vault`, `app`, `ready`), and each part's finer
  points: [WRITE-AN-APPLET.md](WRITE-AN-APPLET.md). This page stays short enough for an AI to read in one go.
- **The look and its tokens:** [THEME.md](THEME.md). **The rules:** [DESIGN-RULES.md](DESIGN-RULES.md).
- **Level N** under a part: not in older apps; fall back, or set `"needs": N` ([Older apps](WRITE-AN-APPLET.md)).

## Find a part

- **The screen:** [`Page`](#page), [`Tabs`](#tabs), [`Drawer`](#drawer), [`Pages`](#pages)
- **Showing things:** [`List`](#list), [`Card`](#card), [`Table`](#table), [`Fields`](#fields), [`Days`](#days), [`Figure`](#figure), [`Tag`](#tag), [`Meter`](#meter), [`Row`](#row)
- **Taking words:** [`Field`](#field), [`Write`](#write), [`Search`](#search), [`Record`](#record)
- **Actions:** [`Button`](#button), [`toast`](#toast), [`Choice`](#choice), [`Said`](#said)
- **States:** [`Empty`](#empty), [`Loading`](#loading), [`Problem`](#problem)
- **Notes and links:** [`Note`](#note), [`Markdown`](#markdown), [`Link`](#link), [`Linked`](#linked), [`link`](#link-1)
- **Files and media:** [`Attachments`](#attachments), [`Attachment`](#attachment), [`Gallery`](#gallery), [`Player`](#player), [`Attach`](#attach), [`useAttachments`](#useattachments)
- **Time and state:** [`when`](#when), [`useSaved`](#usesaved), [`useSettings`](#usesettings), [`useQueued`](#usequeued), [`settings`](#settings), [`useTheme`](#usetheme), [`still`](#still), [`voiceNote`](#voicenote), [`useTranscripts`](#usetranscripts)
- **Layout:** [`pa-actions`](#pa-actions), [`pa-grid`](#pa-grid), [`pa-tight`](#pa-tight)

## The screen

### Page

The applet's screen: its title, one width and margin, a way back, pull to read again.

**When.** Start every applet with it. Give `onRefresh` your load function; `wide` for a board or a table on a computer.

**Instead.** Never a main element or a page title of your own.

```tsx
<Page title="Reading" kicker="Shelf" aside={<Button small>Sort</Button>} onRefresh={load}>
  <List label="Reading" rows={rows} />
</Page>
```

Not drawn in Parts: the Parts page is itself a Page.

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

Level 4.

### Pages

A part of a screen that scrolls on its own: a talk between a head and the line you write in.

**When.** Only for part of a screen that scrolls on its own under a head that stays: a conversation. A whole screen opening at its newest is `<Page start="last">`.

```tsx
<Pages start="last">
  {messages.map((m) => <p key={m.id}>{m.text}</p>)}
</Pages>
```

Not drawn in Parts: it fills the room its box gives it, so it needs a screen of its own.

| Prop | Type |
|---|---|
| `start?` | `"first" \| "last"` |
| `name?` | `string` |
| `handle?` | `Ref<{ toElement(el: Element): void; toEnd(): void; toStart(): void } \| null>` |
| `className?` | `string` |
| `children?` | `ReactNode` |

Level 7.

## Showing things

### List

Things of a kind, as rows under a label.

**When.** Any list: tasks, clients, books. A row has a `title`, `meta` under it, `aside` at its right, a `glyph`, a `check` box, a `badge` count, and `under` across its foot for what wants the person. With `onPress` it is a button; `go` (a ›) when it opens a page of its own, its `aside` saying what is set there. `action: { label, onPress, aria }` puts a second, quiet button at the row's end, beside its tap (a capture's Sort, while the tap opens it).

**Instead.** Never a list element of your own, nor a `Card` per row. A status is a word (`aside`, or a `Tag`), never a colour of your own.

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
| `rows[].action?` | `{ label: string; onPress: () => void; aria?: string }` |

### Card

A block that stands apart from the rows around it, with a title.

**When.** A summary, the one thing to decide, a figure that matters. Buttons in it go in a `pa-actions` row.

**Instead.** Use few: rows are a `List`, not cards; a figure that matters is a `Figure`. Side by side, in a `pa-grid`.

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

Level 3.

### Fields

A record's fields, name and value, each changed where it stands.

**When.** A record's detail or a short form: a choice, a number, a date, yes or no, a line of text. `onSave(name, value)` runs on Enter, on leaving a field, or on a pick. On failure, `toast` what went wrong and throw: the old value comes back.

**Instead.** Not for a note's body or a long answer: that is `Write`.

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

Level 3.

### Days

What happened, a day at a time: a strip of marks, weeks set apart, today marked.

**When.** A habit's last four weeks, a streak, how often something was written. Give `counts` (one number a day, today last) or `times`. With `inline` it sits in a row's `meta`.

**Instead.** It shows; it is not a control. How far along toward one goal (3 of 5 this week) is a `Meter`.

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

Level 12.

### Tag

A status as a word in a quiet box.

**When.** A record's state beside its name (Active, Paused, Done): in a row's `meta` or `aside`, or in a `Row`. `wants` marks the one that wants the person (Overdue).

**Instead.** Never a coloured pill, and never colour alone: the word says it. Something new is a row's `badge`.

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

Level 12.

### Meter

How far along, as a bar.

**When.** Progress toward one number: 3 of 5 this week, 212 of 502 pages. `label` is what a screen reader says; say the numbers in words beside it too.

**Instead.** It shows; it is not a control. A run of days is `Days`; a choice of how much is `Fields` with a number.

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

Level 12.

### Row

Things on one line, apart, wrapping when there is no room.

**When.** A line inside a `Card` or a `Drawer`: a word at each end (3 of 5 this week · a streak). `quiet`: the small quiet text, as a line under a title.

**Instead.** Never a flex box of your own. Buttons side by side are `pa-actions`; rows of things are a `List`.

```tsx
<Row><strong>The Overstory</strong><Tag>Reading</Tag></Row>
<Row quiet><span>Richard Powers</span><span>p. 212 of 502</span></Row>
```

| Prop | Type |
|---|---|
| `quiet?` | `boolean` |
| `children?` | `ReactNode` |

Level 12.

## Taking words

### Field

One line to write on, with its one action.

**When.** Adding a thing by name: a task, a book, a client. `onAction(text)` runs on the button or Enter, and the line clears itself.

**Instead.** Never a raw input. Several values at once are `Fields`; more than a line is `Write`.

```tsx
<Field label="Add a book" placeholder="A title" action="Add" onAction={(title) => toast(`Added ${title}`)} />
<Field label="Token" secret action="Save" onAction={() => toast("Saved")} />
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
| `secret?` | `boolean` |

### Write

A box to write in, and its action.

**When.** A note, a message, a longer answer. `line` makes it one line that grows; `dock` pins it at the foot of the screen, as a chat's box.

**Instead.** Never a raw textarea.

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
| `onEscape?` | `() => void` |
| `children?` | `ReactNode` |

### Search

A search box. Enter searches; emptying it searches for nothing.

**When.** Finding among more rows than fit a screen. With `live`, it searches at each pause in typing.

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

**When.** A voice note: `note(body, at)` makes the record at a path of yours (`at`: when it began), your Parachute writes the words in, and `onRecorded` gets `{ note, type, duration }`. Without `note`, `onRecorded` is required and gets the sound on Send: `{ bytes, type, duration, parts? }`.

**Instead.** Never the browser's microphone: the frame has none.

```tsx
<Write label="Say something" value={text} onChange={setText} onSend={send} send="Send">
  <Record note={(body, at) => vault.createRecord({ path: `Journal/${when.path(at)}`, body })} />
</Write>
```

Not drawn in Parts: it opens the app's recorder (`reach: [voice]` on its card).

| Prop | Type |
|---|---|
| `note?` | `(body: string, at: Date) => Promise<R>` |
| `onRecorded?` | `((r: { bytes: ArrayBuffer; type: string; duration: number; parts?: ArrayBuffer[] }) => unknown) \| ((r: { note: R; type: string; duration: number; again?: true }) => unknown)` |
| `label?` | `string` |
| `max_s?` | `number` |
| `disabled?` | `boolean` |
| `kind?` | `"primary" \| "plain" \| "quiet"` |
| `small?` | `boolean` |
| `children?` | `ReactNode` |
| `transcribe?` | `boolean` |
| `diarize?` | `boolean \| "auto"` |

## Actions

### Button

A button in the app's look.

**When.** `primary` for the one main action of a screen; plain (the default) for the rest; `quiet` for a way out. `small` inside a row or a card.

**Instead.** Never a raw button element, and never a colour of your own on one. Side by side, they go in a `pa-actions` row.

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

**When.** A setting: light or dark, how often, which view. Each option may say what it does (`says`), before and after the tap.

**Instead.** More than four, or options with long words: a `List` of rows with `check`. Never radios of your own.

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

Level 10.

### Said

The one line that says what a tap just did, under the thing tapped.

**When.** After a change that stays on the screen: a setting, a form you keep using. In ink with a tick; `then` says what follows, quieter.

**Instead.** After an action that leaves the screen or finishes a task, `toast`. While reading, `Loading`. Never a status line of your own.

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

Level 10.

## States

### Empty

What shows when there is nothing yet: a sprig and a line.

**When.** An empty list. Say what to do next, in the person's words.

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

```tsx
<Problem error={new Error("The vault didn't answer (timeout)")} onRetry={() => toast("Trying again")}>Couldn't read the shelf.</Problem>
```

| Prop | Type |
|---|---|
| `error?` | `unknown` |
| `onRetry?` | `() => unknown` |
| `action?` | `ReactNode` |
| `children?` | `ReactNode` |

## Notes and links

### Note

A record's `body` as the app's note view draws it: markdown, typed notes as their type. Not a caption (that is a `<p>`).

**When.** Showing a record's body. Give its `id` and its attached pictures are drawn; give `tags` and `fields` so a typed note draws as its type.

**Instead.** Never render markdown yourself.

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
| `linkExists?` | `(target: string) => boolean` |
| `fetchBlob?` | `(src: string) => Promise<Blob>` |
| `onView?` | `(src: string, among?: readonly string[]) => unknown` |

### Markdown

Markdown in a message or a card.

**When.** Chat (`compact`).

**Instead.** A body: `Note`.

```tsx
<Markdown compact text={"- Run:\n\n  ```sh\n  echo ok\n  ```"} />
```

| Prop | Type |
|---|---|
| `text` | `string` |
| `compact?` | `boolean` |
| `breaks?` | `boolean` |
| `copyCode?` | `boolean` |
| `path?` | `string` |
| `onLink?` | `(target: string) => void` |
| `linkExists?` | `(target: string) => boolean` |
| `renderLink?` | `MarkdownLinkRenderer` |
| `tokens?` | `readonly MarkdownToken[]` |
| `renderToken?` | `MarkdownTokenRenderer` |
| `className?` | `string` |

Level 21.

### Link

One link to a note or a web address.

**When.** Naming a note inside your own words. A note opens in the app; a web address in the browser (with `links`).

**Instead.** Never an anchor of your own. To open a row's record, `link.open(record)` in its `onPress`.

```tsx
<p>See <Link to="[[Rye bread]]" from="Recipes/Index">the rye bread</Link> for the timings.</p>
```

Not drawn in Parts: it asks the app where a note lives (`open` on its card).

| Prop | Type |
|---|---|
| `to` | `string` |
| `from?` | `string` |
| `children?` | `ReactNode` |

### Linked

Plain text with the links in it drawn as `Link`s.

**When.** A message or a line someone wrote that may name notes. With `web`, its web addresses too.

```tsx
<Linked text="Proofs are in [[Autumn catalogue]]; the brief is at https://example.com/brief" web />
```

Not drawn in Parts: it asks the app where each note lives (`open` on its card).

| Prop | Type |
|---|---|
| `text` | `string` |
| `web?` | `boolean` |

### link

The links as calls: open a note, follow a link, find the links in text.

**When.** `link.open(record)` in a row's `onPress` opens that note in the app. `link.follow(target, { from })` follows a link as written.

```tsx
<List label="Books" rows={books.map((b) => ({ key: b.id, title: b.path.replace("Books/", ""), onPress: () => link.open(b) }))} />
```

Not drawn in Parts: it opens notes in the app (`open` on its card).

| Call | Type |
|---|---|
| `to` | `(record: string \| { id: string }) => Promise<string>` |
| `follow` | `(target: string, opts?: { from?: string; choose?: boolean }) => Promise<boolean>` |
| `open` | `(record: string \| { id: string }) => Promise<boolean>` |
| `parse` | `(text: string) => unknown` |
| `find` | `(text: string) => unknown[]` |

## Files and media

### Attachments

Every file on a record that a `Note` above it doesn't already show.

**When.** Under `<Note id={rec.id} />`; `add` puts an Add file button under it.

```tsx
<Attachments record={rec.id} add />
```

Not drawn in Parts: it reads a vault.

| Prop | Type |
|---|---|
| `record` | `string` |
| `add?` | `boolean \| { accept?: string; camera?: boolean; multiple?: boolean; label?: ReactNode }` |
| `onRemove?` | `(attachment: Attachment) => unknown` |

Level 19.

### Attachment

One file, drawn for its kind: `thumb`, `row` or `full`.

**When.** A file from `useAttachments` on a screen of your own. A tap opens it in the app's viewer.

```tsx
<Attachment of={file} as="row" />
```

Not drawn in Parts: it reads a vault.

| Prop | Type |
|---|---|
| `of` | `Attachment` |
| `as?` | `"thumb" \| "row" \| "full"` |
| `record?` | `string` |
| `among?` | `readonly Attachment[]` |
| `onPress?` | `(attachment: Attachment) => void` |
| `onRemove?` | `(attachment: Attachment) => unknown` |

Level 19.

### Gallery

Pictures in a grid; a tap opens them full screen, to swipe through.

**When.** A record's photos, or photos from many records.

```tsx
<Gallery of={photos} />
```

Not drawn in Parts: it reads a vault.

| Prop | Type |
|---|---|
| `of` | `readonly Attachment[]` |
| `record?` | `string` |
| `columns?` | `number` |
| `onPress?` | `(attachment: Attachment) => void` |
| `onRemove?` | `(attachment: Attachment) => unknown` |

Level 19.

### Player

A sound to play, on the app's one player.

**When.** Any sound attached to a record; `transcript` shows its words.

```tsx
<Player of={clip} transcript />
```

Not drawn in Parts: it plays from a vault.

| Prop | Type |
|---|---|
| `of` | `Attachment` |
| `transcript?` | `boolean \| string` |
| `record?` | `string` |
| `vault?` | `string` |

Level 19.

### Attach

A button that picks a file or takes a photo and attaches it.

**When.** Adding photos, sounds or documents to a record; `to` a function to have the picked files yourself. The applet's card asks for `app: ["attach"]`, or the pick is refused.

```tsx
<Attach to={rec.id} accept="image/*" camera>Add photo</Attach>
```

Not drawn in Parts: it opens the picker and writes to a vault.

| Prop | Type |
|---|---|
| `to` | `string \| ((files: (PickedFile \| { name: string; type: string; bytes: ArrayBuffer })[]) => unknown)` |
| `accept?` | `string` |
| `camera?` | `boolean` |
| `multiple?` | `boolean` |
| `onAttached?` | `(attached: Attachment[]) => void` |
| `kind?` | `"primary" \| "plain" \| "quiet"` |
| `small?` | `boolean` |
| `disabled?` | `boolean` |
| `children?` | `ReactNode` |

Level 19.

### useAttachments

A record's files, read again when one is added: `[files, { ready, error, reload }]`.

**When.** Files on a screen of your own: pick by `kind`, then `Gallery`, `Attachment`, `Player`.

```tsx
const [files, { ready }] = useAttachments(rec.id);

<span>{ready ? files.length : "…"} files</span>
```

Not drawn in Parts: it reads a vault.

```ts
useAttachments(recordId: string | null | undefined): [Attachment[], { ready: boolean; error: unknown; reload(): Promise<void> }]
```

Level 19.

## Time and state

### when

Dates and times, said one way in every applet, in the person's language.

**When.** Every date and time you show. `when.short` for a row's `aside`, `when.day` for a heading, `when.ago` for how long since. A date alone (`"2026-11-21"`) is that day on this device.

**Instead.** Never the browser's own date formatting (`toLocaleDateString`, `Intl`, `getHours`) or a slice of an ISO string.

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

An applet's settings as state: its choices, kept in a record of their own, `Parachute/Settings/<Name>`.

**When.** For how the applet works that the person chooses once (where things land, what shows): it follows them to every device, and their AI can read and change it.

**Instead.** Not `useSaved` (one device only), and never a field on the applet's own record (a change there asks to allow it again, and an update writes over it).

```tsx
const [choices, save, state] = useSettings("Capture", { folder: "Inbox/" }, { explain: (v) => `Captures land in ${v.folder}.` });

<Field label="Captures land in" value={choices.folder} onChange={(folder) => void save({ ...choices, folder })} />
```

Not drawn in Parts: it reads and keeps the applet's settings record, so it needs a vault.

```ts
useSettings<T extends Record<string, unknown>>(name: string, defaults: T, opts?: SettingsOptions<T>): [T, (next: T) => Promise<void>, { ready: boolean; saved: boolean; error: unknown; reload(): Promise<void> }]
```

Level 14.

### useQueued

Its writes kept on this device until its vault is reached (`vault.queue`).

**When.** To say in its own screen what hasn't gone yet: the app's foot line already says it for every applet.

**Instead.** Not `useSaved` for a write that should reach the vault.

```tsx
const queued = useQueued();

<span>{queued.length} kept</span>
```

Not drawn in Parts: it needs a vault.

```ts
useQueued(): Queued[]
```

Level 18.

### settings

An applet's settings record, `Parachute/Settings/<Name>`, outside React: read it, save it.

**When.** Where `useSettings` doesn't fit (a job, a load before the screen). `store: settings.vaults(key)` for an applet working through `vaults` on a picked vault.

**Instead.** In a screen, `useSettings`.

```tsx
<Button onClick={() => void settings("Capture", DEFAULTS, { store: settings.vaults(key) }).save({ folder: "Ideas/" })}>Land in Ideas/</Button>
```

Not drawn in Parts: it reads and keeps the applet's settings record, so it needs a vault.

| Call | Type |
|---|---|
| `vaults` | `(key: string) => SettingsStore` |

Level 14.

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

Whether nothing should move now: reduced motion, an e-paper screen, a still theme.

**When.** Before any motion your own code makes (a drag, `requestAnimationFrame`). CSS on the theme's times needs nothing: they are 0 then.

```tsx
<p>{still() ? "Nothing moves on this screen." : "This screen may move."}</p>
```

```ts
still(): boolean
```

Level 7.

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

Class names that lay parts out, with no CSS of yours.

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

An applet written as an HTML page has no parts to import and is drawn in the theme all the same (a heading, a
paragraph, a link, a `<blockquote>`, a `<table>`, a bare `<button>` or `<input>`). The parts' classes work there:
`<button class="pa-button pa-primary">`, `<div class="pa-card">`, `<ul>` inside `<div class="pa-list">`.
In TSX, text is fine as it is (a paragraph, a quotation, a heading under the page's title: `<h2>`, `<h3>`); the
page's title is `Page`'s, and anything a part draws (a button, an input, a list, a link) is the part.

## Adding a part

A part is a promise to every applet written against it, so the kit grows slowly and by one path:

1. **Start in the applet**, as a small component of its own on the theme's tokens ([THEME.md](THEME.md)). Most
   things stay there.
2. **Wait for the second use**: another applet needs it, or an AI keeps redrawing it ([INVENTORY.md](INVENTORY.md)).
3. **Move it into the kit** in one change; the type check or a test fails if any of these is left out:
   - the component in `src/kit/`, on the tokens only, its `pa-` rules in `src/kit/parts.css`;
   - its name and the next level in `PART_LEVEL` (`src/applet/kits/partLevel.ts`), with `APP_LEVEL`
     (`src/applet/level.ts`) raised to it;
   - `src/applet/kits/reactEntry.ts`, `reactNoteEntry.ts` and `src/frame/lib.ts`, which hand it out;
   - its type in `applets/parachute.d.ts` (the props here come from there);
   - its entry in `src/kit/catalogue.ts` (what, when, instead, an example; `detail` for the guide's parts table),
     and its level in the guide's "Older apps".
4. **Run `npm run catalogue`.** It makes this page, the Parts applet and the guide's table again; `npm test` fails
   until they are fresh and the example follows the design rules.
5. **Move the applets onto it**, and add a rule to `src/kit/conformance.ts` if they should no longer draw their own.

A newer prop is only ever added, never changed.
