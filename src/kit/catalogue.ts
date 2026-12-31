// The parts catalogue: every part the kit gives an applet, said once. For each: what it is, when to use it, what to use
// instead, and a small example that the app really draws. Everything that lists the parts is made from this file
// (scripts/catalogue.ts): docs/PARTS.md, which the docs site and an AI read as markdown, and applets/parts.tsx,
// the Parts applet the app shows at Applets › Parts for building applets. The props come from applets/parachute.d.ts,
// so a prop is never written twice. catalogue.test.tsx fails when a part of the kit (PART_NAMES) is missing here, when
// either file is stale, when an example doesn't type-check against the kit's types, or when one goes around the kit.
//
// To add a part to the kit: docs/PARTS.md, "Adding a part".
import type { PartName } from "../applet/kits/modules.ts";

export const GROUPS = ["The screen", "Showing things", "Charts", "Taking words", "Actions", "States", "Notes and links", "Files and media", "Time and state"] as const;
export type Group = (typeof GROUPS)[number];

export type Entry = {
  name: PartName;
  group: Group;
  /** What it is, in one line. */
  what: string;
  /** When to reach for it. */
  use: string;
  /** What it is not for, and what to use then. */
  instead?: string;
  /** The finer points, in full: every prop's meaning, the edge cases, the level a prop came in. The applet guide's parts
   *  table (docs/WRITE-AN-APPLET.md) is made from these; without one it says `what`. */
  detail?: string;
  /** Statements before the example's JSX: its state and made-up data. */
  setup?: string;
  /** The example: JSX, as an applet writes it. Drawn live in the Parts applet unless `live` is false. */
  code: string;
  /** false: shown as code only, because drawing it needs a vault, the microphone or the whole screen. */
  live?: false;
  /** With `live: false`: why it isn't drawn. */
  why?: string;
  /** With `live: false`: declarations for the names its example uses and doesn't define (its records, its state), so
   *  the example is type-checked against the kit's types like the live ones. Never shown. */
  given?: string;
};

export const CATALOGUE: readonly Entry[] = [
  // ── the screen ──
  { name: "Page", group: "The screen", live: false, given: `const load = () => {}; const rows = [{ title: "The Overstory" }];`, why: "the Parts page is itself a Page",
    what: "The applet's screen: its title, one width and margin, a way back, pull to read again.",
    use: "Start every applet with it. Give `onRefresh` your load function; `wide` for a board or a table on a computer.",
    instead: "Never a main element or a page title of your own.",
    detail: "The applet's screen: a column that scrolls, as any phone app's ([LOOK.md](LOOK.md)); one width and margin for every applet (`--measure`: 760 px), its title in the display serif on the type scale (a small `kicker` above, `aside` at its right, `back: { label, onPress }` a way back above it: the older way; a screen of your own uses `onBack`, which the app's bar names, and Parachute's own Vault has no `back` since 12-01), with `onRefresh` pull down at the top to read again on a touch screen, press the small Refresh button with a mouse, or R on a keyboard, or Refresh in the applet's menu (not while typing or under a sheet; an applet that takes R for itself keeps it). The page is drawn at once from what it read before, and `onRefresh` runs again by itself when the vault's answer differs (`onFresh`), when the app comes back after 10 seconds or more away, and when it is back online; give `onReread` for those when a page with words being written in it should do less unasked. Offline, while it shows what the app kept of the vault, one quiet line above it says so and from when (*Offline · as of 10:42 AM*: `reach`). `wide` lets it grow to 1240 px on a computer, for a board or a table; put what sits side by side in a `<div className=\"pa-grid\">`. `start=\"first\"` opens it at its top each time it is shown (a home), `start=\"last\"` at its foot (the newest). `scroll` is kept for applets written when places turned like pages (level 7, 11-22 to 11-23); every page scrolls now.",
    code: `<Page title="Reading" kicker="Shelf" aside={<Button small>Sort</Button>} onRefresh={load}>
  <List label="Reading" rows={rows} />
</Page>` },
  { name: "Tabs", group: "The screen",
    what: "Places to switch between in one screen. The one shown is marked.",
    use: "A few views of the same things (Open, Done; Want, Reading, Finished). More than fit scroll sideways.",
    instead: "Not for filters that combine (a `ChipGroup`), and not for navigation between applets.",
    setup: `const [tab, setTab] = useState("reading");`,
    detail: "Places to switch between in one screen (Inbox, Later, Sent): `tabs` is `[{ key, label, count?, icon? }]`, the one shown is marked.",
    code: `<Tabs label="Shelves" current={tab} onChange={setTab}
  tabs={[{ key: "reading", label: "Reading", icon: "book-open", count: 2 }, { key: "want", label: "Want" }, { key: "read", label: "Read" }]} />` },
  { name: "Drawer", group: "The screen",
    what: "A panel that rises from the foot of the screen over the page.",
    use: "A record's detail, a short form or a choice, opened from a row. It follows the finger and gives focus back.",
    instead: "Not a second screen: a long form or a reading view is a screen of its own (hold `onBack`).",
    setup: `const [open, setOpen] = useState(false);`,
    detail: "A panel that rises from the foot of the screen over the page (level 4): a choice, a short form, a record's detail. Show it with `open`; `onClose` is asked to put it away (dragged down by its grip, or anywhere while its content fits; a tap outside; Escape; or your own button). It follows the finger; focus goes into it and back. In a page drawn at its content's height (one with embeds) it opens in place instead.",
    code: `<Button onClick={() => setOpen(true)}>Open the drawer</Button>
<Drawer open={open} onClose={() => setOpen(false)} title="The Overstory">
  <p>Richard Powers. Page 212 of 502.</p>
  <div className="pa-actions">
    <Button kind="primary" onClick={() => setOpen(false)}>Finished</Button>
    <Button kind="quiet" onClick={() => setOpen(false)}>Close</Button>
  </div>
</Drawer>` },
  { name: "Split", group: "The screen",
    what: "A list and the record open from it: side by side on a computer, one at a time with a way back on a phone.",
    use: "A mailbox, a vault, clients: anything picked from a list and read beside it, in `<Page wide>`. `open` when a record is open; `onBack` closes it on a phone.",
    instead: "One column is a `Page`; a short detail over the page is a `Drawer`.",
    setup: `const [picked, setPicked] = useState<string | null>("1");`,
    detail: "A list and the record open from it (level 23): `list` beside `detail` from 960px wide (`ratio=\"even\"` halves them), one at a time below it, `open` saying which; `onBack` (`backLabel`) closes the record on a phone, and `empty` fills the right side on a computer when none is open.",
    code: `<Split open={!!picked} onBack={() => setPicked(null)} empty={<Empty icon="file-text">Pick a note.</Empty>}
  list={<List label="Notes" rows={[{ key: "1", title: "Garden plan", current: picked === "1", onPress: () => setPicked("1") }]} />}
  detail={<Card title="Garden plan"><p>Plant rye and late kale.</p></Card>} />` },
  { name: "Board", group: "The screen",
    what: "Stages of work as columns of cards: side by side on a computer, a column a screen on a phone.",
    use: "To do, doing, done; a pipeline; a reading list by shelf. `onMove(item, column)` lets a card move, by its Move button (a drawer of the columns) or Shift with an arrow key. A card's `onPress` opens it, in a `Drawer`.",
    instead: "Things of one kind in one list are a `List`; places to switch between are `Tabs`.",
    setup: `const [where, setWhere] = useState<Record<string, string>>({ rye: "todo", kale: "doing", beans: "done" });
const jobs = [{ key: "rye", title: "Order rye", meta: "From the co-op" }, { key: "kale", title: "Sow late kale", tags: ["Garden"] }, { key: "beans", title: "Save the striped beans" }];
const column = (key: string, title: string) => ({ key, title, items: jobs.filter((j) => where[j.key] === key) });`,
    detail: "Columns of cards (level 25): `columns` is `[{ key, title, tone?, items }]`, a card `{ key, title, meta?, tags?, tone?, onPress? }` (`tags` words, each drawn as a `Tag`; `tone` an edge at the card's start, said in its words too; `onPress` makes the whole card one button, named by its title). A column has no box: its title over a rule in its `tone`'s colour. Side by side from 960px (with `Page wide`); on a phone each column is 84% of the screen and snaps as it scrolls, and the edge fades where there are more columns to the side. With `onMove(itemKey, toColumn)` each card has a Move button that opens a `Drawer` of the columns, and Shift with the left or right arrow moves the focused card one column over; the card keeps the focus and a screen reader hears where it went. No drag in this version. A card's Move button is named \"Move <title>\", and a column in its drawer reads with its count. An empty column says so. Daylight: ink rules under the column titles, a 1.5px ink line round each card.",
    code: `<Board label="Garden jobs" onMove={(job, to) => setWhere({ ...where, [job]: to })}
  columns={[column("todo", "To do"), column("doing", "Doing"), column("done", "Done")]} />` },
  { name: "Section", group: "The screen",
    what: "A titled group of the screen: the level between the page's title and a list's label.",
    use: "To group what belongs together under a heading, with a quiet `note` and an `aside` action (Add, See all). A box inside a box is almost always a Section instead.",
    instead: "Not a `Card` round every group: cards are for things that stand apart.",
    detail: "A titled group (level 24): `title` an <h2> at the head size (`display`: the display face), `note` a quiet line under it, `aside` an action or a count at its right, then its children.",
    code: `<Section title="This week" note="3 of 5 days" aside={<Button small kind="quiet" icon="plus">Add</Button>}>
  <List rows={[{ key: "1", title: "Stretch", check: true, done: true }, { key: "2", title: "Walk", check: false }]} />
</Section>` },
  { name: "Lead", group: "The screen",
    what: "The one thing this screen is about, first: a figure in the display face, its name, a line and its action.",
    use: "At the top of a dashboard or a tracker, once. `value` the figure or word, `kicker` over the title, `note` under, `actions` its buttons, `media` beside it (a `Ring`); `tone` for a status; `plain` for no box.",
    instead: "Several figures side by side are a `StatGrid`; one figure inside a card is a `Figure`.",
    detail: "The screen's focal block (level 24): `title`, `value` in the display face at the display size, `kicker`, `note`, `actions` (Buttons), `media` beside the kicker, title and figure, close to them, on a phone too (a `Ring` is smaller there; the note and actions run under both), on the accent's tint or a `tone`'s (`success`, `warning`…); paper with a 2px rule in Daylight. Level 25: `plain` puts it on the page with no surface, a rule under it (a `tone` is then an edge at its start), so every screen needn't open on a tinted card. One per screen.",
    code: `<Lead kicker="December" title="Spent so far" value="$1,204" note="$296 left of $1,500, with 12 days to go."
  actions={<Button kind="primary" icon="plus">Add a spend</Button>} />` },
  { name: "Pages", group: "The screen", live: false, given: `const messages = [{ id: "1", text: "Hello" }];`, why: "it fills the room its box gives it, so it needs a screen of its own",
    what: "A part of a screen that scrolls on its own: a talk between a head and the line you write in.",
    use: "Only for part of a screen that scrolls on its own under a head that stays: a conversation. A whole screen opening at its newest is `<Page start=\"last\">`.",
    detail: "A part of a screen that scrolls on its own, filling the room its box gives it (a talk between a head and the line you write in). `start=\"last\"` opens at its foot (the newest) and stays there as more comes in while you are at the foot; scrolled up, a new line doesn't move you. `handle` (a ref) gives `toElement(el)`, `toEnd()` and `toStart()`. `name` is no longer drawn. Level 7: on an older app fall back to a box that scrolls (`const Talk = Pages ?? Scroller`).",
    code: `<Pages start="last">
  {messages.map((m) => <p key={m.id}>{m.text}</p>)}
</Pages>` },

  // ── showing things ──
  { name: "List", group: "Showing things",
    what: "Things of a kind, as rows under a label.",
    use: "Any list: tasks, clients, books. A row has a `title`, `meta` under it, `aside` at its right, an `icon` or `glyph`, a `check` box, a `badge` count, `under` for what wants the person. `onPress` makes it a button, `go` adds a ›, `action` a second quiet button.",
    instead: "Never a list element of your own, nor a `Card` per row. A status is a word (`aside`, or a `Tag`).",
    detail: "Rows under a label. A row is `{ key?, title, meta?, aside?, icon?, glyph?, check?, done?, go?, onPress?, badge?, strong?, current?, under?, label?, data?, action? }`: `meta` a line under the title, `aside` a word at the right (a date, a count), `icon` (level 23) or `glyph` (one character) a mark at the left, `check` a box to tick there (`true` ticked, `false` empty), `badge` a small count after the title, `strong` bold (what is new), `current` the row open now, `under` words across its foot in the colour of what to do next (`under: \"Late\"`), `go` a › for a row that opens a page of its own, `action: { label, onPress, aria }` a second, quiet button at its end, `done` struck through and quiet (level 24), `label` what a screen reader says. A long list costs little; `more: { label, onPress }` asks for the next page; `hideLabel` says the label to a screen reader only.",
    code: `<List label="Reading · 2" rows={[
  { key: "1", title: "The Overstory", meta: "Richard Powers", aside: "p. 212", icon: "book-open", onPress: () => {} },
  { key: "2", title: "Braiding Sweetgrass", meta: "Robin Wall Kimmerer", badge: 3, strong: true, onPress: () => {} },
  { key: "3", title: "Return the library copy", check: false, under: "Late", onPress: () => {} },
]} />` },
  { name: "Card", group: "Showing things",
    what: "A block that stands apart from the rows around it, with a title.",
    use: "A summary, the one thing to decide, a figure that matters. Buttons in it go in a `pa-actions` row.",
    instead: "Use few: rows are a `List`, not cards; a figure that matters is a `Figure`. Side by side, in a `pa-grid`.",
    detail: "A block that stands apart, with a title: a summary, one thing's detail, a choice to make. Buttons in it go in a `<div className=\"pa-actions\">`. Rows of things are a `List`, not cards. Level 24 adds `kicker` over the title, `aside` at its right, `footer` under the rest, `media` a cover (`{ of: attachment }`, or `{ src, alt, width, height }` for a `data:` or `blob:` picture), `level` (`raised`, the default; `flat`; `sunken`), `tone` (an edge: say the status in words too) and `onPress`, which makes the whole card one button with a ›: a tile in a `pa-grid`. Never a card in a card.",
    code: `<Card title="Seed order">
  <p>Rye, late kale, the striped beans from last year.</p>
  <div className="pa-actions"><Button small kind="primary">Send it</Button><Button small>Later</Button></div>
</Card>` },
  { name: "Table", group: "Showing things",
    what: "Records as rows and columns. The first column stays in view; a header can sort.",
    use: "When the columns are the point: orders with a total and a date, figures to compare.",
    instead: "On a phone a `List` reads better for anything with fewer than three columns.",
    detail: "Records as rows and columns (level 3). `columns` is `[{ key, label, align?, width?, sortable? }]`, a row `{ key, cells: { [column key]: text }, onPress?, current?, label? }`; the first column stays in view as the rest scroll across, a header's tap calls `onSort(key)` (show it with `sort: { by, dir }`), `groups: [{ key, label, count?, rows }]` draws headings, and `more` reads the next page by itself as the foot comes near. A row off screen isn't drawn.",
    code: `<Table label="Orders" columns={[{ key: "customer", label: "Customer" }, { key: "placed", label: "Placed" }, { key: "total", label: "Total", align: "end" }]}
  rows={[
    { key: "1041", cells: { customer: "June Halloran", placed: "Nov 29", total: "64.50" }, onPress: () => {} },
    { key: "1040", cells: { customer: "Chidi Abara", placed: "Nov 28", total: "18.00" }, onPress: () => {} },
  ]} />` },
  { name: "Fields", group: "Showing things",
    what: "A record's fields, name and value, each changed where it stands.",
    use: "A record's detail or a short form: a choice, a number, a date, yes or no, a line of text. `onSave(name, value)` runs on Enter, on leaving a field, or on a pick. On failure, `toast` what went wrong and throw: the old value comes back.",
    instead: "Not for a note's body or a long answer: that is `Write`.",
    detail: "A record's fields, name and value (level 3). A field is `{ name, label?, kind?, choices?, value, readOnly? }`, `kind` one of `text`, `number`, `yesno`, `choice`, `date`, `list`, `long`; with `onSave(name, value)` each is changed where it stands (a choice, a box for yes or no, a number, a date) and saved on Enter, on leaving it or on the pick, the value typed back by its kind (`\"\"` is `null`).",
    code: `<Fields label="This book" onSave={() => {}} fields={[
  { name: "status", kind: "choice", choices: ["want", "reading", "finished"], value: "reading" },
  { name: "pages", kind: "number", value: 502 },
  { name: "lent", label: "Lent out", kind: "yesno", value: false },
]} />` },
  { name: "Facts", group: "Showing things",
    what: "A record's facts to read: label over value, one to three across.",
    use: "A record's detail when it is read, not changed: an author, a due date, a total. `icon` beside a label.",
    instead: "To change them, `Fields`; things of a kind, a `List`.",
    detail: "A record's facts (level 24): `items` is `[{ label, value, icon? }]`, a <dl>; `columns` 1, 2 (from 640px, the default) or 3. An empty value is a dash.",
    code: `<Facts items={[
  { label: "Author", value: "Richard Powers" },
  { label: "Started", value: "Nov 12", icon: "calendar" },
  { label: "Pages", value: "212 of 502" },
  { label: "Shelf", value: "Reading" },
]} />` },
  { name: "Days", group: "Showing things",
    what: "What happened, a day at a time: a tile a day in weeks under M T W T F S S, deeper for a busier day, today marked.",
    use: "A habit's last four weeks, how often something was written. Give `counts` (one number a day, today last) or `times`. With `inline` it sits in a row's `meta`.",
    instead: "It shows; it is not a control. How far along toward one goal (3 of 5 this week) is a `Meter`.",
    detail: "What changed, a day at a time: a tile a day in weeks under M T W T F S S, deeper in the accent for a busier day, today outlined. Give `times` (ISO times, counted by day) or `counts` (one number a day, oldest first, today last). `days` defaults to 28; `inline` draws a small strip inside a line (a row, a link). Level 25: `tone` draws the ramp in a status's colour, or `neutral`'s muted ink, so a screen needn't be all accent.",
    code: `<Days counts={[1, 0, 1, 2, 0, 1, 3, 2, 1, 0, 1, 2, 0, 1, 1, 2, 0, 1, 3, 1, 2, 1, 0, 1, 2, 1, 3, 2]} label="Stretching, last 4 weeks" />` },
  { name: "Timeline", group: "Showing things",
    what: "What happened, in order, under a heading a day, on a line with a mark per item.",
    use: "A record's history, a log, a journal: an item is `{ key, at, title, meta?, icon?, tone?, body?, onPress? }`, given newest first (or oldest). Its time is written beside its title.",
    instead: "Rows to pick from are a `List`; a count a day is `Days` or `Month`.",
    setup: `const hour = 3_600_000;`,
    detail: "A history (level 25): the items in the order given, under a heading a day (`when.day`: Today, Yesterday, a date), each with its time (none for a date alone), its `meta` and `body` under its title, and a mark on the line: its `icon`, or a dot, in its `tone` (say the status in its words too). `onPress` makes the whole item one button. In Daylight the marks are ink outlines on paper.",
    code: `<Timeline label="The garden this week" items={[
  { key: "3", at: Date.now() - 2 * hour, title: "Watered the beds", icon: "droplet" },
  { key: "2", at: Date.now() - 26 * hour, title: "Frost overnight", meta: "Covered the kale", icon: "snowflake", tone: "warning" },
  { key: "1", at: Date.now() - 30 * hour, title: "Planted the garlic", body: "Two rows along the fence." },
]} />` },
  { name: "Month", group: "Showing things",
    what: "A month's days as a grid: a count a day as a dot and a figure, today outlined, a day to pick.",
    use: "Plans ahead, a habit's month, bookings. `onSelect(day)` picks a day (walked with the arrow keys too); `onMonth(month)` adds previous and next.",
    instead: "The last few weeks at a glance, not to pick from, are `Days`.",
    setup: `const [day, setDay] = useState(when.ymd());
const [month, setMonth] = useState(day.slice(0, 7));`,
    detail: "A month (level 25): `month` is `\"2026-12\"`, weeks start on Monday as `Days` does; `counts` a number a day (`{ \"2026-12-19\": 3 }`), drawn as a dot and the figure, in the accent or `tone`'s colour; `marks` a tone a day (say in words beside it what a mark means); today's number on an ink disc; `selected` the day picked, outlined (never a block of colour). With `onSelect(day)` each day is a button: the arrow keys walk the days and weeks, Home and End go to the week's ends, Enter or Space picks. `onMonth(month)` adds the previous and next month's buttons, and lets the keys (and Page Up, Page Down) walk on into them. Each day is 44px or more on a phone. In Daylight the days have no box each: the picked day's ink outline is the only one.",
    code: `<Month label="Workouts" month={month} onMonth={setMonth} selected={day} onSelect={setDay}
  counts={{ [when.ymd(Date.now() - 2 * 86_400_000)]: 2, [when.ymd()]: 1 }} />` },
  { name: "Icon", group: "Showing things",
    what: "A small line drawing from the app's own set: actions (plus, search, trash) and things by domain (wallet, droplet, plane, sun, book, briefcase).",
    use: "Mostly through a part's `icon` (`Button`, a `List` row, `Tabs`, `Empty`, `StatGrid`, `ChipGroup`, `Mark`). Alone, give `label`: what a screen reader says.",
    instead: "Never an icon font or package of your own, nor an emoji for an action.",
    detail: "A line drawing from the app's set (level 23): `name` (an `IconName`), `size` in px (18), `strokeWidth` (1.5; Daylight draws 1.75), `label` when it stands alone. Level 25 adds 85 by domain: money (`wallet`, `coins`, `receipt`, `piggy-bank`), health (`footprints`, `droplet`, `moon`, `heart-pulse`, `bed`), food (`utensils`, `coffee`, `chef-hat`), travel (`plane`, `map-pin`, `luggage`), weather (`sun`, `cloud-rain`, `snowflake`), media (`music`, `film`, `book`), people (`user`, `phone`, `gift`), work (`briefcase`, `kanban`, `target`, `flag`), home (`sofa`, `key`, `sprout`, `paw`), and `star-filled` and `heart-filled` for a rating; an older app draws nothing for them.",
    code: `<div className="pa-actions">
  <Icon name="sparkles" size={18} />
  <Icon name="folder-open" size={18} />
  <Icon name="calendar" size={18} />
  <Icon name="flame" size={18} />
  <Icon name="wallet" size={18} />
  <Icon name="footprints" size={18} />
  <Icon name="plane" size={18} />
  <Icon name="star-filled" size={18} />
</div>` },
  { name: "StatGrid", group: "Showing things",
    what: "A few figures that matter, side by side in one short strip, on a phone too.",
    use: "Two to four figures at the head of a screen (a streak, what is due). Each takes `icon`, `delta` (+3) and `tone`.",
    instead: "One large figure is a `Figure`; rows of things are a `List`.",
    detail: "A few figures in one strip (level 23): `items` is `[{ key?, label, value, delta?, icon?, tone? }]`, two or three across on a phone, up to four on a computer (`columns` sets it).",
    code: `<StatGrid label="This week" items={[
  { key: "streak", label: "Streak", value: "12d", delta: "+3", icon: "flame", tone: "success" },
  { key: "done", label: "Today", value: "4 / 5", icon: "check" },
  { key: "due", label: "Overdue", value: 1, tone: "danger" },
]} />` },
  { name: "Mark", group: "Showing things",
    what: "A small tinted square with a letter or two, or an icon: a vault's, a person's, an applet's.",
    use: "Beside a name, to tell things apart at a glance. `tone` tints it; `size` `sm`, `md` or `lg`.",
    instead: "A status is a word: a `Tag`.",
    detail: "A tinted square (level 23) with `text` (up to two letters) or an `icon`, its `tone` and `size`; ink and an outline in Daylight. `label` when it stands for something alone.",
    code: `<div className="pa-actions">
  <Mark text="P" tone="accent" />
  <Mark icon="folder" tone="success" />
  <Mark text="JV" tone="info" size="lg" />
</div>` },
  { name: "Figure", group: "Showing things",
    what: "A figure that matters, with its name: a count, a total.",
    use: "One figure to stand out, in a card or a record's detail. `note` is a quiet line under it.",
    instead: "Never a font size of your own for a big number. Several at a screen's head are a `StatGrid`.",
    detail: "A figure that matters, with its name (level 12): `label` its name, `value` the figure (drawn large in the display face, figures lined up), `note` a quiet line under it; `plain` (level 24) drops its own box inside a Card or a Lead. Several at a screen's head are a `StatGrid`.",
    code: `<Figure label="Budget remaining" value="4,500" note="Q4 garden fund" />` },
  { name: "Tag", group: "Showing things",
    what: "A status as a word in a small tinted box.",
    use: "A record's state beside its name (Active, Paused, Overdue). `tone` tints it; `wants` marks the one that wants the person.",
    instead: "Never colour alone: the word says it. Something new is a row's `badge`.",
    detail: "A status as a word (level 12; `tone` 23): `tone` tints it (`success`, `warning`, `danger`, `info`, `accent`; ink and an outline in Daylight), `wants` draws it in the colour of what to do next. The word always says it.",
    code: `<div className="pa-actions">
  <Tag tone="success">Active</Tag>
  <Tag tone="warning">Pending</Tag>
  <Tag tone="danger">Blocked</Tag>
  <Tag wants>Overdue</Tag>
  <Tag>Paused</Tag>
</div>` },
  { name: "Meter", group: "Showing things",
    what: "How far along, as a bar.",
    use: "Progress toward one number: 3 of 5 this week, 212 of 502 pages. `label` is what a screen reader says; say the numbers in words beside it too.",
    instead: "It shows; it is not a control. A run of days is `Days`; a choice of how much is `Fields` with a number.",
    detail: "How far along, as a bar (level 12): `value` of `of`, drawn full past it and empty for `of` 0. `label` is what a screen reader says (it is a `progressbar` with its values). It moves only by `transform`, on the theme's times, so under still it changes at once. Level 24: `tone`; `limit` marks a line on it (a budget inside a longer bar) and past it the bar is over, what is past drawn hatched; `over` says over in any case. Say it in words too.",
    code: `<Card title="Stretch">
  <Row quiet><span>3 of 5 this week</span><Tag>12-day streak</Tag></Row>
  <Meter value={3} of={5} label="Stretch: 3 of 5 this week" />
</Card>` },
  { name: "Row", group: "Showing things",
    what: "Things on one line, apart, wrapping when there is no room.",
    use: "A line inside a `Card` or a `Drawer`: a word at each end (3 of 5 this week · a streak). `quiet`: small quiet text.",
    instead: "Buttons side by side are `pa-actions`; rows of things are a `List`; a list beside its record is a `Split`.",
    detail: "Things on one line, apart (level 12): its children at each end, wrapping under one another when there is no room. `quiet` draws them in the small quiet text, as the line under a card's title.",
    code: `<Row><strong>The Overstory</strong><Tag tone="accent">Reading</Tag></Row>
<Row quiet><span>Richard Powers</span><span>p. 212 of 502</span></Row>` },

  // ── charts ──
  { name: "Spark", group: "Charts",
    what: "A line of values, small: in a row, a stat or a sentence. The last one is dotted.",
    use: "How something went lately, beside its figure. `label` says the finding in words (\"Mood, two weeks: rising\").",
    instead: "Values you compare one by one are `Bars`.",
    detail: "A small line (level 24): `values` oldest first, `label` the finding in words (a screen reader hears it; the line is an image), `tone` its colour; ink in Daylight.",
    code: `<Row><span>Sleep, 14 nights</span><Spark values={[6.5, 7, 6, 7.5, 8, 7, 6.5, 7, 8, 8.5, 7.5, 8, 7, 8]} label="Sleep, 14 nights: up from 6.5 to 8 hours" /></Row>` },
  { name: "Bars", group: "Charts",
    what: "A few values as bars, each named and with its figure: down for a week, `across` for named things.",
    use: "Spending by category, hours by day. `format` writes each figure, `target` a dashed line through them all, a bar's `limit` hatches what is past it. `label` says the finding.",
    instead: "One value toward a goal is a `Meter` or a `Ring`; a run of days is `Days`.",
    detail: "Bars (level 24): `items` is `[{ label, value, tone?, limit? }]` (`tone: \"neutral\"` a muted bar, for the ones that aren't the point); `max` the full length (else the largest); `format(n)` each figure (`num.money`, `when.duration`), drawn on its bar's end, or across, in a column beside the bars; `across` lays them across; `target: { value, label }` a dashed line through them, named under them; a bar past its `limit` is hatched and says over, so it reads in Daylight and greyscale. Where the target line would run through a figure, the figure sits on the line. `label` says the finding in words; `table` adds the figures as a table for a screen reader.",
    code: `<Bars across label="December by category: groceries over its budget" format={(n) => num.money(n, "USD")} table items={[
  { label: "Groceries", value: 412, limit: 380 },
  { label: "Transport", value: 96, limit: 150 },
  { label: "Eating out", value: 140, limit: 200 },
]} />` },
  { name: "Ring", group: "Charts",
    what: "How far along as a ring, with a figure or a word in its middle.",
    use: "One goal for today (5 of 8 glasses, 3 of 5 habits), often as a `Lead`'s `media`. `label` is what a screen reader says.",
    instead: "Several goals in a list, a `Meter` each.",
    detail: "A ring (level 24): `value` of `of`, full past it; `children` in its middle; `label` what a screen reader hears; `tone`. The done part is thicker than its track, so it reads without colour.",
    code: `<Ring value={5} of={8} label="Water today: 5 of 8 glasses"><span className="pa-t-head">5</span><span className="pa-t-label">of 8</span></Ring>` },

  { name: "Trend", group: "Charts",
    what: "Up to four lines over time, each its own dash and end mark, named at its end.",
    use: "How a few things went over weeks or months: sleep against a goal, this year against last. `label` says the finding; `target` a dashed line across; `area` shades under each line.",
    instead: "One line beside a figure is a `Spark`; values compared one by one are `Bars`.",
    detail: "Lines (level 25): `series` is `[{ name, points: [{ x, y }], tone? }]`, up to four, `x` a number, a date (`2026-12-19`, spaced by the days between) or a label, oldest first; labels keep each series' order, and `order` (the labels in order; for labels only) says it where they can't, as when one series has Mon and another Tue; `order` wins over any series, and an earlier series over a later one, where they disagree. Up to five x are written under it, evenly spaced, the first and last always and three on a phone (`formatX(x)` writes one; a date is \"Nov 17\" by itself), the lowest and highest y beside it (`format(n)` writes them), and each line is named at its end's height (a name moved apart from another, or of a line that ends early, carries its line's end mark), with its own dash (solid, dashed, dotted, dash-dot) and end mark (a circle, a square, a diamond, a triangle), so Daylight and greyscale read every one. `area` shades under each line (not in Daylight); `target: { value, label }` draws a dashed line across, named under it. `label` says the finding in words; `table` adds the figures as a table for a screen reader. A series of one point is a mark, no line.",
    code: `<Trend label="Sleep is up to 7.5 hours, near the goal; last week was flat" table format={(n) => \`\${n} h\`}
  target={{ value: 8, label: "Goal: 8 hours" }} series={[
  { name: "This week", points: [{ x: "Mon", y: 6.5 }, { x: "Tue", y: 7 }, { x: "Wed", y: 6 }, { x: "Thu", y: 7.5 }, { x: "Fri", y: 7.5 }] },
  { name: "Last week", points: [{ x: "Mon", y: 6 }, { x: "Tue", y: 6.5 }, { x: "Wed", y: 6 }, { x: "Thu", y: 6.5 }, { x: "Fri", y: 6 }] },
]} />` },

  // ── taking words ──
  { name: "Field", group: "Taking words",
    what: "One line to write on, with its one action.",
    use: "Adding a thing by name: a task, a book, a client. `onAction(text)` runs on the button or Enter, and the line clears itself.",
    instead: "Never a raw input. Several values at once are `Fields`; more than a line is `Write`.",
    detail: "A line to write on, and one action (its button, or Enter): `onAction(text)` gets what was written. It keeps its own text unless `value` is given, and clears after the action unless `clearOnAction` is false. `secret` hides what is typed (a token) behind Show. `onAction` should catch its own errors and show them: a failed action leaves the text as it was.",
    code: `<Field label="Add a book" placeholder="A title" action="Add" onAction={(title) => toast(\`Added \${title}\`)} />
<Field label="Token" secret action="Save" onAction={() => toast("Saved")} />` },
  { name: "Write", group: "Taking words",
    what: "A box to write in, and its action.",
    use: "A note, a message, a longer answer. `line` makes it one line that grows; `dock` pins it at the foot of the screen, as a chat's box.",
    instead: "Never a raw textarea.",
    setup: `const [draft, setDraft] = useState("");`,
    detail: "A box to write in and its action (Ctrl or ⌘ Enter; with `enter=\"send\"`, Enter alone on a computer, as in a chat). `labelled` shows the label above it, as a Field's. Your own buttons (`Record`) sit beside the action; `line` makes it one line that grows; `dock` pins it at the foot of the screen, as a chat's box, always in reach as the page scrolls under it; `sendLabel` names the action for a screen reader, `canSend` says there is something to send without words (a file); `onEscape` is Escape in the box (leave writing). With no `onSend` there is no button: your own controls can sit elsewhere (Vault's Done, at the note's head).",
    code: `<Write label="A note about it" labelled value={draft} onChange={setDraft} onSend={() => { toast("Kept"); setDraft(""); }} send="Keep" />` },
  { name: "Search", group: "Taking words",
    what: "A search box. Enter searches; emptying it searches for nothing.",
    use: "Finding among more rows than fit a screen. With `live`, it searches at each pause in typing.",
    setup: `const [found, setFound] = useState("");`,
    detail: "A search box: Enter searches (each pause in typing, with `live` ms); emptying it searches for \"\".",
    code: `<Search label="Search the shelf" placeholder="Search" live={300} onSearch={setFound} />
<p>{found ? \`Looking for “\${found}”\` : "Nothing typed yet."}</p>` },
  { name: "Record", group: "Taking words", live: false, given: `const [text, setText] = useState(""); const send = () => {};`, why: "it opens the app's recorder (`reach: [voice]` on its card)",
    what: "The microphone button: the app's own recorder.",
    use: "A voice note: `note(body, at)` makes the record at a path of yours (`at`: when it began), your Parachute writes the words in, and `onRecorded` gets `{ note, type, duration }`. Without `note`, `onRecorded` is required and gets the sound on Send: `{ bytes, type, duration, parts? }`.",
    instead: "Never the browser's microphone: the frame has none.",
    detail: "The microphone button: the app's own recorder (needs `reach: [voice]`), for as long as the person records. With `note(body, at)`, a voice note (`at`: when the recording began): the record is made your way when there is something to put in it, a long one is sent while it records so its words are mostly there by Send (a vault that transcribes long audio itself takes it as one file on Send instead), and `onRecorded({ note, type, duration })` follows. Without, `onRecorded({ bytes, type, duration })` on Send (the whole of it; a long one also `parts`, its pieces). Held pressed while it records; another tap on it changes nothing. `transcribe={false}` when the vault says not to ask for words (`vault.vaultInfo()` → `transcription.ask_transcribe`); its `transcription.notice` is the line to show before recording. Optional `diarize` (`true`, `false`, or `\"auto\"`) hints whether your Parachute should separate speakers.",
    code: `<Write label="Say something" value={text} onChange={setText} onSend={send} send="Send">
  <Record note={(body, at) => vault.createRecord({ path: \`Journal/\${when.path(at)}\`, body })} />
</Write>` },

  // ── actions ──
  { name: "Button", group: "Actions",
    what: "A button in the app's look.",
    use: "`primary` for the one main action of a screen; plain (the default) for the rest; `quiet` for a way out. `small` inside a row or a card; `icon` before its word.",
    instead: "Never a raw button element, and never a colour of your own on one. Side by side, they go in a `pa-actions` row.",
    detail: "A button in the app's look: `primary` (the one main action), `plain` (the default) or `quiet`; `icon` (level 23) before its word.",
    code: `<div className="pa-actions">
  <Button kind="primary" icon="plus" onClick={() => toast("Saved")}>New</Button>
  <Button icon="share">Share</Button>
  <Button kind="quiet">Cancel</Button>
  <Button small>Small</Button>
</div>` },
  { name: "Switch", group: "Actions",
    what: "On or off, for one setting.",
    use: "A yes or no that takes effect at once: a setting, a drawer's option. `says` adds a line.",
    instead: "Never a checkbox of your own. One of a few is a `Choice` or a `ChipGroup`.",
    setup: `const [speakers, setSpeakers] = useState(true);`,
    detail: "On or off (level 23): `checked`, `onChange(next)`, `label` and `says` for a row of its own, or `id` for a label elsewhere (as `Fields` does). A screen reader hears a switch.",
    code: `<Switch checked={speakers} onChange={setSpeakers} label="Identify speakers" says="Separates voices in recordings." />` },
  { name: "ChipGroup", group: "Actions",
    what: "Words to pick from, in a row of small pills: one, or several.",
    use: "A filter, a note's type, tags. `multiple` picks several; `wrap={false}` keeps one line.",
    instead: "Places in a screen are `Tabs`; two to four options with a line each are a `Choice`.",
    setup: `const [kind, setKind] = useState("book");`,
    detail: "Words to pick from (level 23): one by default, several with `multiple` (`value` is then a list). An option is `{ value, label, icon?, count?, disabled? }`; `wrap={false}` keeps one line; `labelled` (level 24) shows `label` above them.",
    code: `<ChipGroup label="Note type" value={kind} onChange={setKind} options={[
  { value: "note", label: "Note", icon: "file-text" },
  { value: "book", label: "Book", icon: "book-open", count: 4 },
  { value: "journal", label: "Journal", icon: "calendar" },
]} />` },
  { name: "toast", group: "Actions",
    what: "A short word after an action, rising at the foot of the screen and gone by itself.",
    use: "Saying what a tap did: \"Saved\", \"Not sent: offline\". With `{ error: true }` for what failed after an action.",
    instead: "Not for what failed while reading: that is `Problem`, which stays and offers Try again.",
    detail: "A short word after an action (\"Saved\"), rising at the foot of the screen, gone by itself (held while pointed at or while the app is away; a tap or a swipe down puts it away). With `{ error: true }` it says what failed after an action.",
    code: `<div className="pa-actions">
  <Button onClick={() => toast("Saved")}>Say it worked</Button>
  <Button onClick={() => toast("Not saved: it changed somewhere else", { error: true })}>Say it failed</Button>
</div>` },

  { name: "Choice", group: "Actions",
    what: "One of two to seven, side by side, with a line under it saying what the chosen one does.",
    use: "A setting: light or dark, how often, which view. Each option may say what it does (`says`), before and after the tap.",
    instead: "More than seven, or options with long words: a `List` of rows with `check`. Never radios of your own.",
    detail: "One of two to four, side by side, and under it one line saying what the chosen one does (level 10): `options` is `[{ value, label, says? }]`. Five to seven (a 1 to 5 scale, the days of a week) from level 24, wrapping where they don't fit. More, or long words: a `List` of rows with `check`.",
    setup: `const [motion, setMotion] = useState<"flowing" | "still">("flowing");`,
    code: `<Choice label="Motion" value={motion} onChange={setMotion} options={[
  { value: "flowing", label: "Flowing", says: "Sheets rise and pages ease in, briefly." },
  { value: "still", label: "Still", says: "Nothing moves." },
]} />` },
  { name: "Said", group: "Actions",
    what: "The one line that says what a tap just did, under the thing tapped.",
    use: "After a change that stays on the screen: a setting, a form you keep using. In ink with a tick; `then` says what follows, quieter.",
    instead: "After an action that leaves the screen or finishes a task, `toast`. While reading, `Loading`. Never a status line of your own.",
    detail: "The one line that says what a tap just did, under the thing tapped, in ink with a tick (level 10): \"Motion is Still now.\" `then` adds what follows, quieter. Empty, it says nothing. After an action that leaves the screen, `toast`.",
    setup: `const [said, setSaid] = useState("");`,
    code: `<div>
  <Button onClick={() => setSaid("Saved to Inbox.")}>Keep it</Button>
  <Said then="It shows in Vault.">{said}</Said>
</div>` },

  // ── states ──
  { name: "Empty", group: "States",
    what: "What shows when there is nothing yet: a sprig, or an `icon`, and a line.",
    use: "An empty list or a first run: what this will become (`title`), how, and the one `action` that starts it, in the person's words.",
    detail: "What shows when there is nothing yet: a sprig and a line, or `icon` (level 23) in the sprig's place. Level 24: `title`, what this will become, over the line, and `action: { label, onPress }`, the one thing that starts it (an older app draws the line alone, so say the way in in the words too).",
    code: `<Empty icon="book-open" title="Your shelf" action={{ label: "Add a book", onPress: () => {} }}>Books you are reading, want to read and have read. Or ask your AI.</Empty>` },
  { name: "Callout", group: "States",
    what: "Something to know or to do, in the flow of the page: a tint, an edge, an icon and one action.",
    use: "What is late, what changed, what to do first. `tone` says what kind (`info`, `warning`, `danger`, `success`, `accent`); `title`, its words, one `action`.",
    instead: "A read that failed is a `Problem`; what a tap just did is `Said`; a passing word, `toast`.",
    detail: "A note in the flow (level 24): `tone` (info by default) gives its tint, edge and icon (`icon` sets another), `title` and its words, `action: { label, onPress }` one button. A note to a screen reader; ink on paper in Daylight.",
    code: `<Callout tone="warning" title="Two bills are late" action={{ label: "See them", onPress: () => {} }}>The phone and the water bill were due on Friday.</Callout>` },
  { name: "Loading", group: "States",
    what: "The quiet line while something is read.",
    use: "While the first read is on its way. It shows only after 300 ms, so a quick read never flashes it.",
    instead: "Never a line or a spinner of your own.",
    detail: "The quiet line while something is read: by itself it says Reading, unless you give it words.",
    code: `<Loading>Reading the shelf…</Loading>` },
  { name: "Problem", group: "States",
    what: "What went wrong, said once, with Try again.",
    use: "A read that failed. Your words first; the error's own words sit under Details.",
    instead: "After an action that failed, a `toast` with `{ error: true }`.",
    detail: "What went wrong, said once: your words, Try again with `onRetry`, and the error's own words (an address, a code, your Parachute's answer) under Details. With no words of yours, the error's are said.",
    code: `<Problem error={new Error("The vault didn't answer (timeout)")} onRetry={() => toast("Trying again")}>Couldn't read the shelf.</Problem>` },

  // ── notes and links ──
  { name: "Note", group: "Notes and links",
    what: "A record's `body` as the app's note view draws it: markdown, typed notes as their type. Not a caption (that is a `<p>`).",
    use: "Showing a record's body. Give its `id` and its attached pictures are drawn; give `tags` and `fields` so a typed note draws as its type.",
    instead: "Never render markdown yourself.",
    detail: "A record's text (give it the record's `body`) as the app's note view draws it: markdown, and rich notes (a recipe with servings and timers, tasks, logs, callouts, charts from tables); give the record's `tags` and `fields` so a typed note (tagged `recipe`) draws as its type, and its `path`, which tells one note from the next. Its links are the kit's ([Links](#links)): a `[[wikilink]]`, a `<vault>:<ULID>` and a note's address open the note in the app, a web address the browser. With `onLink(target)` a tap goes there instead, with a wikilink's target as written (`[[Green herb rice]]` gives `Green herb rice`), the `<vault>:<ULID>` or the address: open it yourself, or hand it to `link.follow`; give `linkExists(target)` with it and a wikilink to no note is drawn as not there yet (dashed), its tap still yours to say so. Give the record's `id` and it draws the pictures attached to it that its words link (`![owl](/api/storage/…)`), from `vault.file`. `fetchBlob(src)` (a `Blob` for a `/api/storage/…` src, kept the same between draws: `useCallback`) takes `id`'s place: Vault gives `src => vaults.file(vault, id, src)` for a record of any vault. Without either, or in an app from before 11-23, each picture's name shows in its place; a picture linked but not attached to the record says so; a web picture is never loaded (it shows as a link). A code block shows its language and a Copy button, which copies through the app's copy (the card asks `app: [\"copy\"]`). The renderer is large, so the app loads it only for an applet that imports `Note` (or `Markdown`, which shares it). It is drawn again only when what it is given changes, so a page of many notes stays quick to type in: keep `tags`, `fields`, `onLink` and `fetchBlob` the same between draws (the record's own arrays; `useCallback`).",
    code: `<Note path="Recipes/Rye bread" body={"## Rye bread\\n\\nMix 500 g rye with water and **rest it overnight**.\\n\\n- [ ] Feed the starter\\n- [x] Buy caraway"} />` },
  { name: "Markdown", group: "Notes and links",
    what: "Markdown in a message or a card.",
    use: "Chat (`compact`).",
    instead: "A body: `Note`.",
    detail: "Markdown (CommonMark and GFM) as the kit draws it, for words that aren't a record: a list keeps its levels, a code block (in a list too) shows its language and a Copy button (it copies through the app's copy, so the card asks `app: [\"copy\"]`; `copyCode={false}` leaves Copy out), a table scrolls in its own frame, and a `javascript:` or `data:` link is drawn as plain words. `compact` sets it tighter, with small headings, for a message or a card. Its links are the kit's, as `Note`'s are: `onLink(target)` takes the tap instead, `renderLink` draws a link your way. `tokens` (each a `kind` and a `pattern`, matched outside code) marks words like `@name`: `renderToken` draws them (a `Button`, say). It shares `Note`'s renderer, loaded only for an applet that imports one of them.",
    code: `<Markdown compact text={"- Run:\\n\\n  \`\`\`sh\\n  echo ok\\n  \`\`\`"} />` },
  { name: "Link", group: "Notes and links", live: false, why: "it asks the app where a note lives (`open` on its card)",
    what: "One link to a note or a web address.",
    use: "Naming a note inside your own words. A note opens in the app; a web address in the browser (with `links`).",
    instead: "Never an anchor of your own. To open a row's record, `link.open(record)` in its `onPress`.",
    detail: "One link: a note's address, `<vault>:<ULID>`, `[[target]]` (with `from`, the path of the note it is in) or a link out (`http`, `https`, `mailto`, `matrix:`; any other scheme is plain text). See [Links](#links).",
    code: `<p>See <Link to="[[Rye bread]]" from="Recipes/Index">the rye bread</Link> for the timings.</p>` },
  { name: "Linked", group: "Notes and links", live: false, why: "it asks the app where each note lives (`open` on its card)",
    what: "Plain text with the links in it drawn as `Link`s.",
    use: "A message or a line someone wrote that may name notes. With `web`, its web addresses too.",
    detail: "Plain text with its note links drawn as `Link`s: a message, a mail. With `web`, its other web addresses too (they open only with `links`).",
    code: `<Linked text="Proofs are in [[Autumn catalogue]]; the brief is at https://example.com/brief" web />` },
  { name: "link", group: "Notes and links", live: false, given: `const books = [{ id: "1", path: "Books/The Overstory" }];`, why: "it opens notes in the app (`open` on its card)",
    what: "The links as calls: open a note, follow a link, find the links in text.",
    use: "`link.open(record)` in a row's `onPress` opens that note in the app. `link.follow(target, { from })` follows a link as written.",
    detail: "The links as calls: `await link.to(record)` is the address to write for a note of the applet's vault; `link.follow(target, { from })` opens one on a tap; `link.open(record)` opens a note of its own vault on a tap (a row's `onPress`); `link.parse(text)` says what a link names (or null); `link.find(text)` gives the links in plain text.",
    code: `<List label="Books" rows={books.map((b) => ({ key: b.id, title: b.path.replace("Books/", ""), onPress: () => link.open(b) }))} />` },

  // ── files and media ──
  { name: "Attachments", group: "Files and media", live: false, given: `const rec = { id: "r1" };`, why: "it reads a vault",
    what: "Every file on a record that a `Note` above it doesn't already show.",
    use: "Under `<Note id={rec.id} />`; `add` puts an Add file button under it.",
    detail: "Every file attached to `record`: pictures as a `Gallery`, sounds as a `Player`, other files as rows that open the app's viewer. A file the `<Note id={record} />` on the same screen draws is left out. `add` shows an `Attach` (`add={{ accept, camera, multiple, label }}` to set it). A recording sent in parts shows once. Level 19.",
    code: `<Attachments record={rec.id} add />` },
  { name: "Attachment", group: "Files and media", live: false, given: `const file = { id: "a1", path: "2026-12-11/photo.png", name: "photo.png", type: "image/png", kind: "image" as const, size: 1200, embed: "", recordId: "r1" };`, why: "it reads a vault",
    what: "One file, drawn for its kind: `thumb`, `row` or `full`.",
    use: "A file from `useAttachments` on a screen of your own. A tap opens it in the app's viewer.",
    detail: "One `Attachment`, drawn for its `kind`: a picture as a thumbnail made on the device (`vault.file` with `{ width }`), a sound as a `Player`, a PDF, video or other file as a row with its name and size. A tap opens the app's full-screen viewer (`vault.view`), with `among` to swipe to the others. Level 19.",
    code: `<Attachment of={file} as="row" />` },
  { name: "Gallery", group: "Files and media", live: false, given: `const photos = [{ id: "a1", path: "2026-12-11/a.png", name: "a.png", type: "image/png", kind: "image" as const, size: 1200, embed: "", recordId: "r1" }];`, why: "it reads a vault",
    what: "Pictures in a grid; a tap opens them full screen, to swipe through.",
    use: "A record's photos, or photos from many records.",
    detail: "A grid of thumbnails, loaded as they scroll into view, each its picture's shape. A tap opens the app's viewer on that picture, with the rest of `of` to swipe through. Level 19.",
    code: `<Gallery of={photos} />` },
  { name: "Player", group: "Files and media", live: false, given: `const clip = { id: "a2", path: "2026-12-11/memo.webm", name: "memo.webm", type: "audio/webm", kind: "audio" as const, size: 8000, embed: "", recordId: "r1" };`, why: "it plays from a vault",
    what: "A sound to play, on the app's one player.",
    use: "Any sound attached to a record; `transcript` shows its words.",
    detail: "Plays on the app's own player: one sound at a time in the whole app, of any length (not `vault.file`'s 1 MB), a recording sent in parts as one. Leave the applet and it plays on, with Pause and Stop above the bar. `transcript` (`true` reads it with `vault.text`, or give the words) shows what was said. Level 19.",
    code: `<Player of={clip} transcript />` },
  { name: "Attach", group: "Files and media", live: false, given: `const rec = { id: "r1" };`, why: "it opens the picker and writes to a vault",
    what: "A button that picks a file or takes a photo and attaches it.",
    use: "Adding photos, sounds or documents to a record; `to` a function to have the picked files yourself. The applet's card asks for `app: [\"attach\"]`, or the pick is refused.",
    detail: "Opens the picker (`camera` for the camera) and attaches each file with `vault.attach`, saying how far along it is; `useAttachments(to)` on the screen reads again when it lands. Give `to` a function to have the picked files instead. The applet's card asks for the picker with `app: [\"attach\"]` (and `vault.update` on the record); without it the pick is refused, saying so. Level 19.",
    code: `<Attach to={rec.id} accept="image/*" camera>Add photo</Attach>` },
  { name: "useAttachments", group: "Files and media", live: false, given: `const rec = { id: "r1" };`, why: "it reads a vault",
    what: "A record's files, read again when one is added: `[files, { ready, error, reload }]`.",
    use: "Files on a screen of your own: pick by `kind`, then `Gallery`, `Attachment`, `Player`.",
    setup: `const [files, { ready }] = useAttachments(rec.id);`,
    detail: "`vault.attachments(recordId)` as state: `[files, { ready, error, reload }]`, read again when an `<Attach to={recordId} />` on the screen adds one. Level 19.",
    code: `<span>{ready ? files.length : "…"} files</span>` },

  // ── time and state ──
  { name: "when", group: "Time and state",
    what: "Dates and times, said one way in every applet, in the person's language.",
    use: "Every date and time you show. `when.short` for a row's `aside`, `when.day` for a heading, `when.ago` for how long since, `when.md` for an axis, `when.until` for what is ahead, `when.weekday` and `when.monthShort` for a day's or a month's name alone. A date alone (`\"2026-11-21\"`) is that day on this device.",
    instead: "Never the browser's own date formatting (`toLocaleDateString`, `Intl`, `getHours`, `getDay` and names of your own) or a slice of an ISO string.",
    setup: `const t = Date.now() - 26 * 60 * 60 * 1000;`,
    detail: "Dates and times, one way in every applet, in the person's language: `when.short(t)` is \"9:41 AM\" today, \"Yesterday\", \"Mon\", \"Nov 17\"; `when.day(t)` \"Today\", \"Yesterday\" or the date; `when.date(t)` \"Saturday, November 21\"; `when.time(t)` \"9:41 AM\"; `when.full(t)` the date and time; `when.ago(t)` \"now\", \"5m\", \"3h\", then as `short`; `when.parse(t)` a `Date` (or null); level 24: `when.md(t)` \"Nov 17\" whatever day it is (an axis), `when.month(t)` \"November\", `when.until(t)` \"in 5m\", \"in 3h\", \"Tomorrow\", \"Tue\", then the date (a date alone as a day: \"Today\"), `when.duration(ms)` \"1h 20m\"; level 25: `when.weekday(t)` \"Mon\" (`\"long\"` Monday, `\"narrow\"` M), `when.monthShort(t)` \"Nov\" (`\"narrow\"` N), whatever the date. `t` is a Date, an ISO string, milliseconds or seconds; a date alone (`\"2026-11-21\"`, as a field holds one) is that day on this device, not midnight in London. Today as a field holds a date: `when.ymd()` (`\"2026-11-21\"`, this device's day; `when.ymd(t)` another's). `when.stamp(t)` is `\"2026-11-21 09-41\"`, this device's day and time (`when.stamp()` now, from level 25; \"\" for a `t` given that isn't a moment, so check a field before building a path from it).",
    code: `<List label="One time, six ways" rows={[
  { key: "short", title: "when.short(t)", aside: when.short(t) },
  { key: "day", title: "when.day(t)", aside: when.day(t) },
  { key: "date", title: "when.date(t)", aside: when.date(t) },
  { key: "time", title: "when.time(t)", aside: when.time(t) },
  { key: "ago", title: "when.ago(t)", aside: when.ago(t) },
  { key: "full", title: "when.full(t)", aside: when.full(t) },
]} />` },
  { name: "num", group: "Time and state",
    what: "Numbers said one way in every applet, in the person's language: a count, a short figure, a share, money.",
    use: "Every figure you show: `num.count(1204)` 1,204, `num.compact(12500)` 12.5K, `num.percent(0.42)` 42%, `num.money(12.5, \"EUR\")` €12.50.",
    instead: "Never the browser's own number formatting (`toLocaleString`, `Intl`).",
    detail: "Numbers (level 24): `num.count(x, digits?)`, `num.compact(x)`, `num.percent(x, digits?)` (0.42 is 42%), `num.money(x, currency)` by its ISO code; \"\" for anything not a finite number. With `when` for dates.",
    code: `<Row><span>{num.count(1204)} words</span><span>{num.percent(0.42)} done</span><span>{num.money(1234.5, "USD")}</span></Row>` },
  { name: "useSaved", group: "Time and state",
    what: "`useState` that the app keeps on this device.",
    use: "A draft, the tab it was on, the item open: anything that should be there when the applet opens again.",
    instead: "Never the browser's own storage: the frame has none. What should follow the person to another device is a field on a record.",
    setup: `const [count, setCount] = useSaved("catalogue-count", 0);`,
    detail: "`useState` that the app keeps on this device: a draft, the box it was on, the item open. A set is kept at once, even from a view already closed (whose `(was) => …` starts from what is kept). See [Saved state](#saved-state).",
    code: `<div className="pa-actions">
  <Button onClick={() => setCount(count + 1)}>Count one more</Button>
  <span>{count} so far</span>
</div>` },
  { name: "useSettings", group: "Time and state", live: false, why: "it reads and keeps the applet's settings record, so it needs a vault",
    what: "An applet's settings as state: its choices, kept in a record of their own, `Parachute/Settings/<Name>`.",
    use: "For how the applet works that the person chooses once (where things land, what shows): it follows them to every device, and their AI can read and change it.",
    instead: "Not `useSaved` (one device only), and never a field on the applet's own record (a change there asks to allow it again, and an update writes over it).",
    setup: `const [choices, save, state] = useSettings("Capture", { folder: "Inbox/" }, { explain: (v) => \`Captures land in \${v.folder}.\` });`,
    detail: "`useSettings(name, defaults, { explain?, title?, store?, initialSave? })` is `[choices, save, { ready, saved, error, reload }]`: the defaults at first, then the record's choices once read (each default's own kind of value; what the record lacks stays the default). Reading writes nothing, but for the first run: with no record yet and the person's own main vault writable without asking, `initialSave` (a value, a function giving one, else the defaults; `false` for none) is written once. `save(next)` shows the new choices at once and keeps them in `Parachute/Settings/<name>` (reading legacy `Settings/<name>` if it is there, and moving it to the new place at the first save where `access` lets it only read the old one): its fields the choices, its body what they mean (`explain`). Ask for the record in `access`: `{ path: \"Parachute/Settings/<name>\", verbs: [read, create, update] }`. See [Its settings](#its-settings). Level 14; asking for `Parachute/Settings/<name>`, level 15.",
    code: `<Field label="Captures land in" value={choices.folder} onChange={(folder) => void save({ ...choices, folder })} />` },
  { name: "useQueued", group: "Time and state", live: false, why: "it needs a vault",
    what: "Its writes kept on this device until its vault is reached (`vault.queue`).",
    use: "To say in its own screen what hasn't gone yet: the app's foot line already says it for every applet.",
    instead: "Not `useSaved` for a write that should reach the vault.",
    setup: `const queued = useQueued();`,
    detail: "`[{ id, record, kind, path, state, madeAt, last, recording?, copy? }]`, kept up to date; `[]` before an app of 12-11. See [Writing offline](#writing-offline). Level 18.",
    code: `<span>{queued.length} kept</span>` },
  { name: "settings", group: "Time and state", live: false, given: `const DEFAULTS = { folder: "Inbox/" }; const key = "kitchen";`, why: "it reads and keeps the applet's settings record, so it needs a vault",
    what: "An applet's settings record, `Parachute/Settings/<Name>`, outside React: read it, save it.",
    use: "Where `useSettings` doesn't fit (a job, a load before the screen). `store: settings.vaults(key)` for an applet working through `vaults` on a picked vault.",
    instead: "In a screen, `useSettings`.",
    detail: "`settings(name, defaults, { explain?, title?, store? })` gives `{ path, read(), save(values), body(values) }`. `read()` is `{ values, saved }`: the defaults until the record is there (nothing is written by reading). `save` makes the record the first time and after that changes it, naming the version it read (`if_updated_at`; one changed meanwhile is read again). The store is the applet's own vault through `vault` (the record named in `access`); `settings.vaults(key)` keeps it in a vault reached through `vaults`; any `{ get(path), create(rec), update(id, change) }` does. See [Its settings](#its-settings). Level 14.",
    code: `<Button onClick={() => void settings("Capture", DEFAULTS, { store: settings.vaults(key) }).save({ folder: "Ideas/" })}>Land in Ideas/</Button>` },
  { name: "useTheme", group: "Time and state",
    what: "The person's look as values: its colours, `scheme`, `density`, `motion`.",
    use: "Rarely: when code, not CSS, needs a value (a canvas, a chart). CSS reads the same values as variables (`var(--accent)`).",
    setup: `const theme = useTheme();`,
    detail: "The look as values, or null until the app has sent it: every token by its CSS variable's name without the `--` (`theme.accent`, `theme[\"accent-solid\"]`, `theme.ink`, `theme.bg`, `theme.surface`, `theme.line`), and `scheme` (`light`, `dark`), `density` (`compact`, `regular`, `roomy`), `corners`, `motion` (`flowing`, `still`), `look` (`paper`, `ink`, `daylight`), `daylight` and `hour`. Every value is text: Daylight is `theme.daylight === \"true\"`. Most applets need only the CSS variables (`var(--accent)`); to draw differently in Daylight, CSS has `:root[data-daylight=\"true\"]`.",
    code: `<p>{theme ? \`This screen is \${theme.scheme}, \${theme.density}, \${theme.motion}.\` : "Asking the app for the look…"}</p>` },
  { name: "still", group: "Time and state",
    what: "Whether nothing should move now: reduced motion, an e-paper screen, a still theme.",
    use: "Before any motion your own code makes (a drag, `requestAnimationFrame`). CSS on the theme's times needs nothing: they are 0 then.",
    detail: "Whether nothing should move now: the device asks for less motion, an e-paper screen, Daylight on this screen, or a still theme ([LOOK.md](LOOK.md)). Ask it before any motion your own code makes (a `requestAnimationFrame` loop, `element.animate`, a drag that follows the finger): under still, land at once, and let a drag of 48 px do what letting go would. CSS on the theme's times (`--t-state`, …) needs nothing: they are 0 then. Level 7.",
    code: `<p>{still() ? "Nothing moves on this screen." : "This screen may move."}</p>` },
  { name: "voiceNote", group: "Time and state", live: false, why: "it writes a record and attaches the recording, so it needs a vault",
    what: "A recording made a note: the record is created, the sound attached, your Parachute asked for its words.",
    use: "For sound you have as bytes (a Record's `onRecorded` without `note`; with `note`, Record does this itself). `create(body)` makes the record at a path of yours; it returns that record.",
    detail: "A recording made a note: `create(body)` makes the record (its path is yours), the recording is attached with transcription asked, and your Parachute writes the words in (`{ transcribe: false }`: attached with none asked, and no waiting line; optional `{ diarize: true | false | \"auto\" }` hints whether to separate speakers). A Record given `note` does this itself, and sends a long one while it records.",
    code: `<Record onRecorded={(r) => voiceNote(r, (body) => vault.createRecord({ path: \`Journal/\${when.path(Date.now())}\`, body }))} />` },
  { name: "useTranscripts", group: "Time and state", live: false, given: `const notes = [{ id: "1", body: "Words" }]; const load = () => {};`, why: "it reads a vault again while your Parachute writes a voice note's words",
    what: "While a voice note waits for its words: reads again a few times, and says the line to show meanwhile.",
    use: "With `voiceNote`, on the list showing the new note: `say(body)` is the waiting line (null once the words are in), `strip(body)` the text without Parachute's marker. Once its reads run out with a note still waiting, `stalled` is true: offer a quiet \"Check again\" that calls `again()` and reads once.",
    setup: `const words = useTranscripts(notes.map((n) => n.body), load);`,
    detail: "While a voice note waits for its words: reads again a few times; `say(body)` is the line to show, `strip(body)` the text without Parachute's marker, `again()` after a new recording.",
    code: `<List label="Notes" rows={notes.map((n) => ({ key: n.id, title: words.say(n.body) ?? words.strip(n.body) }))} />` },
];

/** The class names an applet lays things out with. Each is a rule in parts.css. */
export const LAYOUT: readonly { name: string; what: string; code: string }[] = [
  { name: "pa-actions", what: "Buttons side by side, wrapping when there is no room: a card's, a drawer's, a form's.",
    code: `<div className="pa-actions"><Button kind="primary">Save</Button><Button kind="quiet">Cancel</Button></div>` },
  { name: "pa-grid", what: "Lists or cards side by side where there is room (about 280 px each), stacked on a phone. With `Page wide` for a board.",
    code: `<div className="pa-grid">
  <List label="Doing" rows={[{ key: "1", title: "Seed swap poster" }, { key: "2", title: "Fernhill shop rebrand" }]} />
  <List label="Ideas" rows={[{ key: "3", title: "Cargo bike zine" }, { key: "4", title: "Hall signage" }]} />
</div>` },
  { name: "pa-stack", what: "One column on the rhythm, its parts apart by the density's gap: `data-gap` `tight`, `loose` or `section` for more or less.",
    code: `<div className="pa-stack" data-gap="tight">
  <p className="pa-t-head">Garden plan</p>
  <p className="pa-t-small">Tomatoes along the south fence.</p>
</div>` },
  { name: "pa-cluster", what: "Things on one line that wrap when there is no room: tags, a figure and its word, small buttons.",
    code: `<div className="pa-cluster"><Tag tone="success">Active</Tag><Tag>Garden</Tag><span className="pa-t-small">Changed Monday</span></div>` },
  { name: "pa-aside", what: "Content with a 280 px column beside it from 960 px wide (its last child), one column below. With `Page wide`.",
    code: `<div className="pa-aside">
  <List label="Notes" rows={[{ key: "1", title: "Garden plan" }, { key: "2", title: "Seed list" }]} />
  <Facts columns={1} items={[{ label: "Notes", value: 2 }, { label: "Changed", value: "Monday" }]} />
</div>` },
  { name: "pa-cols", what: "Twelve columns: a child takes `data-span=\"3\"` to `\"12\"` of them from 640 px wide, and all twelve below. Never wider than the page.",
    code: `<div className="pa-cols">
  <div data-span="8"><Bars label="Hours a day this week" items={[{ label: "M", value: 6 }, { label: "T", value: 7 }, { label: "W", value: 5 }]} /></div>
  <div data-span="4"><Figure plain label="This week" value="18 h" /></div>
</div>` },
  { name: "pa-t", what: "Type roles for markup of your own, each with its face, size, weight and colour from the look: `pa-t-display`, `pa-t-title`, `pa-t-head`, `pa-t-lead`, `pa-t-body`, `pa-t-small`, `pa-t-label`, and `pa-t-num` for figures that line up. Never a `font:` of your own.",
    code: `<div className="pa-stack" data-gap="tight">
  <p className="pa-t-label">Saved this year</p>
  <p className="pa-t-display pa-t-num">{num.money(4500, "USD")}</p>
  <p className="pa-t-small">Toward the garden fund</p>
</div>` },
  { name: "pa-tight", what: "For buttons your own CSS stacks with no gap (a picker's choices): on a phone each tap stays in its own button. It lays nothing out.",
    code: `<div className="pa-tight"><Button small>Mon</Button><Button small>Tue</Button></div>` },
];

/** A whole screen to start from (Kit v2.5 §7.2): what it is for, the parts it is built from, and a skeleton an applet
 *  copies and fills. Each is type-checked against the kit, held to the conformance rules and drawn live in the Parts
 *  applet as the parts' examples are; docs/SCREENS.md is made from these. `code` is the inside of its `Page`. */
export type Archetype = { name: string; for: string; from: string; page: { title: string; kicker?: string; wide?: boolean }; setup?: string; code: string };

export const ARCHETYPES: readonly Archetype[] = [
  { name: "Dashboard", for: "How am I doing: a budget, a week, a project.", page: { title: "Budget", wide: true },
    from: "`Lead` with a `Ring`, a `StatGrid`, `Bars` in a `Section`, a short `List` of what needs you, side by side in `pa-cols`",
    setup: `const spent = 1204, budget = 1500;
const byCategory = [
  { label: "Groceries", value: 412, limit: 380 },
  { label: "Transport", value: 96, limit: 150 },
  { label: "Eating out", value: 140, limit: 200 },
  { label: "Home", value: 556, limit: 770 },
];`,
    code: `<Lead kicker="December" title="Spent so far" value={num.money(spent, "USD")}
  note={\`\${num.money(budget - spent, "USD")} left of \${num.money(budget, "USD")}, with 12 days to go.\`}
  media={<Ring value={spent} of={budget} label={\`\${num.percent(spent / budget)} of the month's budget spent\`}><span className="pa-t-head">{num.percent(spent / budget)}</span></Ring>}
  actions={<Button kind="primary" icon="plus">Add a spend</Button>} />
<StatGrid label="This month" items={[
  { key: "day", label: "A day", value: num.money(64, "USD"), delta: "8 less than November" },
  { key: "big", label: "Biggest", value: "Home" },
  { key: "over", label: "Over budget", value: 1, tone: "danger" },
]} />
<div className="pa-cols">
  <div data-span="7">
    <Section title="By category" note="Against each one's budget">
      <Bars across table label="Groceries is over its budget; the rest are under" format={(n) => num.money(n, "USD")} items={byCategory} />
    </Section>
  </div>
  <div data-span="5">
    <Section title="Needs you">
      <List rows={[
        { key: "phone", title: "Phone bill", meta: "Was due Friday", aside: num.money(45, "USD"), under: "Late" },
        { key: "dinner", title: "Split dinner with Sam", aside: num.money(32, "USD") },
      ]} />
    </Section>
  </div>
</div>` },
  { name: "Tracker", for: "Habits, a log, a streak: today's few things and how the weeks went.", page: { title: "Habits" },
    from: "`Lead` with a `Ring`, today's rows with `check` and `done` in a `Section`, `Days` for the weeks",
    setup: `const [done, setDone] = useState<Record<string, boolean>>({ stretch: true, read: true });
const habits = [
  { key: "stretch", title: "Stretch", meta: "12-day streak" },
  { key: "water", title: "Eight glasses of water" },
  { key: "read", title: "Read 20 pages" },
];
const count = habits.filter((h) => done[h.key]).length;`,
    code: `<Lead kicker={when.date(Date.now())} title="Done today" value={\`\${count} of \${habits.length}\`} note="A tick keeps a streak going."
  media={<Ring value={count} of={habits.length} label={\`Today: \${count} of \${habits.length} habits done\`}><span className="pa-t-head">{count}</span><span className="pa-t-label">of {habits.length}</span></Ring>} />
<Section title="Habits" aside={<Button small kind="quiet" icon="plus">Add</Button>}>
  <List rows={habits.map((h) => ({ ...h, check: !!done[h.key], done: !!done[h.key], onPress: () => setDone({ ...done, [h.key]: !done[h.key] }) }))} />
</Section>
<Section title="Last four weeks" note="A tile a day, deeper for more done">
  <Days label="Habits done a day" counts={[1, 2, 3, 2, 0, 3, 3, 2, 1, 3, 3, 2, 2, 3, 1, 0, 2, 3, 3, 3, 2, 1, 3, 2, 3, 3, 2, 2]} />
</Section>` },
  { name: "Board", for: "Stages of work: what is waiting, what is being done, what is done.", page: { title: "Studio", wide: true },
    from: "a `plain` `Lead` (an opening with no box) with how far along, a `ChipGroup` to narrow it, the `Board` with `onMove`, and a `Drawer` with the card's `Facts`",
    setup: `const [who, setWho] = useState("all");
const [open, setOpen] = useState<string | null>(null);
const [jobs, setJobs] = useState([
  { key: "poster", title: "Seed swap poster", meta: "For Dec 28", stage: "doing", who: "me", tags: ["Print"] },
  { key: "zine", title: "Cargo bike zine", meta: "Ines's idea", stage: "ideas", who: "ines", tags: [] as string[] },
  { key: "signs", title: "Hall signage", meta: "Waiting on sizes", stage: "ideas", who: "me", tags: ["Print"], tone: "warning" as const },
  { key: "brand", title: "Fernhill shop rebrand", meta: "Sent Monday", stage: "done", who: "ines", tags: ["Client"] },
]);
const stages = [{ key: "ideas", title: "Ideas" }, { key: "doing", title: "Doing", tone: "info" as const }, { key: "done", title: "Done", tone: "success" as const }];
const shown = jobs.filter((j) => who === "all" || j.who === who);
const job = jobs.find((j) => j.key === open);
const done = jobs.filter((j) => j.stage === "done").length;`,
    code: `<Lead plain kicker="December" title="Done this month" value={\`\${done} of \${jobs.length}\`} note="One waiting on sizes from the hall." />
<ChipGroup label="Whose" value={who} onChange={setWho} options={[
  { value: "all", label: "Everyone", count: jobs.length },
  { value: "me", label: "Mine" },
  { value: "ines", label: "Ines's" },
]} />
<Board label="Studio work by stage" onMove={(key, stage) => setJobs(jobs.map((j) => (j.key === key ? { ...j, stage } : j)))}
  columns={stages.map((st) => ({ ...st, items: shown.filter((j) => j.stage === st.key).map((j) => ({ ...j, onPress: () => setOpen(j.key) })) }))} />
<Drawer open={!!job} onClose={() => setOpen(null)} title={job?.title}>
  <Facts items={[
    { label: "Stage", value: stages.find((st) => st.key === job?.stage)?.title },
    { label: "Whose", value: job?.who === "me" ? "Mine" : "Ines's" },
    { label: "Note", value: job?.meta },
  ]} />
</Drawer>` },
  { name: "Collection", for: "Recipes, books, places: things to browse, find and open.", page: { title: "Shelf", wide: true },
    from: "`Search`, a `ChipGroup` of kinds, `Card`s with `onPress` (and `media` for a cover) in a `pa-grid`, an `Empty` with its first action",
    setup: `const [q, setQ] = useState("");
const [shelf, setShelf] = useState("reading");
const books = [
  { key: "1", title: "The Overstory", author: "Richard Powers", shelf: "reading", note: "Page 212 of 502" },
  { key: "2", title: "Piranesi", author: "Susanna Clarke", shelf: "reading", note: "Page 40 of 272" },
  { key: "3", title: "Braiding Sweetgrass", author: "Robin Wall Kimmerer", shelf: "want", note: "From Ines" },
];
const shown = books.filter((b) => b.shelf === shelf && b.title.toLowerCase().includes(q.toLowerCase()));`,
    code: `<Search label="Search the shelf" value={q} onChange={setQ} onSearch={setQ} />
<ChipGroup label="Shelf" value={shelf} onChange={setShelf} options={[
  { value: "reading", label: "Reading", count: 2 },
  { value: "want", label: "Want", count: 1 },
  { value: "read", label: "Read", count: 0 },
]} />
{shown.length ? (
  <div className="pa-grid">
    {shown.map((b) => <Card key={b.key} kicker={b.author} title={b.title} footer={b.note} onPress={() => {}} />)}
  </div>
) : (
  <Empty icon="book-open" title="Nothing on this shelf" action={{ label: "Add a book", onPress: () => {} }}>Books you finish move here.</Empty>
)}` },
  { name: "Record", for: "One thing in full: a client, a plant, a trip. Its note, its facts, what happened.", page: { title: "Clients", wide: true },
    from: "`Split`: a `List` of them, and the one open as its `Note` (its name and words), its `Facts` and a `Section` with its `Timeline`",
    setup: `const [open, setOpen] = useState<string | null>("ines");
const day = 86_400_000;
const clients = [
  { key: "ines", name: "Ines Marlow", what: "Garden co-op", since: "March 2024", next: when.ymd(Date.now() + 3 * day), notes: "Prefers mornings. Invoices **net 30**.\\n\\n- [ ] Send the spring quote" },
  { key: "sam", name: "Sam Okafor", what: "Print shop", since: "June 2025", next: when.ymd(Date.now() + 18 * day), notes: "Wants proofs as PDF." },
];
const c = clients.find((x) => x.key === open);`,
    code: `<Split open={!!c} onBack={() => setOpen(null)} empty={<Empty icon="user" title="Pick a client">Their notes, facts and history open here.</Empty>}
  list={<List label="Clients" rows={clients.map((x) => ({ key: x.key, title: x.name, meta: x.what, current: x.key === open, onPress: () => setOpen(x.key) }))} />}
  detail={c && (
    <>
      <Note path={\`Clients/\${c.name}\`} body={c.notes} />
      <Facts columns={3} items={[
        { label: "Client since", value: c.since, icon: "calendar" },
        { label: "Next call", value: when.until(c.next), icon: "phone" },
        { label: "Works with", value: c.what, icon: "briefcase" },
      ]} />
      <Section title="History">
        <Timeline label={\`History with \${c.name}\`} items={[
          { key: "quote", at: when.ymd(Date.now() - 2 * day), title: "Sent the winter quote", icon: "send" },
          { key: "call", at: when.ymd(Date.now() - 9 * day), title: "Call about the spring beds", meta: "40 minutes", icon: "phone" },
          { key: "paid", at: when.ymd(Date.now() - 30 * day), title: "Invoice paid", icon: "receipt", tone: "success" },
        ]} />
      </Section>
    </>
  )} />` },
  { name: "Feed", for: "A journal, a log, notes over time: the newest first, grouped by day, and a way to add one.", page: { title: "Journal" },
    from: "`Write` to add one (`dock` on a screen of its own), then a `Timeline`, newest first, under a heading a day",
    setup: `const [text, setText] = useState("");
const hour = 3_600_000;
const entries = [
  { key: "3", at: Date.now() - 2 * hour, title: "Walked the long way home", meta: "The light on the river." },
  { key: "2", at: Date.now() - 26 * hour, title: "Seed swap", meta: "Traded beans for kale." },
  { key: "1", at: Date.now() - 30 * hour, title: "Fixed the gate" },
];`,
    code: `<Write label="Write an entry" value={text} onChange={setText} onSend={() => setText("")} placeholder="What happened?" />
<Timeline label="Journal, newest first" items={entries.map((e) => ({ ...e, onPress: () => {} }))} />` },
  { name: "Planner", for: "Dates ahead: what is on which day, and what is late.", page: { title: "Plans", wide: true },
    from: "a `Callout` for what is late, the `Month` with a count a day, and an agenda `List` beside it, in `pa-cols`",
    setup: `const day = 86_400_000;
const on = (n: number) => when.ymd(Date.now() + n * day);
const [picked, setPicked] = useState(on(0));
const [month, setMonth] = useState(picked.slice(0, 7));
const plans = [
  { key: "dentist", day: on(-2), title: "Book the dentist", late: true },
  { key: "swap", day: on(0), title: "Seed swap", meta: "10 AM at the library" },
  { key: "call", day: on(2), title: "Call Sam about the quote" },
  { key: "garlic", day: on(5), title: "Plant the garlic", meta: "Before the frost" },
];
const counts: Record<string, number> = {};
for (const p of plans) counts[p.day] = (counts[p.day] ?? 0) + 1;
const late = plans.filter((p) => p.late);
const ahead = plans.filter((p) => !p.late && p.day >= picked);
const show = (d: string) => { setPicked(d); setMonth(d.slice(0, 7)); };`,
    code: `{late.length > 0 && (
  <Callout tone="warning" title="Late" action={{ label: "Show the day", onPress: () => show(late[0].day) }}>
    {late[0].title} was for {when.day(late[0].day)}.
  </Callout>
)}
<div className="pa-cols">
  <div data-span="7">
    <Month label="Plans by day" month={month} onMonth={setMonth} counts={counts} selected={picked} onSelect={setPicked}
      marks={Object.fromEntries(late.map((p) => [p.day, "danger" as const]))} />
  </div>
  <div data-span="5">
    <Section title={when.day(picked)} note="And what comes after">
      {ahead.length ? (
        <List rows={ahead.map((p) => ({ key: p.key, title: p.title, meta: p.meta, aside: when.until(p.day), onPress: () => show(p.day) }))} />
      ) : (
        <Empty icon="calendar" title="Nothing ahead" action={{ label: "Add a plan", onPress: () => {} }}>Plans you add show here by their day.</Empty>
      )}
    </Section>
  </div>
</div>` },
  { name: "Form", for: "Adding or setting up one thing: a few choices, grouped, and one action.", page: { title: "New habit" },
    from: "`Section`s of `Field`, `Choice` and `Switch`, one primary `Button`, and `Said` for what it did",
    setup: `const [name, setName] = useState("");
const [often, setOften] = useState("daily");
const [remind, setRemind] = useState(true);
const [said, setSaid] = useState("");`,
    code: `<Section title="The habit">
  <Field label="Name" value={name} onChange={setName} placeholder="Stretch for ten minutes" />
  <Choice label="How often" value={often} onChange={setOften} options={[
    { value: "daily", label: "Daily", says: "Every day counts toward the streak." },
    { value: "weekdays", label: "Weekdays", says: "Weekends don't break it." },
    { value: "weekly", label: "Weekly", says: "Once a week, any day." },
  ]} />
</Section>
<Section title="Reminders">
  <Switch label="Remind me" says="At 8 in the morning, until it is done." checked={remind} onChange={setRemind} />
</Section>
<div className="pa-actions">
  <Button kind="primary" disabled={!name.trim()} onClick={() => setSaid(\`\${name.trim()} is on your list.\`)}>Add the habit</Button>
</div>
<Said then="It shows under Habits.">{said}</Said>` },
];
