// The parts catalogue: every part the kit gives an applet, said once. For each: what it is, when to use it, what to use
// instead, and a small example that the app really draws. Everything that lists the parts is made from this file
// (scripts/catalogue.ts): docs/COMPONENTS.md, which the docs site and an AI read as markdown, and applets/parts.tsx,
// the Parts applet the app shows at Settings › Your AI › Parts for building applets. The props come from applets/parachute.d.ts,
// so a prop is never written twice. catalogue.test.tsx fails when a part of the kit (PART_NAMES) is missing here, when
// either file is stale, when an example doesn't type-check against the kit's types, or when one goes around the kit.
//
// To add a part to the kit: docs/COMPONENTS.md, "Adding a part".
import type { PartName } from "../applet/kits/modules.ts";

export const GROUPS = ["The screen", "Showing things", "Taking words", "Actions", "States", "Notes and links", "Time and state"] as const;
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
  { name: "Page", group: "The screen", live: false, given: `const load = () => {}; const rows = [{ title: "The Overstory" }];`, why: "the Parts page is itself a Page (its title, its width and its margins)",
    what: "The applet's screen: its title, one width and margin, a way back, pull to read again.",
    use: "Start every applet with it. Give `onRefresh` your load function; `wide` for a board or a table on a computer.",
    instead: "Never a main element or a page title of your own.",
    code: `<Page title="Reading" kicker="Shelf" aside={<Button small>Sort</Button>} onRefresh={load}>
  <List label="Reading" rows={rows} />
</Page>` },
  { name: "Tabs", group: "The screen",
    what: "Places to switch between in one screen. The one shown is marked.",
    use: "A few views of the same things (Open, Done; Want, Reading, Finished). More than fit scroll sideways.",
    instead: "Not for filters that combine, and not for navigation between applets.",
    setup: `const [tab, setTab] = useState("reading");`,
    code: `<Tabs label="Shelves" current={tab} onChange={setTab}
  tabs={[{ key: "reading", label: "Reading", count: 2 }, { key: "want", label: "Want to read" }, { key: "read", label: "Read" }]} />` },
  { name: "Drawer", group: "The screen",
    what: "A panel that rises from the foot of the screen over the page.",
    use: "A record's detail, a short form or a choice, opened from a row. It follows the finger and gives focus back.",
    instead: "Not a second screen: a long form or a reading view is a screen of its own (hold `onBack`).",
    setup: `const [open, setOpen] = useState(false);`,
    code: `<Button onClick={() => setOpen(true)}>Open the drawer</Button>
<Drawer open={open} onClose={() => setOpen(false)} title="The Overstory">
  <p>Richard Powers. Page 212 of 502.</p>
  <div className="pa-actions">
    <Button kind="primary" onClick={() => setOpen(false)}>Finished</Button>
    <Button kind="quiet" onClick={() => setOpen(false)}>Close</Button>
  </div>
</Drawer>` },
  { name: "Pages", group: "The screen", live: false, given: `const messages = [{ id: "1", text: "Hello" }];`, why: "it fills the room its box gives it, so it needs a screen of its own",
    what: "A part of a screen that scrolls on its own: a talk between a head and the line you write in.",
    use: "Only for a part of a screen that scrolls on its own, under a head that stays: a conversation. A whole screen that opens at its newest is `<Page start=\"last\">`; every other screen scrolls as a `Page`.",
    code: `<Pages start="last">
  {messages.map((m) => <p key={m.id}>{m.text}</p>)}
</Pages>` },

  // ── showing things ──
  { name: "List", group: "Showing things",
    what: "Things of a kind, as rows under a label.",
    use: "Any list: tasks, clients, books, orders. A row has a title, a line under it (`meta`), a word at the right (`aside`), a mark (`glyph`), a box to tick (`check`), a count (`badge`), and words across its foot for what wants the person (`under`). A row with `onPress` is a button; one that opens a page of its own says so with `go` (a ›), and its `aside` says what is set there now.",
    instead: "Never a list element of your own, and never one `Card` per row. A status is a word in `aside` or `meta`, not a coloured pill.",
    code: `<List label="Reading · 2" rows={[
  { key: "1", title: "The Overstory", meta: "Richard Powers", aside: "p. 212", glyph: "❧", onPress: () => {} },
  { key: "2", title: "Braiding Sweetgrass", meta: "Robin Wall Kimmerer", badge: 3, strong: true, onPress: () => {} },
  { key: "3", title: "Return the library copy", check: false, under: "Late", onPress: () => {} },
]} />` },
  { name: "Card", group: "Showing things",
    what: "A block that stands apart from the rows around it, with a title.",
    use: "A summary, the one thing to decide, a figure that matters. Buttons in it go in a `pa-actions` row.",
    instead: "Use few: rows are a `List`, not cards. For cards side by side, put them in a `pa-grid`.",
    code: `<Card title="Seed order">
  <p>Rye, late kale, the striped beans from last year.</p>
  <div className="pa-actions"><Button small kind="primary">Send it</Button><Button small>Later</Button></div>
</Card>` },
  { name: "Table", group: "Showing things",
    what: "Records as rows and columns. The first column stays in view; a header can sort.",
    use: "When the columns are the point: orders with a total and a date, figures to compare.",
    instead: "On a phone a `List` reads better for anything with fewer than three columns.",
    code: `<Table label="Orders" columns={[{ key: "customer", label: "Customer" }, { key: "placed", label: "Placed" }, { key: "total", label: "Total", align: "end" }]}
  rows={[
    { key: "1041", cells: { customer: "June Halloran", placed: "Nov 29", total: "64.50" }, onPress: () => {} },
    { key: "1040", cells: { customer: "Chidi Abara", placed: "Nov 28", total: "18.00" }, onPress: () => {} },
  ]} />` },
  { name: "Fields", group: "Showing things",
    what: "A record's fields, name and value, each changed where it stands.",
    use: "A record's detail or a short form over its fields: a choice, a number, a date, yes or no, a line of text. `onSave(name, value)` runs on Enter or on leaving a field, and on the pick for a choice. Say what went wrong in it (a `toast`) and throw: a rejection puts the old value back.",
    instead: "Not for a note's body or a long answer: that is `Write`.",
    code: `<Fields label="This book" onSave={() => {}} fields={[
  { name: "status", kind: "choice", choices: ["want", "reading", "finished"], value: "reading" },
  { name: "pages", kind: "number", value: 502 },
  { name: "lent", label: "Lent out", kind: "yesno", value: false },
]} />` },
  { name: "Days", group: "Showing things",
    what: "What happened, a day at a time: a strip of marks, weeks set apart, today marked.",
    use: "A habit's last four weeks, a streak, how often something was written. Give `counts` (one number a day, today last) or `times`. With `inline` it sits in a row's `meta`.",
    instead: "It shows; it is not a control. The kit has no progress bar: say progress in words (\"3 of 5 this week\") or with `Days`.",
    code: `<Days counts={[1, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1, 0, 1, 1, 1, 0, 1, 1, 1, 1, 1, 0, 1, 1, 1, 1, 1]} label="Stretching, the last four weeks" />` },

  // ── taking words ──
  { name: "Field", group: "Taking words",
    what: "One line to write on, with its one action.",
    use: "Adding a thing by name: a task, a book, a client. `onAction(text)` runs on the button or Enter, and the line clears itself.",
    instead: "Never a raw input. Several values at once are `Fields`; more than a line is `Write`.",
    code: `<Field label="Add a book" placeholder="A title" action="Add" onAction={(title) => toast(\`Added \${title}\`)} />` },
  { name: "Write", group: "Taking words",
    what: "A box to write in, and its action.",
    use: "A note, a message, a longer answer. `line` makes it one line that grows; `dock` pins it at the foot of the screen, as a chat's box.",
    instead: "Never a raw textarea.",
    setup: `const [draft, setDraft] = useState("");`,
    code: `<Write label="A note about it" labelled value={draft} onChange={setDraft} onSend={() => { toast("Kept"); setDraft(""); }} send="Keep" />` },
  { name: "Search", group: "Taking words",
    what: "A search box. Enter searches; emptying it searches for nothing.",
    use: "Finding among more rows than fit a screen. With `live`, it searches at each pause in typing.",
    setup: `const [found, setFound] = useState("");`,
    code: `<Search label="Search the shelf" placeholder="Search" live={300} onSearch={setFound} />
<p>{found ? \`Looking for “\${found}”\` : "Nothing typed yet."}</p>` },
  { name: "Record", group: "Taking words", live: false, given: `const [text, setText] = useState(""); const send = () => {};`, why: "it opens the app's recorder, which an applet reaches only with `reach: [voice]` on its card",
    what: "The microphone button: the app's own recorder.",
    use: "A voice note. `onRecorded({ bytes, type, duration })` runs on Send; hand it to `voiceNote` to make it a note the hub transcribes.",
    instead: "Never the browser's microphone: the frame has none.",
    code: `<Write label="Say something" value={text} onChange={setText} onSend={send} send="Send">
  <Record onRecorded={(r) => voiceNote(r, (body) => vault.createRecord({ path: \`Journal/\${when.path(Date.now())}\`, body }))} />
</Write>` },

  // ── actions ──
  { name: "Button", group: "Actions",
    what: "A button in the app's look.",
    use: "`primary` for the one main action of a screen; plain (the default) for the rest; `quiet` for a way out. `small` inside a row or a card. It takes `onClick`.",
    instead: "Never a raw button element, and never a colour of your own on one. Side by side, they go in a `pa-actions` row.",
    code: `<div className="pa-actions">
  <Button kind="primary" onClick={() => toast("Saved")}>Save</Button>
  <Button>Later</Button>
  <Button kind="quiet">Cancel</Button>
  <Button small>Small</Button>
</div>` },
  { name: "toast", group: "Actions",
    what: "A short word after an action, rising at the foot of the screen and gone by itself.",
    use: "Saying what a tap did: \"Saved\", \"Not sent: offline\". With `{ error: true }` for what failed after an action.",
    instead: "Not for what failed while reading: that is `Problem`, which stays and offers Try again.",
    code: `<div className="pa-actions">
  <Button onClick={() => toast("Saved")}>Say it worked</Button>
  <Button onClick={() => toast("Not saved: it changed somewhere else", { error: true })}>Say it failed</Button>
</div>` },

  { name: "Choice", group: "Actions",
    what: "One of two to four, side by side, with a line under it saying what the chosen one does.",
    use: "A setting: light or dark, how often, which view. Each option may say what it does (`says`), so the choice explains itself before and after the tap.",
    instead: "More than four, or options with long words: a `List` of rows with `check`. Never radios of your own.",
    setup: `const [motion, setMotion] = useState<"flowing" | "still">("flowing");`,
    code: `<Choice label="Motion" value={motion} onChange={setMotion} options={[
  { value: "flowing", label: "Flowing", says: "Sheets rise and pages ease in, briefly." },
  { value: "still", label: "Still", says: "Nothing moves." },
]} />` },
  { name: "Said", group: "Actions",
    what: "The one line that says what a tap just did, under the thing tapped.",
    use: "After a change that stays on the screen: a setting, a form you keep using. In ink with a tick; `then` says what follows, quieter.",
    instead: "After an action that leaves the screen or finishes a task, `toast`. While reading, `Loading`. Never a status line of your own.",
    setup: `const [said, setSaid] = useState("");`,
    code: `<div>
  <Button onClick={() => setSaid("Saved to Inbox.")}>Keep it</Button>
  <Said then="It shows in Vault.">{said}</Said>
</div>` },

  // ── states ──
  { name: "Empty", group: "States",
    what: "What shows when there is nothing yet: a sprig and a line.",
    use: "An empty list. Say what to do next, in the person's words.",
    code: `<Empty>No books yet. Add one above, or ask your AI.</Empty>` },
  { name: "Loading", group: "States",
    what: "The quiet line while something is read.",
    use: "While the first read is on its way. It shows only after 300 ms, so a quick read never flashes it.",
    instead: "Never a line or a spinner of your own.",
    code: `<Loading>Reading the shelf…</Loading>` },
  { name: "Problem", group: "States",
    what: "What went wrong, said once, with Try again.",
    use: "A read that failed. Your words first; the error's own words sit under Details.",
    instead: "After an action that failed, a `toast` with `{ error: true }`.",
    code: `<Problem error={new Error("The vault didn't answer (timeout)")} onRetry={() => toast("Trying again")}>Couldn't read the shelf.</Problem>` },

  // ── notes and links ──
  { name: "Note", group: "Notes and links",
    what: "A note's text as the app's note view draws it: markdown, and typed notes as their type.",
    use: "Showing a record's body. Give its `id` and its attached pictures are drawn; give `tags` and `fields` so a typed note draws as its type.",
    instead: "Never render markdown yourself.",
    code: `<Note path="Recipes/Rye bread" body={"## Rye bread\\n\\nMix 500 g rye with water and **rest it overnight**.\\n\\n- [ ] Feed the starter\\n- [x] Buy caraway"} />` },
  { name: "MailBody", group: "Notes and links",
    what: "A message's body as a good mail app draws it, its HTML made safe.",
    use: "Mail, or any text or HTML that came from someone else. Its addresses are links (they open with `links` on the card), a quoted reply is folded, and web pictures wait for the person's yes.",
    code: `<MailBody text={"Hello Dana,\\n\\nThe proofs are ready. Tell me which cover you want.\\n\\n> On Monday you wrote:\\n> Send them when they're ready."} />` },
  { name: "Link", group: "Notes and links", live: false, why: "it asks the app where a note lives, which an applet does with `open` on its card",
    what: "One link to a note or a web address.",
    use: "Naming a note inside your own words. A note opens in the app; a web address in the browser (with `links`).",
    instead: "Never an anchor of your own. To open a row's record, `link.open(record)` in its `onPress`.",
    code: `<p>See <Link to="[[Rye bread]]" from="Recipes/Index">the rye bread</Link> for the timings.</p>` },
  { name: "Linked", group: "Notes and links", live: false, why: "it asks the app where each note lives, which an applet does with `open` on its card",
    what: "Plain text with the links in it drawn as `Link`s.",
    use: "A message or a line someone wrote that may name notes. With `web`, its web addresses too.",
    code: `<Linked text="Proofs are in [[Autumn catalogue]]; the brief is at https://example.com/brief" web />` },
  { name: "link", group: "Notes and links", live: false, given: `const books = [{ id: "1", path: "Books/The Overstory" }];`, why: "it opens notes in the app, which an applet does with `open` on its card",
    what: "The links as calls: open a note, follow a link, find the links in text.",
    use: "`link.open(record)` in a row's `onPress` opens that note in the app. `link.follow(target, { from })` follows a link as written.",
    code: `<List label="Books" rows={books.map((b) => ({ key: b.id, title: b.path.replace("Books/", ""), onPress: () => link.open(b) }))} />` },

  // ── time and state ──
  { name: "when", group: "Time and state",
    what: "Dates and times, said one way in every applet, in the person's language.",
    use: "Every date and time you show. `when.short` for a row's `aside`, `when.day` for a heading, `when.ago` for how long since. A date alone (`\"2026-11-21\"`) is that day on this device.",
    instead: "Never the browser's own date formatting (`toLocaleDateString`, `Intl`, `getHours`) or a slice of an ISO string.",
    setup: `const t = Date.now() - 26 * 60 * 60 * 1000;`,
    code: `<List label="One time, six ways" rows={[
  { key: "short", title: "when.short(t)", aside: when.short(t) },
  { key: "day", title: "when.day(t)", aside: when.day(t) },
  { key: "date", title: "when.date(t)", aside: when.date(t) },
  { key: "time", title: "when.time(t)", aside: when.time(t) },
  { key: "ago", title: "when.ago(t)", aside: when.ago(t) },
  { key: "full", title: "when.full(t)", aside: when.full(t) },
]} />` },
  { name: "useSaved", group: "Time and state",
    what: "`useState` that the app keeps on this device.",
    use: "A draft, the tab it was on, the item open: anything that should be there when the applet opens again.",
    instead: "Never the browser's own storage: the frame has none. What should follow the person to another device is a field on a record.",
    setup: `const [count, setCount] = useSaved("catalogue-count", 0);`,
    code: `<div className="pa-actions">
  <Button onClick={() => setCount(count + 1)}>Count one more</Button>
  <span>{count} so far</span>
</div>` },
  { name: "useTheme", group: "Time and state",
    what: "The person's look as values: its colours, `scheme`, `density`, `motion`.",
    use: "Rarely: when code, not CSS, needs a value (a canvas, a chart). CSS reads the same values as variables (`var(--accent)`).",
    setup: `const theme = useTheme();`,
    code: `<p>{theme ? \`This screen is \${theme.scheme}, \${theme.density}, \${theme.motion}.\` : "Asking the app for the look…"}</p>` },
  { name: "still", group: "Time and state",
    what: "Whether nothing should move now: reduced motion, an e-paper screen, a still theme.",
    use: "Before any motion your own code makes (a drag, `requestAnimationFrame`). CSS on the theme's times needs nothing: they are 0 then.",
    code: `<p>{still() ? "Nothing moves on this screen." : "This screen may move."}</p>` },
  { name: "voiceNote", group: "Time and state", live: false, why: "it writes a record and attaches the recording, so it needs a vault",
    what: "A recording made a note: the record is created, the sound attached, the hub asked for its words.",
    use: "In `Record`'s `onRecorded`. `create(body)` makes the record at a path of yours.",
    code: `<Record onRecorded={(r) => voiceNote(r, (body) => vault.createRecord({ path: \`Journal/\${when.path(Date.now())}\`, body }))} />` },
  { name: "useTranscripts", group: "Time and state", live: false, given: `const notes = [{ id: "1", body: "Words" }]; const load = () => {};`, why: "it reads records again while the hub writes a voice note's words, so it needs a vault",
    what: "While a voice note waits for its words: reads again a few times, and says the line to show meanwhile.",
    use: "With `voiceNote`, on the list that shows the new note: `say(body)` is the waiting line (or null once the words are in), `strip(body)` the text without the hub's marker.",
    setup: `const words = useTranscripts(notes.map((n) => n.body), load);`,
    code: `<List label="Notes" rows={notes.map((n) => ({ key: n.id, title: words.say(n.body) ?? words.strip(n.body) }))} />` },
];

/** The class names an applet lays things out with, with no CSS of its own. Each is a rule in parts.css. */
export const LAYOUT: readonly { name: string; what: string; code: string }[] = [
  { name: "pa-actions", what: "Buttons side by side, wrapping when there is no room: a card's, a drawer's, a form's.",
    code: `<div className="pa-actions"><Button kind="primary">Save</Button><Button kind="quiet">Cancel</Button></div>` },
  { name: "pa-grid", what: "Lists or cards side by side when there is room (about 280 px each), one under another on a phone. With `Page wide` for a board.",
    code: `<div className="pa-grid">
  <Card title="In progress"><p>2 projects</p></Card>
  <Card title="Overdue"><p>1 project</p></Card>
  <Card title="Budget"><p>4,500</p></Card>
</div>` },
  { name: "pa-tight", what: "For a box where your own CSS stacks buttons with no gap between them (a picker's choices): on a phone each button's tap stays inside its own box, so none takes its neighbour's. It lays nothing out itself.",
    code: `<div className="pa-tight"><Button small>Mon</Button><Button small>Tue</Button></div>` },
];
