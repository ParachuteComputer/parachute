# The parts

<!-- MADE FROM src/kit/catalogue.ts by `npm run catalogue`. Don't edit this page: change the catalogue (the words and examples) or applets/parachute.d.ts (the props) and run it again. src/kit/catalogue.test.tsx fails when it is stale. -->

Every part an applet draws with, from `"parachute"`: what it is, when to use it, what instead, its props and an
example. Built from these, an applet looks like the rest of Parachute, in the person's look, light, dark and Daylight,
on a phone and a computer. How they make a whole screen (layout, type roles, five screens to start from):
[SCREENS.md](SCREENS.md). A layout of your own uses the [theme's tokens](THEME.md).

- **Live:** most examples are drawn in your own look at Applets › Parts. **How an applet is made**, and each part's
  finer points: [WRITE-AN-APPLET.md](WRITE-AN-APPLET.md). **The rules:** [DESIGN-RULES.md](DESIGN-RULES.md).
- **Level N** beside a part: not in older apps; fall back, or set `"needs": N` ([Older apps](WRITE-AN-APPLET.md)).

## Find a part

- **The screen:** [`Page`](#page), [`Tabs`](#tabs), [`Drawer`](#drawer), [`Split`](#split), [`Board`](#board), [`Section`](#section), [`Lead`](#lead), [`Pages`](#pages)
- **Showing things:** [`List`](#list), [`Card`](#card), [`Table`](#table), [`Fields`](#fields), [`Facts`](#facts), [`Days`](#days), [`Timeline`](#timeline), [`Month`](#month), [`Icon`](#icon), [`StatGrid`](#statgrid), [`Mark`](#mark), [`Figure`](#figure), [`Tag`](#tag), [`Meter`](#meter), [`Row`](#row)
- **Charts:** [`Spark`](#spark), [`Bars`](#bars), [`Ring`](#ring), [`Trend`](#trend)
- **Taking words:** [`Field`](#field), [`Write`](#write), [`Search`](#search), [`Record`](#record)
- **Actions:** [`Button`](#button), [`Switch`](#switch), [`ChipGroup`](#chipgroup), [`Choice`](#choice), [`Said`](#said)
- **States:** [`Empty`](#empty), [`Callout`](#callout), [`Loading`](#loading), [`Problem`](#problem)
- **Notes and links:** [`Note`](#note), [`Markdown`](#markdown), [`Link`](#link), [`Linked`](#linked)
- **Files and media:** [`Attachments`](#attachments), [`Attachment`](#attachment), [`Gallery`](#gallery), [`Player`](#player), [`Attach`](#attach)
- **Calls** (in the parts table of [the guide](WRITE-AN-APPLET.md)): `toast`, `link`, `useAttachments`, `when`, `num`, `useSaved`, `useSettings`, `useQueued`, `settings`, `useTheme`, `still`, `voiceNote`, `useTranscripts`
- **Layout** ([SCREENS.md](SCREENS.md)): `pa-actions`, `pa-grid`, `pa-stack`, `pa-cluster`, `pa-aside`, `pa-cols`, `pa-t`, `pa-tight`

## The screen

### Page

The applet's screen: its title, one width and margin, a way back, pull to read again.
**When.** Start every applet with it. Give `onRefresh` your load function; `wide` for a board or a table on a computer. **Instead.** Never a main element or a page title of your own.

```tsx
<Page title="Reading" kicker="Shelf" aside={<Button small>Sort</Button>} onRefresh={load}>
  <List label="Reading" rows={rows} />
</Page>
```

**Props.** `title?: ReactNode; kicker?: ReactNode; aside?: ReactNode; back?: { label: string; onPress: () => void }; onRefresh?: () => unknown; onReread?: () => unknown; wide?: boolean; scroll?: boolean; start?: "first" | "last"; className?: string; children?: ReactNode`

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

### Board

Stages of work as columns of cards: side by side on a computer, a column a screen on a phone. *(level 25)*
**When.** To do, doing, done; a pipeline; a reading list by shelf. `onMove(item, column)` lets a card move, by its Move button (a drawer of the columns) or Shift with an arrow key. A card's `onPress` opens it, in a `Drawer`. **Instead.** Things of one kind in one list are a `List`; places to switch between are `Tabs`.

```tsx
const [where, setWhere] = useState<Record<string, string>>({ rye: "todo", kale: "doing", beans: "done" });
const jobs = [{ key: "rye", title: "Order rye", meta: "From the co-op" }, { key: "kale", title: "Sow late kale", tags: ["Garden"] }, { key: "beans", title: "Save the striped beans" }];
const column = (key: string, title: string) => ({ key, title, items: jobs.filter((j) => where[j.key] === key) });

<Board label="Garden jobs" onMove={(job, to) => setWhere({ ...where, [job]: to })}
  columns={[column("todo", "To do"), column("doing", "Doing"), column("done", "Done")]} />
```

**Props.** `label: string; columns: readonly BoardColumn[]; onMove?: (itemKey: string, toColumn: string) => void`

### Section

A titled group of the screen: the level between the page's title and a list's label. *(level 24)*
**When.** To group what belongs together under a heading, with a quiet `note` and an `aside` action (Add, See all). A box inside a box is almost always a Section instead. **Instead.** Not a `Card` round every group: cards are for things that stand apart.

```tsx
<Section title="This week" note="3 of 5 days" aside={<Button small kind="quiet" icon="plus">Add</Button>}>
  <List rows={[{ key: "1", title: "Stretch", check: true, done: true }, { key: "2", title: "Walk", check: false }]} />
</Section>
```

**Props.** `title: ReactNode; note?: ReactNode; aside?: ReactNode; display?: boolean; children?: ReactNode`

### Lead

The one thing this screen is about, first: a figure in the display face, its name, a line and its action. *(level 24)*
**When.** At the top of a dashboard or a tracker, once. `value` the figure or word, `kicker` over the title, `note` under, `actions` its buttons, `media` beside it (a `Ring`); `tone` for a status; `plain` for no box. **Instead.** Several figures side by side are a `StatGrid`; one figure inside a card is a `Figure`.

```tsx
<Lead kicker="December" title="Spent so far" value="$1,204" note="$296 left of $1,500, with 12 days to go."
  actions={<Button kind="primary" icon="plus">Add a spend</Button>} />
```

**Props.** `kicker?: ReactNode; title: ReactNode; value?: ReactNode; note?: ReactNode; tone?: Tone; media?: ReactNode; actions?: ReactNode; plain?: boolean`

### Pages

A part of a screen that scrolls on its own: a talk between a head and the line you write in. *(level 7)*
**When.** Only for part of a screen that scrolls on its own under a head that stays: a conversation. A whole screen opening at its newest is `<Page start="last">`.

```tsx
<Pages start="last">
  {messages.map((m) => <p key={m.id}>{m.text}</p>)}
</Pages>
```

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

**Props.** `label?: ReactNode; hideLabel?: boolean; rows: readonly Row[]; more?: { label: string; onPress: () => void; busy?: boolean }; rows[].key?: string; rows[].title: ReactNode; rows[].meta?: ReactNode; rows[].aside?: ReactNode; rows[].glyph?: string; rows[].icon?: IconName; rows[].check?: boolean; rows[].onPress?: () => void; rows[].badge?: ReactNode; rows[].strong?: boolean; rows[].current?: boolean; rows[].under?: ReactNode; rows[].label?: string; rows[].data?: Record<string, string>; rows[].go?: boolean; rows[].action?: { label: string; onPress: () => void; aria?: string }; rows[].done?: boolean`

### Card

A block that stands apart from the rows around it, with a title.
**When.** A summary, the one thing to decide, a figure that matters. Buttons in it go in a `pa-actions` row. **Instead.** Use few: rows are a `List`, not cards; a figure that matters is a `Figure`. Side by side, in a `pa-grid`.

```tsx
<Card title="Seed order">
  <p>Rye, late kale, the striped beans from last year.</p>
  <div className="pa-actions"><Button small kind="primary">Send it</Button><Button small>Later</Button></div>
</Card>
```

**Props.** `title?: ReactNode; children?: ReactNode; kicker?: ReactNode; aside?: ReactNode; footer?: ReactNode; media?: { of: Attachment } | { src: string; alt: string; width: number; height: number }; level?: "sunken" | "flat" | "raised"; tone?: Tone; onPress?: () => void`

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

### Facts

A record's facts to read: label over value, one to three across. *(level 24)*
**When.** A record's detail when it is read, not changed: an author, a due date, a total. `icon` beside a label. **Instead.** To change them, `Fields`; things of a kind, a `List`.

```tsx
<Facts items={[
  { label: "Author", value: "Richard Powers" },
  { label: "Started", value: "Nov 12", icon: "calendar" },
  { label: "Pages", value: "212 of 502" },
  { label: "Shelf", value: "Reading" },
]} />
```

**Props.** `items: readonly { label: ReactNode; value: ReactNode; icon?: IconName }[]; columns?: 1 | 2 | 3`

### Days

What happened, a day at a time: a tile a day in weeks under M T W T F S S, deeper for a busier day, today marked.
**When.** A habit's last four weeks, how often something was written. Give `counts` (one number a day, today last) or `times`. With `inline` it sits in a row's `meta`. **Instead.** It shows; it is not a control. How far along toward one goal (3 of 5 this week) is a `Meter`.

```tsx
<Days counts={[1, 0, 1, 2, 0, 1, 3, 2, 1, 0, 1, 2, 0, 1, 1, 2, 0, 1, 3, 1, 2, 1, 0, 1, 2, 1, 3, 2]} label="Stretching, last 4 weeks" />
```

**Props.** `counts?: readonly number[]; times?: readonly (string | number | null | undefined)[]; days?: number; label?: string; inline?: boolean; tone?: Tone`

### Timeline

What happened, in order, under a heading a day, on a line with a mark per item. *(level 25)*
**When.** A record's history, a log, a journal: an item is `{ key, at, title, meta?, icon?, tone?, body?, onPress? }`, given newest first (or oldest). Its time is written beside its title. **Instead.** Rows to pick from are a `List`; a count a day is `Days` or `Month`.

```tsx
const hour = 3_600_000;

<Timeline label="The garden this week" items={[
  { key: "3", at: Date.now() - 2 * hour, title: "Watered the beds", icon: "droplet" },
  { key: "2", at: Date.now() - 26 * hour, title: "Frost overnight", meta: "Covered the kale", icon: "snowflake", tone: "warning" },
  { key: "1", at: Date.now() - 30 * hour, title: "Planted the garlic", body: "Two rows along the fence." },
]} />
```

**Props.** `label: string; items: readonly TimelineItem[]`

### Month

A month's days as a grid: a count a day as a dot and a figure, today outlined, a day to pick. *(level 25)*
**When.** Plans ahead, a habit's month, bookings. `onSelect(day)` picks a day (walked with the arrow keys too); `onMonth(month)` adds previous and next. **Instead.** The last few weeks at a glance, not to pick from, are `Days`.

```tsx
const [day, setDay] = useState(when.ymd());
const [month, setMonth] = useState(day.slice(0, 7));

<Month label="Workouts" month={month} onMonth={setMonth} selected={day} onSelect={setDay}
  counts={{ [when.ymd(Date.now() - 2 * 86_400_000)]: 2, [when.ymd()]: 1 }} />
```

**Props.** `month: string; counts?: Readonly<Record<string, number>>; marks?: Readonly<Record<string, Tone>>; selected?: string; onSelect?: (day: string) => void; onMonth?: (month: string) => void; label: string; tone?: Tone`

### Icon

A small line drawing from the app's own set: actions (plus, search, trash) and things by domain (wallet, droplet, plane, sun, book, briefcase). *(level 23)*
**When.** Mostly through a part's `icon` (`Button`, a `List` row, `Tabs`, `Empty`, `StatGrid`, `ChipGroup`, `Mark`). Alone, give `label`: what a screen reader says. **Instead.** Never an icon font or package of your own, nor an emoji for an action.

```tsx
<div className="pa-actions">
  <Icon name="sparkles" size={18} />
  <Icon name="folder-open" size={18} />
  <Icon name="calendar" size={18} />
  <Icon name="flame" size={18} />
  <Icon name="wallet" size={18} />
  <Icon name="footprints" size={18} />
  <Icon name="plane" size={18} />
  <Icon name="star-filled" size={18} />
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

**Props.** `label: ReactNode; value: ReactNode; note?: ReactNode; plain?: boolean`

### Tag

A status as a word in a small tinted box. *(level 12)*
**When.** A record's state beside its name (Active, Paused, Overdue). `tone` tints it; `wants` marks the one that wants the person. **Instead.** Never colour alone: the word says it. Something new is a row's `badge`.

```tsx
<div className="pa-actions">
  <Tag tone="success">Active</Tag>
  <Tag tone="warning">Pending</Tag>
  <Tag tone="danger">Blocked</Tag>
  <Tag wants>Overdue</Tag>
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

**Props.** `value: number; of: number; label: string; tone?: Tone; limit?: number; over?: boolean`

### Row

Things on one line, apart, wrapping when there is no room. *(level 12)*
**When.** A line inside a `Card` or a `Drawer`: a word at each end (3 of 5 this week · a streak). `quiet`: small quiet text. **Instead.** Buttons side by side are `pa-actions`; rows of things are a `List`; a list beside its record is a `Split`.

```tsx
<Row><strong>The Overstory</strong><Tag tone="accent">Reading</Tag></Row>
<Row quiet><span>Richard Powers</span><span>p. 212 of 502</span></Row>
```

**Props.** `quiet?: boolean; children?: ReactNode`

## Charts

### Spark

A line of values, small: in a row, a stat or a sentence. The last one is dotted. *(level 24)*
**When.** How something went lately, beside its figure. `label` says the finding in words ("Mood, two weeks: rising"). **Instead.** Values you compare one by one are `Bars`.

```tsx
<Row><span>Sleep, 14 nights</span><Spark values={[6.5, 7, 6, 7.5, 8, 7, 6.5, 7, 8, 8.5, 7.5, 8, 7, 8]} label="Sleep, 14 nights: up from 6.5 to 8 hours" /></Row>
```

**Props.** `values: readonly number[]; label: string; tone?: Tone`

### Bars

A few values as bars, each named and with its figure: down for a week, `across` for named things. *(level 24)*
**When.** Spending by category, hours by day. `format` writes each figure, `target` a dashed line through them all, a bar's `limit` hatches what is past it. `label` says the finding. **Instead.** One value toward a goal is a `Meter` or a `Ring`; a run of days is `Days`.

```tsx
<Bars across label="December by category: groceries over its budget" format={(n) => num.money(n, "USD")} table items={[
  { label: "Groceries", value: 412, limit: 380 },
  { label: "Transport", value: 96, limit: 150 },
  { label: "Eating out", value: 140, limit: 200 },
]} />
```

**Props.** `items: readonly BarItem[]; label: string; max?: number; format?: (n: number) => string; across?: boolean; table?: boolean; target?: { value: number; label: string }`

### Ring

How far along as a ring, with a figure or a word in its middle. *(level 24)*
**When.** One goal for today (5 of 8 glasses, 3 of 5 habits), often as a `Lead`'s `media`. `label` is what a screen reader says. **Instead.** Several goals in a list, a `Meter` each.

```tsx
<Ring value={5} of={8} label="Water today: 5 of 8 glasses"><span className="pa-t-head">5</span><span className="pa-t-label">of 8</span></Ring>
```

**Props.** `value: number; of: number; label: string; tone?: Tone; children?: ReactNode`

### Trend

Up to four lines over time, each its own dash and end mark, named at its end. *(level 25)*
**When.** How a few things went over weeks or months: sleep against a goal, this year against last. `label` says the finding; `target` a dashed line across; `area` shades under each line. **Instead.** One line beside a figure is a `Spark`; values compared one by one are `Bars`.

```tsx
<Trend label="Sleep is up to 7.5 hours, near the goal; last week was flat" table format={(n) => `${n} h`}
  target={{ value: 8, label: "Goal: 8 hours" }} series={[
  { name: "This week", points: [{ x: "Mon", y: 6.5 }, { x: "Tue", y: 7 }, { x: "Wed", y: 6 }, { x: "Thu", y: 7.5 }, { x: "Fri", y: 7.5 }] },
  { name: "Last week", points: [{ x: "Mon", y: 6 }, { x: "Tue", y: 6.5 }, { x: "Wed", y: 6 }, { x: "Thu", y: 6.5 }, { x: "Fri", y: 6 }] },
]} />
```

**Props.** `series: readonly TrendSeries[]; label: string; area?: boolean; format?: (n: number) => string; formatX?: (x: string | number) => string; table?: boolean; target?: { value: number; label: string }; order?: readonly string[]`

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

**Props.** `label: string; options: readonly ChipOption<T>[]; value: T | readonly T[]; onChange: ((value: T) => void) | ((value: T[]) => void); multiple?: false | true; wrap?: boolean; labelled?: boolean`

### Choice

One of two to seven, side by side, with a line under it saying what the chosen one does. *(level 10)*
**When.** A setting: light or dark, how often, which view. Each option may say what it does (`says`), before and after the tap. **Instead.** More than seven, or options with long words: a `List` of rows with `check`. Never radios of your own.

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
**When.** An empty list or a first run: what this will become (`title`), how, and the one `action` that starts it, in the person's words.

```tsx
<Empty icon="book-open" title="Your shelf" action={{ label: "Add a book", onPress: () => {} }}>Books you are reading, want to read and have read. Or ask your AI.</Empty>
```

**Props.** `icon?: IconName; title?: ReactNode; action?: { label: string; onPress: () => void }; children?: ReactNode`

### Callout

Something to know or to do, in the flow of the page: a tint, an edge, an icon and one action. *(level 24)*
**When.** What is late, what changed, what to do first. `tone` says what kind (`info`, `warning`, `danger`, `success`, `accent`); `title`, its words, one `action`. **Instead.** A read that failed is a `Problem`; what a tap just did is `Said`; a passing word, `toast`.

```tsx
<Callout tone="warning" title="Two bills are late" action={{ label: "See them", onPress: () => {} }}>The phone and the water bill were due on Friday.</Callout>
```

**Props.** `tone?: Tone; icon?: IconName; title?: ReactNode; action?: { label: string; onPress: () => void }; children?: ReactNode`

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

**Props.** `to: string; from?: string; children?: ReactNode`

### Linked

Plain text with the links in it drawn as `Link`s.
**When.** A message or a line someone wrote that may name notes. With `web`, its web addresses too.

```tsx
<Linked text="Proofs are in [[Autumn catalogue]]; the brief is at https://example.com/brief" web />
```

**Props.** `text: string; web?: boolean`

## Files and media

### Attachments

Every file on a record that a `Note` above it doesn't already show. *(level 19)*
**When.** Under `<Note id={rec.id} />`; `add` puts an Add file button under it.

```tsx
<Attachments record={rec.id} add />
```

**Props.** `record: string; add?: boolean | { accept?: string; camera?: boolean; multiple?: boolean; label?: ReactNode }; onRemove?: (attachment: Attachment) => unknown`

### Attachment

One file, drawn for its kind: `thumb`, `row` or `full`. *(level 19)*
**When.** A file from `useAttachments` on a screen of your own. A tap opens it in the app's viewer.

```tsx
<Attachment of={file} as="row" />
```

**Props.** `of: Attachment; as?: "thumb" | "row" | "full"; record?: string; among?: readonly Attachment[]; onPress?: (attachment: Attachment) => void; onRemove?: (attachment: Attachment) => unknown`

### Gallery

Pictures in a grid; a tap opens them full screen, to swipe through. *(level 19)*
**When.** A record's photos, or photos from many records.

```tsx
<Gallery of={photos} />
```

**Props.** `of: readonly Attachment[]; record?: string; columns?: number; onPress?: (attachment: Attachment) => void; onRemove?: (attachment: Attachment) => unknown`

### Player

A sound to play, on the app's one player. *(level 19)*
**When.** Any sound attached to a record; `transcript` shows its words.

```tsx
<Player of={clip} transcript />
```

**Props.** `of: Attachment; transcript?: boolean | string; record?: string; vault?: string`

### Attach

A button that picks a file or takes a photo and attaches it. *(level 19)*
**When.** Adding photos, sounds or documents to a record; `to` a function to have the picked files yourself. The applet's card asks for `app: ["attach"]`, or the pick is refused.

```tsx
<Attach to={rec.id} accept="image/*" camera>Add photo</Attach>
```

**Props.** `to: string | ((files: (PickedFile | { name: string; type: string; bytes: ArrayBuffer })[]) => unknown); accept?: string; camera?: boolean; multiple?: boolean; onAttached?: (attached: Attachment[]) => void; kind?: "primary" | "plain" | "quiet"; small?: boolean; disabled?: boolean; children?: ReactNode`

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
