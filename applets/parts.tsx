// Parts: every part of the kit, drawn live with made-up content, with when to use it, its props and the code.
// MADE FROM src/kit/catalogue.ts by `npm run catalogue` (src/kit/catalogue.gen.ts). Don't edit this file: change the
// catalogue, or the part's types in applets/parachute.d.ts, and run it again. src/kit/catalogue.test.tsx fails when
// this file is stale. The app shows it at Applets › Parts for building applets; it asks for nothing of the vault (the
// app hands it the names of the person's own components in `ready`).
import { type ReactNode, useEffect, useState } from "react";
import { Button, Card, ChipGroup, Choice, Days, Drawer, Empty, Field, Fields, Figure, Icon, List, Loading, Mark, Markdown, Meter, Note, Page, Problem, ready, Row, Said, Search, Split, StatGrid, still, Switch, Table, Tabs, Tag, toast, useSaved, useTheme, when, Write } from "parachute";

function TabsExample() {
  const [tab, setTab] = useState("reading");
  return (
    <>
      <Tabs label="Shelves" current={tab} onChange={setTab}
        tabs={[{ key: "reading", label: "Reading", icon: "book-open", count: 2 }, { key: "want", label: "Want" }, { key: "read", label: "Read" }]} />
    </>
  );
}

function DrawerExample() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Open the drawer</Button>
      <Drawer open={open} onClose={() => setOpen(false)} title="The Overstory">
        <p>Richard Powers. Page 212 of 502.</p>
        <div className="pa-actions">
          <Button kind="primary" onClick={() => setOpen(false)}>Finished</Button>
          <Button kind="quiet" onClick={() => setOpen(false)}>Close</Button>
        </div>
      </Drawer>
    </>
  );
}

function SplitExample() {
  const [picked, setPicked] = useState<string | null>("1");
  return (
    <>
      <Split open={!!picked} onBack={() => setPicked(null)} empty={<Empty icon="file-text">Pick a note.</Empty>}
        list={<List label="Notes" rows={[{ key: "1", title: "Garden plan", current: picked === "1", onPress: () => setPicked("1") }]} />}
        detail={<Card title="Garden plan"><p>Plant rye and late kale.</p></Card>} />
    </>
  );
}

function ListExample() {
  return (
    <>
      <List label="Reading · 2" rows={[
        { key: "1", title: "The Overstory", meta: "Richard Powers", aside: "p. 212", icon: "book-open", onPress: () => {} },
        { key: "2", title: "Braiding Sweetgrass", meta: "Robin Wall Kimmerer", badge: 3, strong: true, onPress: () => {} },
        { key: "3", title: "Return the library copy", check: false, under: "Late", onPress: () => {} },
      ]} />
    </>
  );
}

function CardExample() {
  return (
    <>
      <Card title="Seed order">
        <p>Rye, late kale, the striped beans from last year.</p>
        <div className="pa-actions"><Button small kind="primary">Send it</Button><Button small>Later</Button></div>
      </Card>
    </>
  );
}

function TableExample() {
  return (
    <>
      <Table label="Orders" columns={[{ key: "customer", label: "Customer" }, { key: "placed", label: "Placed" }, { key: "total", label: "Total", align: "end" }]}
        rows={[
          { key: "1041", cells: { customer: "June Halloran", placed: "Nov 29", total: "64.50" }, onPress: () => {} },
          { key: "1040", cells: { customer: "Chidi Abara", placed: "Nov 28", total: "18.00" }, onPress: () => {} },
        ]} />
    </>
  );
}

function FieldsExample() {
  return (
    <>
      <Fields label="This book" onSave={() => {}} fields={[
        { name: "status", kind: "choice", choices: ["want", "reading", "finished"], value: "reading" },
        { name: "pages", kind: "number", value: 502 },
        { name: "lent", label: "Lent out", kind: "yesno", value: false },
      ]} />
    </>
  );
}

function DaysExample() {
  return (
    <>
      <Days counts={[1, 0, 1, 2, 0, 1, 3, 2, 1, 0, 1, 2, 0, 1, 1, 2, 0, 1, 3, 1, 2, 1, 0, 1, 2, 1, 3, 2]} label="Stretching, last 4 weeks" />
    </>
  );
}

function IconExample() {
  return (
    <>
      <div className="pa-actions">
        <Icon name="sparkles" size={18} />
        <Icon name="folder-open" size={18} />
        <Icon name="calendar" size={18} />
        <Icon name="flame" size={18} />
      </div>
    </>
  );
}

function StatGridExample() {
  return (
    <>
      <StatGrid label="This week" items={[
        { key: "streak", label: "Streak", value: "12d", delta: "+3", icon: "flame", tone: "success" },
        { key: "done", label: "Today", value: "4 / 5", icon: "check" },
        { key: "due", label: "Overdue", value: 1, tone: "danger" },
      ]} />
    </>
  );
}

function MarkExample() {
  return (
    <>
      <div className="pa-actions">
        <Mark text="P" tone="accent" />
        <Mark icon="folder" tone="success" />
        <Mark text="JV" tone="info" size="lg" />
      </div>
    </>
  );
}

function FigureExample() {
  return (
    <>
      <Figure label="Budget remaining" value="4,500" note="Q4 garden fund" />
    </>
  );
}

function TagExample() {
  return (
    <>
      <div className="pa-actions">
        <Tag tone="success">Active</Tag>
        <Tag tone="warning">Pending</Tag>
        <Tag tone="danger">Blocked</Tag>
        <Tag wants>Overdue</Tag>
        <Tag>Paused</Tag>
      </div>
    </>
  );
}

function MeterExample() {
  return (
    <>
      <Card title="Stretch">
        <Row quiet><span>3 of 5 this week</span><Tag>12-day streak</Tag></Row>
        <Meter value={3} of={5} label="Stretch: 3 of 5 this week" />
      </Card>
    </>
  );
}

function RowExample() {
  return (
    <>
      <Row><strong>The Overstory</strong><Tag tone="accent">Reading</Tag></Row>
      <Row quiet><span>Richard Powers</span><span>p. 212 of 502</span></Row>
    </>
  );
}

function FieldExample() {
  return (
    <>
      <Field label="Add a book" placeholder="A title" action="Add" onAction={(title) => toast(`Added ${title}`)} />
      <Field label="Token" secret action="Save" onAction={() => toast("Saved")} />
    </>
  );
}

function WriteExample() {
  const [draft, setDraft] = useState("");
  return (
    <>
      <Write label="A note about it" labelled value={draft} onChange={setDraft} onSend={() => { toast("Kept"); setDraft(""); }} send="Keep" />
    </>
  );
}

function SearchExample() {
  const [found, setFound] = useState("");
  return (
    <>
      <Search label="Search the shelf" placeholder="Search" live={300} onSearch={setFound} />
      <p>{found ? `Looking for “${found}”` : "Nothing typed yet."}</p>
    </>
  );
}

function ButtonExample() {
  return (
    <>
      <div className="pa-actions">
        <Button kind="primary" icon="plus" onClick={() => toast("Saved")}>New</Button>
        <Button icon="share">Share</Button>
        <Button kind="quiet">Cancel</Button>
        <Button small>Small</Button>
      </div>
    </>
  );
}

function SwitchExample() {
  const [speakers, setSpeakers] = useState(true);
  return (
    <>
      <Switch checked={speakers} onChange={setSpeakers} label="Identify speakers" says="Separates voices in recordings." />
    </>
  );
}

function ChipGroupExample() {
  const [kind, setKind] = useState("book");
  return (
    <>
      <ChipGroup label="Note type" value={kind} onChange={setKind} options={[
        { value: "note", label: "Note", icon: "file-text" },
        { value: "book", label: "Book", icon: "book-open", count: 4 },
        { value: "journal", label: "Journal", icon: "calendar" },
      ]} />
    </>
  );
}

function toastCallExample() {
  return (
    <>
      <div className="pa-actions">
        <Button onClick={() => toast("Saved")}>Say it worked</Button>
        <Button onClick={() => toast("Not saved: it changed somewhere else", { error: true })}>Say it failed</Button>
      </div>
    </>
  );
}

function ChoiceExample() {
  const [motion, setMotion] = useState<"flowing" | "still">("flowing");
  return (
    <>
      <Choice label="Motion" value={motion} onChange={setMotion} options={[
        { value: "flowing", label: "Flowing", says: "Sheets rise and pages ease in, briefly." },
        { value: "still", label: "Still", says: "Nothing moves." },
      ]} />
    </>
  );
}

function SaidExample() {
  const [said, setSaid] = useState("");
  return (
    <>
      <div>
        <Button onClick={() => setSaid("Saved to Inbox.")}>Keep it</Button>
        <Said then="It shows in Vault.">{said}</Said>
      </div>
    </>
  );
}

function EmptyExample() {
  return (
    <>
      <Empty icon="book-open">No books yet. Add one above, or ask your AI.</Empty>
    </>
  );
}

function LoadingExample() {
  return (
    <>
      <Loading>Reading the shelf…</Loading>
    </>
  );
}

function ProblemExample() {
  return (
    <>
      <Problem error={new Error("The vault didn't answer (timeout)")} onRetry={() => toast("Trying again")}>Couldn't read the shelf.</Problem>
    </>
  );
}

function NoteExample() {
  return (
    <>
      <Note path="Recipes/Rye bread" body={"## Rye bread\n\nMix 500 g rye with water and **rest it overnight**.\n\n- [ ] Feed the starter\n- [x] Buy caraway"} />
    </>
  );
}

function MarkdownExample() {
  return (
    <>
      <Markdown compact text={"- Run:\n\n  ```sh\n  echo ok\n  ```"} />
    </>
  );
}

function whenCallExample() {
  const t = Date.now() - 26 * 60 * 60 * 1000;
  return (
    <>
      <List label="One time, six ways" rows={[
        { key: "short", title: "when.short(t)", aside: when.short(t) },
        { key: "day", title: "when.day(t)", aside: when.day(t) },
        { key: "date", title: "when.date(t)", aside: when.date(t) },
        { key: "time", title: "when.time(t)", aside: when.time(t) },
        { key: "ago", title: "when.ago(t)", aside: when.ago(t) },
        { key: "full", title: "when.full(t)", aside: when.full(t) },
      ]} />
    </>
  );
}

function useSavedCallExample() {
  const [count, setCount] = useSaved("catalogue-count", 0);
  return (
    <>
      <div className="pa-actions">
        <Button onClick={() => setCount(count + 1)}>Count one more</Button>
        <span>{count} so far</span>
      </div>
    </>
  );
}

function useThemeCallExample() {
  const theme = useTheme();
  return (
    <>
      <p>{theme ? `This screen is ${theme.scheme}, ${theme.density}, ${theme.motion}.` : "Asking the app for the look…"}</p>
    </>
  );
}

function stillCallExample() {
  return (
    <>
      <p>{still() ? "Nothing moves on this screen." : "This screen may move."}</p>
    </>
  );
}

function paActionsCallExample() {
  return (
    <>
      <div className="pa-actions"><Button kind="primary">Save</Button><Button kind="quiet">Cancel</Button></div>
    </>
  );
}

function paGridCallExample() {
  return (
    <>
      <div className="pa-grid">
        <List label="Doing" rows={[{ key: "1", title: "Seed swap poster" }, { key: "2", title: "Fernhill shop rebrand" }]} />
        <List label="Ideas" rows={[{ key: "3", title: "Cargo bike zine" }, { key: "4", title: "Hall signage" }]} />
      </div>
    </>
  );
}

function paTightCallExample() {
  return (
    <>
      <div className="pa-tight"><Button small>Mon</Button><Button small>Tue</Button></div>
    </>
  );
}

type Part = { name: string; group: string; level: number; what: string; use: string; instead: string; detail: string; why: string; code: string; props: string[][]; Example: (() => ReactNode) | null };
const PARTS: Part[] = [
  { name: "Page", group: "The screen", level: 1, what: "The applet's screen: its title, one width and margin, a way back, pull to read again.", use: "Start every applet with it. Give `onRefresh` your load function; `wide` for a board or a table on a computer.", instead: "Never a main element or a page title of your own.", detail: "The applet's screen: a column that scrolls, as any phone app's ([LOOK.md](LOOK.md)); one width and margin for every applet (`--measure`: 760 px), its title in the display serif on the type scale (a small `kicker` above, `aside` at its right, `back: { label, onPress }` a way back above it: the older way; a screen of your own uses `onBack`, which the app's bar names, and Parachute's own Vault has no `back` since 12-01), with `onRefresh` pull down at the top to read again (and the page is drawn at once from what it read before, then `onRefresh` runs again by itself when the vault's answer differs: `onFresh`). Offline, while it shows what the app kept of the vault, one quiet line above it says so and from when (*Offline · as of 10:42 AM*: `reach`). `wide` lets it grow to 1240 px on a computer, for a board or a table; put what sits side by side in a `<div className=\"pa-grid\">`. `start=\"first\"` opens it at its top each time it is shown (a home), `start=\"last\"` at its foot (the newest). `scroll` is kept for applets written when places turned like pages (level 7, 11-22 to 11-23); every page scrolls now.", why: "the Parts page is itself a Page",
    code: "<Page title=\"Reading\" kicker=\"Shelf\" aside={<Button small>Sort</Button>} onRefresh={load}>\n  <List label=\"Reading\" rows={rows} />\n</Page>",
    props: [["title?","ReactNode"],["kicker?","ReactNode"],["aside?","ReactNode"],["back?","{ label: string; onPress: () => void }"],["onRefresh?","() => unknown"],["wide?","boolean"],["scroll?","boolean"],["start?","\"first\" | \"last\""],["className?","string"],["children?","ReactNode"]],
    Example: null },
  { name: "Tabs", group: "The screen", level: 1, what: "Places to switch between in one screen. The one shown is marked.", use: "A few views of the same things (Open, Done; Want, Reading, Finished). More than fit scroll sideways.", instead: "Not for filters that combine (a `ChipGroup`), and not for navigation between applets.", detail: "Places to switch between in one screen (Inbox, Later, Sent): `tabs` is `[{ key, label, count?, icon? }]`, the one shown is marked.", why: "",
    code: "const [tab, setTab] = useState(\"reading\");\n\n<Tabs label=\"Shelves\" current={tab} onChange={setTab}\n  tabs={[{ key: \"reading\", label: \"Reading\", icon: \"book-open\", count: 2 }, { key: \"want\", label: \"Want\" }, { key: \"read\", label: \"Read\" }]} />",
    props: [["label","string"],["tabs","readonly TabItem[]"],["current","string"],["onChange","(key: string) => void"]],
    Example: TabsExample },
  { name: "Drawer", group: "The screen", level: 4, what: "A panel that rises from the foot of the screen over the page.", use: "A record's detail, a short form or a choice, opened from a row. It follows the finger and gives focus back.", instead: "Not a second screen: a long form or a reading view is a screen of its own (hold `onBack`).", detail: "A panel that rises from the foot of the screen over the page (level 4): a choice, a short form, a record's detail. Show it with `open`; `onClose` is asked to put it away (dragged down by its grip, or anywhere while its content fits; a tap outside; Escape; or your own button). It follows the finger; focus goes into it and back. In a page drawn at its content's height (one with embeds) it opens in place instead.", why: "",
    code: "const [open, setOpen] = useState(false);\n\n<Button onClick={() => setOpen(true)}>Open the drawer</Button>\n<Drawer open={open} onClose={() => setOpen(false)} title=\"The Overstory\">\n  <p>Richard Powers. Page 212 of 502.</p>\n  <div className=\"pa-actions\">\n    <Button kind=\"primary\" onClick={() => setOpen(false)}>Finished</Button>\n    <Button kind=\"quiet\" onClick={() => setOpen(false)}>Close</Button>\n  </div>\n</Drawer>",
    props: [["open","boolean"],["onClose","() => void"],["title?","ReactNode"],["label?","string"],["children?","ReactNode"]],
    Example: DrawerExample },
  { name: "Split", group: "The screen", level: 23, what: "A list and the record open from it: side by side on a computer, one at a time with a way back on a phone.", use: "A mailbox, a vault, clients: anything picked from a list and read beside it, in `<Page wide>`. `open` when a record is open; `onBack` closes it on a phone.", instead: "One column is a `Page`; a short detail over the page is a `Drawer`.", detail: "A list and the record open from it (level 23): `list` beside `detail` from 960px wide (`ratio=\"even\"` halves them), one at a time below it, `open` saying which; `onBack` (`backLabel`) closes the record on a phone, and `empty` fills the right side on a computer when none is open.", why: "",
    code: "const [picked, setPicked] = useState<string | null>(\"1\");\n\n<Split open={!!picked} onBack={() => setPicked(null)} empty={<Empty icon=\"file-text\">Pick a note.</Empty>}\n  list={<List label=\"Notes\" rows={[{ key: \"1\", title: \"Garden plan\", current: picked === \"1\", onPress: () => setPicked(\"1\") }]} />}\n  detail={<Card title=\"Garden plan\"><p>Plant rye and late kale.</p></Card>} />",
    props: [["list","ReactNode"],["detail?","ReactNode"],["open","boolean"],["onBack?","() => void"],["backLabel?","string"],["empty?","ReactNode"],["ratio?","\"default\" | \"even\""],["className?","string"]],
    Example: SplitExample },
  { name: "Pages", group: "The screen", level: 7, what: "A part of a screen that scrolls on its own: a talk between a head and the line you write in.", use: "Only for part of a screen that scrolls on its own under a head that stays: a conversation. A whole screen opening at its newest is `<Page start=\"last\">`.", instead: "", detail: "A part of a screen that scrolls on its own, filling the room its box gives it (a talk between a head and the line you write in). `start=\"last\"` opens at its foot (the newest) and stays there as more comes in while you are at the foot; scrolled up, a new line doesn't move you. `handle` (a ref) gives `toElement(el)`, `toEnd()` and `toStart()`. `name` is no longer drawn. Level 7: on an older app fall back to a box that scrolls (`const Talk = Pages ?? Scroller`).", why: "it fills the room its box gives it, so it needs a screen of its own",
    code: "<Pages start=\"last\">\n  {messages.map((m) => <p key={m.id}>{m.text}</p>)}\n</Pages>",
    props: [["start?","\"first\" | \"last\""],["name?","string"],["handle?","Ref<{ toElement(el: Element): void; toEnd(): void; toStart(): void } | null>"],["className?","string"],["children?","ReactNode"]],
    Example: null },
  { name: "List", group: "Showing things", level: 1, what: "Things of a kind, as rows under a label.", use: "Any list: tasks, clients, books. A row has a `title`, `meta` under it, `aside` at its right, an `icon` or `glyph`, a `check` box, a `badge` count, `under` for what wants the person. `onPress` makes it a button, `go` adds a ›, `action` a second quiet button.", instead: "Never a list element of your own, nor a `Card` per row. A status is a word (`aside`, or a `Tag`).", detail: "Rows under a label. A row is `{ key?, title, meta?, aside?, icon?, glyph?, check?, go?, onPress?, badge?, strong?, current?, under?, label?, data?, action? }`: `meta` a line under the title, `aside` a word at the right (a date, a count), `icon` (level 23) or `glyph` (one character) a mark at the left, `check` a box to tick there (`true` ticked, `false` empty), `badge` a small count after the title, `strong` bold (what is new), `current` the row open now, `under` words across its foot in the colour of what to do next (`under: \"Late\"`), `go` a › for a row that opens a page of its own, `action: { label, onPress, aria }` a second, quiet button at its end, `label` what a screen reader says. A long list costs little; `more: { label, onPress }` asks for the next page; `hideLabel` says the label to a screen reader only.", why: "",
    code: "<List label=\"Reading · 2\" rows={[\n  { key: \"1\", title: \"The Overstory\", meta: \"Richard Powers\", aside: \"p. 212\", icon: \"book-open\", onPress: () => {} },\n  { key: \"2\", title: \"Braiding Sweetgrass\", meta: \"Robin Wall Kimmerer\", badge: 3, strong: true, onPress: () => {} },\n  { key: \"3\", title: \"Return the library copy\", check: false, under: \"Late\", onPress: () => {} },\n]} />",
    props: [["label?","ReactNode"],["hideLabel?","boolean"],["rows","readonly Row[]"],["more?","{ label: string; onPress: () => void; busy?: boolean }"],["rows[].key?","string"],["rows[].title","ReactNode"],["rows[].meta?","ReactNode"],["rows[].aside?","ReactNode"],["rows[].glyph?","string"],["rows[].icon?","IconName"],["rows[].check?","boolean"],["rows[].onPress?","() => void"],["rows[].badge?","ReactNode"],["rows[].strong?","boolean"],["rows[].current?","boolean"],["rows[].under?","ReactNode"],["rows[].label?","string"],["rows[].data?","Record<string, string>"],["rows[].go?","boolean"],["rows[].action?","{ label: string; onPress: () => void; aria?: string }"]],
    Example: ListExample },
  { name: "Card", group: "Showing things", level: 1, what: "A block that stands apart from the rows around it, with a title.", use: "A summary, the one thing to decide, a figure that matters. Buttons in it go in a `pa-actions` row.", instead: "Use few: rows are a `List`, not cards; a figure that matters is a `Figure`. Side by side, in a `pa-grid`.", detail: "A block that stands apart, with a title: a summary, one thing's detail, a choice to make. Buttons in it go in a `<div className=\"pa-actions\">`. Rows of things are a `List`, not cards.", why: "",
    code: "<Card title=\"Seed order\">\n  <p>Rye, late kale, the striped beans from last year.</p>\n  <div className=\"pa-actions\"><Button small kind=\"primary\">Send it</Button><Button small>Later</Button></div>\n</Card>",
    props: [["title?","ReactNode"],["children?","ReactNode"]],
    Example: CardExample },
  { name: "Table", group: "Showing things", level: 3, what: "Records as rows and columns. The first column stays in view; a header can sort.", use: "When the columns are the point: orders with a total and a date, figures to compare.", instead: "On a phone a `List` reads better for anything with fewer than three columns.", detail: "Records as rows and columns (level 3). `columns` is `[{ key, label, align?, width?, sortable? }]`, a row `{ key, cells: { [column key]: text }, onPress?, current?, label? }`; the first column stays in view as the rest scroll across, a header's tap calls `onSort(key)` (show it with `sort: { by, dir }`), `groups: [{ key, label, count?, rows }]` draws headings, and `more` reads the next page by itself as the foot comes near. A row off screen isn't drawn.", why: "",
    code: "<Table label=\"Orders\" columns={[{ key: \"customer\", label: \"Customer\" }, { key: \"placed\", label: \"Placed\" }, { key: \"total\", label: \"Total\", align: \"end\" }]}\n  rows={[\n    { key: \"1041\", cells: { customer: \"June Halloran\", placed: \"Nov 29\", total: \"64.50\" }, onPress: () => {} },\n    { key: \"1040\", cells: { customer: \"Chidi Abara\", placed: \"Nov 28\", total: \"18.00\" }, onPress: () => {} },\n  ]} />",
    props: [["label","string"],["columns","readonly TableColumn[]"],["rows?","readonly TableRow[]"],["groups?","readonly TableGroup[]"],["sort?","{ by: string; dir: \"asc\" | \"desc\" }"],["onSort?","(key: string) => void"],["more?","{ label: string; onPress: () => void; busy?: boolean }"]],
    Example: TableExample },
  { name: "Fields", group: "Showing things", level: 3, what: "A record's fields, name and value, each changed where it stands.", use: "A record's detail or a short form: a choice, a number, a date, yes or no, a line of text. `onSave(name, value)` runs on Enter, on leaving a field, or on a pick. On failure, `toast` what went wrong and throw: the old value comes back.", instead: "Not for a note's body or a long answer: that is `Write`.", detail: "A record's fields, name and value (level 3). A field is `{ name, label?, kind?, choices?, value, readOnly? }`, `kind` one of `text`, `number`, `yesno`, `choice`, `date`, `list`, `long`; with `onSave(name, value)` each is changed where it stands (a choice, a box for yes or no, a number, a date) and saved on Enter, on leaving it or on the pick, the value typed back by its kind (`\"\"` is `null`).", why: "",
    code: "<Fields label=\"This book\" onSave={() => {}} fields={[\n  { name: \"status\", kind: \"choice\", choices: [\"want\", \"reading\", \"finished\"], value: \"reading\" },\n  { name: \"pages\", kind: \"number\", value: 502 },\n  { name: \"lent\", label: \"Lent out\", kind: \"yesno\", value: false },\n]} />",
    props: [["label?","string"],["fields","readonly FieldItem[]"],["onSave?","(name: string, value: unknown) => Promise<unknown> | void"]],
    Example: FieldsExample },
  { name: "Days", group: "Showing things", level: 1, what: "What happened, a day at a time: a tile a day in weeks under M T W T F S S, deeper for a busier day, today marked.", use: "A habit's last four weeks, how often something was written. Give `counts` (one number a day, today last) or `times`. With `inline` it sits in a row's `meta`.", instead: "It shows; it is not a control. How far along toward one goal (3 of 5 this week) is a `Meter`.", detail: "What changed, a day at a time: a tile a day in weeks under M T W T F S S, deeper in the accent for a busier day, today outlined. Give `times` (ISO times, counted by day) or `counts` (one number a day, oldest first, today last). `days` defaults to 28; `inline` draws a small strip inside a line (a row, a link).", why: "",
    code: "<Days counts={[1, 0, 1, 2, 0, 1, 3, 2, 1, 0, 1, 2, 0, 1, 1, 2, 0, 1, 3, 1, 2, 1, 0, 1, 2, 1, 3, 2]} label=\"Stretching, last 4 weeks\" />",
    props: [["counts?","readonly number[]"],["times?","readonly (string | number | null | undefined)[]"],["days?","number"],["label?","string"],["inline?","boolean"]],
    Example: DaysExample },
  { name: "Icon", group: "Showing things", level: 23, what: "A small line drawing from the app's own set: plus, search, folder, calendar, trash and fifty more.", use: "Mostly through a part's `icon` (`Button`, a `List` row, `Tabs`, `Empty`, `StatGrid`, `ChipGroup`, `Mark`). Alone, give `label`: what a screen reader says.", instead: "Never an icon font or package of your own, nor an emoji for an action.", detail: "A line drawing from the app's set (level 23): `name` (an `IconName`), `size` in px (18), `strokeWidth` (1.5; Daylight draws 1.75), `label` when it stands alone.", why: "",
    code: "<div className=\"pa-actions\">\n  <Icon name=\"sparkles\" size={18} />\n  <Icon name=\"folder-open\" size={18} />\n  <Icon name=\"calendar\" size={18} />\n  <Icon name=\"flame\" size={18} />\n</div>",
    props: [["name","IconName"],["size?","number"],["strokeWidth?","number"],["label?","string"],["className?","string"]],
    Example: IconExample },
  { name: "StatGrid", group: "Showing things", level: 23, what: "A few figures that matter, side by side in one short strip, on a phone too.", use: "Two to four figures at the head of a screen (a streak, what is due). Each takes `icon`, `delta` (+3) and `tone`.", instead: "One large figure is a `Figure`; rows of things are a `List`.", detail: "A few figures in one strip (level 23): `items` is `[{ key?, label, value, delta?, icon?, tone? }]`, two or three across on a phone, up to four on a computer (`columns` sets it).", why: "",
    code: "<StatGrid label=\"This week\" items={[\n  { key: \"streak\", label: \"Streak\", value: \"12d\", delta: \"+3\", icon: \"flame\", tone: \"success\" },\n  { key: \"done\", label: \"Today\", value: \"4 / 5\", icon: \"check\" },\n  { key: \"due\", label: \"Overdue\", value: 1, tone: \"danger\" },\n]} />",
    props: [["items","readonly StatItem[]"],["columns?","2 | 3 | 4"],["label?","string"]],
    Example: StatGridExample },
  { name: "Mark", group: "Showing things", level: 23, what: "A small tinted square with a letter or two, or an icon: a vault's, a person's, an applet's.", use: "Beside a name, to tell things apart at a glance. `tone` tints it; `size` `sm`, `md` or `lg`.", instead: "A status is a word: a `Tag`.", detail: "A tinted square (level 23) with `text` (up to two letters) or an `icon`, its `tone` and `size`; ink and an outline in Daylight. `label` when it stands for something alone.", why: "",
    code: "<div className=\"pa-actions\">\n  <Mark text=\"P\" tone=\"accent\" />\n  <Mark icon=\"folder\" tone=\"success\" />\n  <Mark text=\"JV\" tone=\"info\" size=\"lg\" />\n</div>",
    props: [["icon?","IconName"],["text?","string"],["tone?","Tone"],["size?","\"sm\" | \"md\" | \"lg\""],["label?","string"]],
    Example: MarkExample },
  { name: "Figure", group: "Showing things", level: 12, what: "A figure that matters, with its name: a count, a total.", use: "One figure to stand out, in a card or a record's detail. `note` is a quiet line under it.", instead: "Never a font size of your own for a big number. Several at a screen's head are a `StatGrid`.", detail: "A figure that matters, with its name (level 12): `label` its name, `value` the figure (drawn large in the display face, figures lined up), `note` a quiet line under it. Several at a screen's head are a `StatGrid`.", why: "",
    code: "<Figure label=\"Budget remaining\" value=\"4,500\" note=\"Q4 garden fund\" />",
    props: [["label","ReactNode"],["value","ReactNode"],["note?","ReactNode"]],
    Example: FigureExample },
  { name: "Tag", group: "Showing things", level: 12, what: "A status as a word in a small tinted box.", use: "A record's state beside its name (Active, Paused, Overdue). `tone` tints it; `wants` marks the one that wants the person.", instead: "Never colour alone: the word says it. Something new is a row's `badge`.", detail: "A status as a word (level 12; `tone` 23): `tone` tints it (`success`, `warning`, `danger`, `info`, `accent`; ink and an outline in Daylight), `wants` draws it in the colour of what to do next. The word always says it.", why: "",
    code: "<div className=\"pa-actions\">\n  <Tag tone=\"success\">Active</Tag>\n  <Tag tone=\"warning\">Pending</Tag>\n  <Tag tone=\"danger\">Blocked</Tag>\n  <Tag wants>Overdue</Tag>\n  <Tag>Paused</Tag>\n</div>",
    props: [["wants?","boolean"],["tone?","Tone"],["children?","ReactNode"]],
    Example: TagExample },
  { name: "Meter", group: "Showing things", level: 12, what: "How far along, as a bar.", use: "Progress toward one number: 3 of 5 this week, 212 of 502 pages. `label` is what a screen reader says; say the numbers in words beside it too.", instead: "It shows; it is not a control. A run of days is `Days`; a choice of how much is `Fields` with a number.", detail: "How far along, as a bar (level 12): `value` of `of`, drawn full past it and empty for `of` 0. `label` is what a screen reader says (it is a `progressbar` with its values). It moves only by `transform`, on the theme's times, so under still it changes at once.", why: "",
    code: "<Card title=\"Stretch\">\n  <Row quiet><span>3 of 5 this week</span><Tag>12-day streak</Tag></Row>\n  <Meter value={3} of={5} label=\"Stretch: 3 of 5 this week\" />\n</Card>",
    props: [["value","number"],["of","number"],["label","string"]],
    Example: MeterExample },
  { name: "Row", group: "Showing things", level: 12, what: "Things on one line, apart, wrapping when there is no room.", use: "A line inside a `Card` or a `Drawer`: a word at each end (3 of 5 this week · a streak). `quiet`: small quiet text.", instead: "Buttons side by side are `pa-actions`; rows of things are a `List`; a list beside its record is a `Split`.", detail: "Things on one line, apart (level 12): its children at each end, wrapping under one another when there is no room. `quiet` draws them in the small quiet text, as the line under a card's title.", why: "",
    code: "<Row><strong>The Overstory</strong><Tag tone=\"accent\">Reading</Tag></Row>\n<Row quiet><span>Richard Powers</span><span>p. 212 of 502</span></Row>",
    props: [["quiet?","boolean"],["children?","ReactNode"]],
    Example: RowExample },
  { name: "Field", group: "Taking words", level: 1, what: "One line to write on, with its one action.", use: "Adding a thing by name: a task, a book, a client. `onAction(text)` runs on the button or Enter, and the line clears itself.", instead: "Never a raw input. Several values at once are `Fields`; more than a line is `Write`.", detail: "A line to write on, and one action (its button, or Enter): `onAction(text)` gets what was written. It keeps its own text unless `value` is given, and clears after the action unless `clearOnAction` is false. `secret` hides what is typed (a token) behind Show. `onAction` should catch its own errors and show them: a failed action leaves the text as it was.", why: "",
    code: "<Field label=\"Add a book\" placeholder=\"A title\" action=\"Add\" onAction={(title) => toast(`Added ${title}`)} />\n<Field label=\"Token\" secret action=\"Save\" onAction={() => toast(\"Saved\")} />",
    props: [["label","ReactNode"],["placeholder?","string"],["action?","string"],["onAction?","(text: string) => unknown"],["value?","string"],["onChange?","(text: string) => void"],["clearOnAction?","boolean"],["secret?","boolean"]],
    Example: FieldExample },
  { name: "Write", group: "Taking words", level: 1, what: "A box to write in, and its action.", use: "A note, a message, a longer answer. `line` makes it one line that grows; `dock` pins it at the foot of the screen, as a chat's box.", instead: "Never a raw textarea.", detail: "A box to write in and its action (Ctrl or ⌘ Enter; with `enter=\"send\"`, Enter alone on a computer, as in a chat). `labelled` shows the label above it, as a Field's. Your own buttons (`Record`) sit beside the action; `line` makes it one line that grows; `dock` pins it at the foot of the screen, as a chat's box, always in reach as the page scrolls under it; `sendLabel` names the action for a screen reader, `canSend` says there is something to send without words (a file); `onEscape` is Escape in the box (leave writing). With no `onSend` there is no button: your own controls can sit elsewhere (Vault's Done, at the note's head).", why: "",
    code: "const [draft, setDraft] = useState(\"\");\n\n<Write label=\"A note about it\" labelled value={draft} onChange={setDraft} onSend={() => { toast(\"Kept\"); setDraft(\"\"); }} send=\"Keep\" />",
    props: [["label","string"],["labelled?","boolean"],["value","string"],["onChange","(text: string) => void"],["onSend?","() => unknown"],["send?","ReactNode"],["sendLabel?","string"],["canSend?","boolean"],["busy?","boolean"],["enter?","\"send\" | \"newline\""],["line?","boolean"],["dock?","boolean"],["maxLength?","number"],["placeholder?","string"],["inputRef?","Ref<HTMLTextAreaElement | null>"],["onKeyDown?","(e: KeyboardEvent<HTMLTextAreaElement>) => void"],["onEscape?","() => void"],["children?","ReactNode"]],
    Example: WriteExample },
  { name: "Search", group: "Taking words", level: 1, what: "A search box. Enter searches; emptying it searches for nothing.", use: "Finding among more rows than fit a screen. With `live`, it searches at each pause in typing.", instead: "", detail: "A search box: Enter searches (each pause in typing, with `live` ms); emptying it searches for \"\".", why: "",
    code: "const [found, setFound] = useState(\"\");\n\n<Search label=\"Search the shelf\" placeholder=\"Search\" live={300} onSearch={setFound} />\n<p>{found ? `Looking for “${found}”` : \"Nothing typed yet.\"}</p>",
    props: [["label","string"],["placeholder?","string"],["value?","string"],["onChange?","(text: string) => void"],["onSearch","(text: string) => void"],["live?","number"]],
    Example: SearchExample },
  { name: "Record", group: "Taking words", level: 1, what: "The microphone button: the app's own recorder.", use: "A voice note: `note(body, at)` makes the record at a path of yours (`at`: when it began), your Parachute writes the words in, and `onRecorded` gets `{ note, type, duration }`. Without `note`, `onRecorded` is required and gets the sound on Send: `{ bytes, type, duration, parts? }`.", instead: "Never the browser's microphone: the frame has none.", detail: "The microphone button: the app's own recorder (needs `reach: [voice]`), for as long as the person records. With `note(body, at)`, a voice note (`at`: when the recording began): the record is made your way when there is something to put in it, a long one is sent while it records so its words are mostly there by Send (a vault that transcribes long audio itself takes it as one file on Send instead), and `onRecorded({ note, type, duration })` follows. Without, `onRecorded({ bytes, type, duration })` on Send (the whole of it; a long one also `parts`, its pieces). Held pressed while it records; another tap on it changes nothing. `transcribe={false}` when the vault says not to ask for words (`vault.vaultInfo()` → `transcription.ask_transcribe`); its `transcription.notice` is the line to show before recording. Optional `diarize` (`true`, `false`, or `\"auto\"`) hints whether your Parachute should separate speakers.", why: "it opens the app's recorder (`reach: [voice]` on its card)",
    code: "<Write label=\"Say something\" value={text} onChange={setText} onSend={send} send=\"Send\">\n  <Record note={(body, at) => vault.createRecord({ path: `Journal/${when.path(at)}`, body })} />\n</Write>",
    props: [["note?","(body: string, at: Date) => Promise<R>"],["onRecorded?","((r: { bytes: ArrayBuffer; type: string; duration: number; parts?: ArrayBuffer[] }) => unknown) | ((r: { note: R; type: string; duration: number; again?: true }) => unknown)"],["label?","string"],["max_s?","number"],["disabled?","boolean"],["kind?","\"primary\" | \"plain\" | \"quiet\""],["small?","boolean"],["children?","ReactNode"],["transcribe?","boolean"],["diarize?","boolean | \"auto\""]],
    Example: null },
  { name: "Button", group: "Actions", level: 1, what: "A button in the app's look.", use: "`primary` for the one main action of a screen; plain (the default) for the rest; `quiet` for a way out. `small` inside a row or a card; `icon` before its word.", instead: "Never a raw button element, and never a colour of your own on one. Side by side, they go in a `pa-actions` row.", detail: "A button in the app's look: `primary` (the one main action), `plain` (the default) or `quiet`; `icon` (level 23) before its word.", why: "",
    code: "<div className=\"pa-actions\">\n  <Button kind=\"primary\" icon=\"plus\" onClick={() => toast(\"Saved\")}>New</Button>\n  <Button icon=\"share\">Share</Button>\n  <Button kind=\"quiet\">Cancel</Button>\n  <Button small>Small</Button>\n</div>",
    props: [["kind?","\"primary\" | \"plain\" | \"quiet\""],["small?","boolean"],["busy?","boolean"],["icon?","IconName"]],
    Example: ButtonExample },
  { name: "Switch", group: "Actions", level: 23, what: "On or off, for one setting.", use: "A yes or no that takes effect at once: a setting, a drawer's option. `says` adds a line.", instead: "Never a checkbox of your own. One of a few is a `Choice` or a `ChipGroup`.", detail: "On or off (level 23): `checked`, `onChange(next)`, `label` and `says` for a row of its own, or `id` for a label elsewhere (as `Fields` does). A screen reader hears a switch.", why: "",
    code: "const [speakers, setSpeakers] = useState(true);\n\n<Switch checked={speakers} onChange={setSpeakers} label=\"Identify speakers\" says=\"Separates voices in recordings.\" />",
    props: [["checked","boolean"],["onChange","(checked: boolean) => void"],["label?","ReactNode"],["says?","ReactNode"],["disabled?","boolean"],["busy?","boolean"],["id?","string"]],
    Example: SwitchExample },
  { name: "ChipGroup", group: "Actions", level: 23, what: "Words to pick from, in a row of small pills: one, or several.", use: "A filter, a note's type, tags. `multiple` picks several; `wrap={false}` keeps one line.", instead: "Places in a screen are `Tabs`; two to four options with a line each are a `Choice`.", detail: "Words to pick from (level 23): one by default, several with `multiple` (`value` is then a list). An option is `{ value, label, icon?, count?, disabled? }`; `wrap={false}` keeps one line.", why: "",
    code: "const [kind, setKind] = useState(\"book\");\n\n<ChipGroup label=\"Note type\" value={kind} onChange={setKind} options={[\n  { value: \"note\", label: \"Note\", icon: \"file-text\" },\n  { value: \"book\", label: \"Book\", icon: \"book-open\", count: 4 },\n  { value: \"journal\", label: \"Journal\", icon: \"calendar\" },\n]} />",
    props: [["label","string"],["options","readonly ChipOption<T>[]"],["value","T | readonly T[]"],["onChange","((value: T) => void) | ((value: T[]) => void)"],["multiple?","false | true"],["wrap?","boolean"]],
    Example: ChipGroupExample },
  { name: "toast", group: "Actions", level: 1, what: "A short word after an action, rising at the foot of the screen and gone by itself.", use: "Saying what a tap did: \"Saved\", \"Not sent: offline\". With `{ error: true }` for what failed after an action.", instead: "Not for what failed while reading: that is `Problem`, which stays and offers Try again.", detail: "A short word after an action (\"Saved\"), rising at the foot of the screen, gone by itself (held while pointed at or while the app is away; a tap or a swipe down puts it away). With `{ error: true }` it says what failed after an action.", why: "",
    code: "<div className=\"pa-actions\">\n  <Button onClick={() => toast(\"Saved\")}>Say it worked</Button>\n  <Button onClick={() => toast(\"Not saved: it changed somewhere else\", { error: true })}>Say it failed</Button>\n</div>",
    props: [["toast(text: string, opts?: { error?: boolean }): void",""]],
    Example: toastCallExample },
  { name: "Choice", group: "Actions", level: 10, what: "One of two to four, side by side, with a line under it saying what the chosen one does.", use: "A setting: light or dark, how often, which view. Each option may say what it does (`says`), before and after the tap.", instead: "More than four, or options with long words: a `List` of rows with `check`. Never radios of your own.", detail: "One of two to four, side by side, and under it one line saying what the chosen one does (level 10): `options` is `[{ value, label, says? }]`. More than four, or long words: a `List` of rows with `check`.", why: "",
    code: "const [motion, setMotion] = useState<\"flowing\" | \"still\">(\"flowing\");\n\n<Choice label=\"Motion\" value={motion} onChange={setMotion} options={[\n  { value: \"flowing\", label: \"Flowing\", says: \"Sheets rise and pages ease in, briefly.\" },\n  { value: \"still\", label: \"Still\", says: \"Nothing moves.\" },\n]} />",
    props: [["label","string"],["options","readonly { value: T; label: string; says?: ReactNode }[]"],["value","T"],["onChange","(value: T) => void"],["disabled?","boolean"]],
    Example: ChoiceExample },
  { name: "Said", group: "Actions", level: 10, what: "The one line that says what a tap just did, under the thing tapped.", use: "After a change that stays on the screen: a setting, a form you keep using. In ink with a tick; `then` says what follows, quieter.", instead: "After an action that leaves the screen or finishes a task, `toast`. While reading, `Loading`. Never a status line of your own.", detail: "The one line that says what a tap just did, under the thing tapped, in ink with a tick (level 10): \"Motion is Still now.\" `then` adds what follows, quieter. Empty, it says nothing. After an action that leaves the screen, `toast`.", why: "",
    code: "const [said, setSaid] = useState(\"\");\n\n<div>\n  <Button onClick={() => setSaid(\"Saved to Inbox.\")}>Keep it</Button>\n  <Said then=\"It shows in Vault.\">{said}</Said>\n</div>",
    props: [["children?","ReactNode"],["then?","ReactNode"]],
    Example: SaidExample },
  { name: "Empty", group: "States", level: 1, what: "What shows when there is nothing yet: a sprig, or an `icon`, and a line.", use: "An empty list. Say what to do next, in the person's words.", instead: "", detail: "What shows when there is nothing yet: a sprig and a line, or `icon` (level 23) in the sprig's place.", why: "",
    code: "<Empty icon=\"book-open\">No books yet. Add one above, or ask your AI.</Empty>",
    props: [["icon?","IconName"],["children?","ReactNode"]],
    Example: EmptyExample },
  { name: "Loading", group: "States", level: 1, what: "The quiet line while something is read.", use: "While the first read is on its way. It shows only after 300 ms, so a quick read never flashes it.", instead: "Never a line or a spinner of your own.", detail: "The quiet line while something is read: by itself it says Reading, unless you give it words.", why: "",
    code: "<Loading>Reading the shelf…</Loading>",
    props: [["children?","ReactNode"]],
    Example: LoadingExample },
  { name: "Problem", group: "States", level: 1, what: "What went wrong, said once, with Try again.", use: "A read that failed. Your words first; the error's own words sit under Details.", instead: "After an action that failed, a `toast` with `{ error: true }`.", detail: "What went wrong, said once: your words, Try again with `onRetry`, and the error's own words (an address, a code, your Parachute's answer) under Details. With no words of yours, the error's are said.", why: "",
    code: "<Problem error={new Error(\"The vault didn't answer (timeout)\")} onRetry={() => toast(\"Trying again\")}>Couldn't read the shelf.</Problem>",
    props: [["error?","unknown"],["onRetry?","() => unknown"],["action?","ReactNode"],["children?","ReactNode"]],
    Example: ProblemExample },
  { name: "Note", group: "Notes and links", level: 1, what: "A record's `body` as the app's note view draws it: markdown, typed notes as their type. Not a caption (that is a `<p>`).", use: "Showing a record's body. Give its `id` and its attached pictures are drawn; give `tags` and `fields` so a typed note draws as its type.", instead: "Never render markdown yourself.", detail: "A record's text (give it the record's `body`) as the app's note view draws it: markdown, and rich notes (a recipe with servings and timers, tasks, logs, callouts, charts from tables); give the record's `tags` and `fields` so a typed note (tagged `recipe`) draws as its type, and its `path`, which tells one note from the next. Its links are the kit's ([Links](#links)): a `[[wikilink]]`, a `<vault>:<ULID>` and a note's address open the note in the app, a web address the browser. With `onLink(target)` a tap goes there instead, with a wikilink's target as written (`[[Green herb rice]]` gives `Green herb rice`), the `<vault>:<ULID>` or the address: open it yourself, or hand it to `link.follow`; give `linkExists(target)` with it and a wikilink to no note is drawn as not there yet (dashed), its tap still yours to say so. Give the record's `id` and it draws the pictures attached to it that its words link (`![owl](/api/storage/…)`), from `vault.file`. `fetchBlob(src)` (a `Blob` for a `/api/storage/…` src, kept the same between draws: `useCallback`) takes `id`'s place: Vault gives `src => vaults.file(vault, id, src)` for a record of any vault. Without either, or in an app from before 11-23, each picture's name shows in its place; a picture linked but not attached to the record says so; a web picture is never loaded (it shows as a link). A code block shows its language and a Copy button, which copies through the app's copy (the card asks `app: [\"copy\"]`). The renderer is large, so the app loads it only for an applet that imports `Note` (or `Markdown`, which shares it). It is drawn again only when what it is given changes, so a page of many notes stays quick to type in: keep `tags`, `fields`, `onLink` and `fetchBlob` the same between draws (the record's own arrays; `useCallback`).", why: "",
    code: "<Note path=\"Recipes/Rye bread\" body={\"## Rye bread\\n\\nMix 500 g rye with water and **rest it overnight**.\\n\\n- [ ] Feed the starter\\n- [x] Buy caraway\"} />",
    props: [["id?","string"],["body","string"],["path?","string"],["tags?","readonly string[]"],["fields?","Record<string, unknown>"],["onLink?","(target: string) => void"],["linkExists?","(target: string) => boolean"],["fetchBlob?","(src: string) => Promise<Blob>"],["onView?","(src: string, among?: readonly string[]) => unknown"]],
    Example: NoteExample },
  { name: "Markdown", group: "Notes and links", level: 21, what: "Markdown in a message or a card.", use: "Chat (`compact`).", instead: "A body: `Note`.", detail: "Markdown (CommonMark and GFM) as the kit draws it, for words that aren't a record: a list keeps its levels, a code block (in a list too) shows its language and a Copy button (it copies through the app's copy, so the card asks `app: [\"copy\"]`; `copyCode={false}` leaves Copy out), a table scrolls in its own frame, and a `javascript:` or `data:` link is drawn as plain words. `compact` sets it tighter, with small headings, for a message or a card. Its links are the kit's, as `Note`'s are: `onLink(target)` takes the tap instead, `renderLink` draws a link your way. `tokens` (each a `kind` and a `pattern`, matched outside code) marks words like `@name`: `renderToken` draws them (a `Button`, say). It shares `Note`'s renderer, loaded only for an applet that imports one of them.", why: "",
    code: "<Markdown compact text={\"- Run:\\n\\n  ```sh\\n  echo ok\\n  ```\"} />",
    props: [["text","string"],["compact?","boolean"],["breaks?","boolean"],["copyCode?","boolean"],["path?","string"],["onLink?","(target: string) => void"],["linkExists?","(target: string) => boolean"],["renderLink?","MarkdownLinkRenderer"],["tokens?","readonly MarkdownToken[]"],["renderToken?","MarkdownTokenRenderer"],["className?","string"]],
    Example: MarkdownExample },
  { name: "Link", group: "Notes and links", level: 1, what: "One link to a note or a web address.", use: "Naming a note inside your own words. A note opens in the app; a web address in the browser (with `links`).", instead: "Never an anchor of your own. To open a row's record, `link.open(record)` in its `onPress`.", detail: "One link: a note's address, `<vault>:<ULID>`, `[[target]]` (with `from`, the path of the note it is in) or a web address. See [Links](#links).", why: "it asks the app where a note lives (`open` on its card)",
    code: "<p>See <Link to=\"[[Rye bread]]\" from=\"Recipes/Index\">the rye bread</Link> for the timings.</p>",
    props: [["to","string"],["from?","string"],["children?","ReactNode"]],
    Example: null },
  { name: "Linked", group: "Notes and links", level: 1, what: "Plain text with the links in it drawn as `Link`s.", use: "A message or a line someone wrote that may name notes. With `web`, its web addresses too.", instead: "", detail: "Plain text with its note links drawn as `Link`s: a message, a mail. With `web`, its other web addresses too (they open only with `links`).", why: "it asks the app where each note lives (`open` on its card)",
    code: "<Linked text=\"Proofs are in [[Autumn catalogue]]; the brief is at https://example.com/brief\" web />",
    props: [["text","string"],["web?","boolean"]],
    Example: null },
  { name: "link", group: "Notes and links", level: 1, what: "The links as calls: open a note, follow a link, find the links in text.", use: "`link.open(record)` in a row's `onPress` opens that note in the app. `link.follow(target, { from })` follows a link as written.", instead: "", detail: "The links as calls: `await link.to(record)` is the address to write for a note of the applet's vault; `link.follow(target, { from })` opens one on a tap; `link.open(record)` opens a note of its own vault on a tap (a row's `onPress`); `link.parse(text)` says what a link names (or null); `link.find(text)` gives the links in plain text.", why: "it opens notes in the app (`open` on its card)",
    code: "<List label=\"Books\" rows={books.map((b) => ({ key: b.id, title: b.path.replace(\"Books/\", \"\"), onPress: () => link.open(b) }))} />",
    props: [["to","(record: string | { id: string }) => Promise<string>"],["follow","(target: string, opts?: { from?: string; choose?: boolean }) => Promise<boolean>"],["open","(record: string | { id: string }) => Promise<boolean>"],["parse","(text: string) => unknown"],["find","(text: string) => unknown[]"]],
    Example: null },
  { name: "Attachments", group: "Files and media", level: 19, what: "Every file on a record that a `Note` above it doesn't already show.", use: "Under `<Note id={rec.id} />`; `add` puts an Add file button under it.", instead: "", detail: "Every file attached to `record`: pictures as a `Gallery`, sounds as a `Player`, other files as rows that open the app's viewer. A file the `<Note id={record} />` on the same screen draws is left out. `add` shows an `Attach` (`add={{ accept, camera, multiple, label }}` to set it). A recording sent in parts shows once. Level 19.", why: "it reads a vault",
    code: "<Attachments record={rec.id} add />",
    props: [["record","string"],["add?","boolean | { accept?: string; camera?: boolean; multiple?: boolean; label?: ReactNode }"],["onRemove?","(attachment: Attachment) => unknown"]],
    Example: null },
  { name: "Attachment", group: "Files and media", level: 19, what: "One file, drawn for its kind: `thumb`, `row` or `full`.", use: "A file from `useAttachments` on a screen of your own. A tap opens it in the app's viewer.", instead: "", detail: "One `Attachment`, drawn for its `kind`: a picture as a thumbnail made on the device (`vault.file` with `{ width }`), a sound as a `Player`, a PDF, video or other file as a row with its name and size. A tap opens the app's full-screen viewer (`vault.view`), with `among` to swipe to the others. Level 19.", why: "it reads a vault",
    code: "<Attachment of={file} as=\"row\" />",
    props: [["of","Attachment"],["as?","\"thumb\" | \"row\" | \"full\""],["record?","string"],["among?","readonly Attachment[]"],["onPress?","(attachment: Attachment) => void"],["onRemove?","(attachment: Attachment) => unknown"]],
    Example: null },
  { name: "Gallery", group: "Files and media", level: 19, what: "Pictures in a grid; a tap opens them full screen, to swipe through.", use: "A record's photos, or photos from many records.", instead: "", detail: "A grid of thumbnails, loaded as they scroll into view, each its picture's shape. A tap opens the app's viewer on that picture, with the rest of `of` to swipe through. Level 19.", why: "it reads a vault",
    code: "<Gallery of={photos} />",
    props: [["of","readonly Attachment[]"],["record?","string"],["columns?","number"],["onPress?","(attachment: Attachment) => void"],["onRemove?","(attachment: Attachment) => unknown"]],
    Example: null },
  { name: "Player", group: "Files and media", level: 19, what: "A sound to play, on the app's one player.", use: "Any sound attached to a record; `transcript` shows its words.", instead: "", detail: "Plays on the app's own player: one sound at a time in the whole app, of any length (not `vault.file`'s 1 MB), a recording sent in parts as one. Leave the applet and it plays on, with Pause and Stop above the bar. `transcript` (`true` reads it with `vault.text`, or give the words) shows what was said. Level 19.", why: "it plays from a vault",
    code: "<Player of={clip} transcript />",
    props: [["of","Attachment"],["transcript?","boolean | string"],["record?","string"],["vault?","string"]],
    Example: null },
  { name: "Attach", group: "Files and media", level: 19, what: "A button that picks a file or takes a photo and attaches it.", use: "Adding photos, sounds or documents to a record; `to` a function to have the picked files yourself. The applet's card asks for `app: [\"attach\"]`, or the pick is refused.", instead: "", detail: "Opens the picker (`camera` for the camera) and attaches each file with `vault.attach`, saying how far along it is; `useAttachments(to)` on the screen reads again when it lands. Give `to` a function to have the picked files instead. The applet's card asks for the picker with `app: [\"attach\"]` (and `vault.update` on the record); without it the pick is refused, saying so. Level 19.", why: "it opens the picker and writes to a vault",
    code: "<Attach to={rec.id} accept=\"image/*\" camera>Add photo</Attach>",
    props: [["to","string | ((files: (PickedFile | { name: string; type: string; bytes: ArrayBuffer })[]) => unknown)"],["accept?","string"],["camera?","boolean"],["multiple?","boolean"],["onAttached?","(attached: Attachment[]) => void"],["kind?","\"primary\" | \"plain\" | \"quiet\""],["small?","boolean"],["disabled?","boolean"],["children?","ReactNode"]],
    Example: null },
  { name: "useAttachments", group: "Files and media", level: 19, what: "A record's files, read again when one is added: `[files, { ready, error, reload }]`.", use: "Files on a screen of your own: pick by `kind`, then `Gallery`, `Attachment`, `Player`.", instead: "", detail: "`vault.attachments(recordId)` as state: `[files, { ready, error, reload }]`, read again when an `<Attach to={recordId} />` on the screen adds one. Level 19.", why: "it reads a vault",
    code: "const [files, { ready }] = useAttachments(rec.id);\n\n<span>{ready ? files.length : \"…\"} files</span>",
    props: [["useAttachments(recordId: string | null | undefined): [Attachment[], { ready: boolean; error: unknown; reload(): Promise<void> }]",""]],
    Example: null },
  { name: "when", group: "Time and state", level: 1, what: "Dates and times, said one way in every applet, in the person's language.", use: "Every date and time you show. `when.short` for a row's `aside`, `when.day` for a heading, `when.ago` for how long since. A date alone (`\"2026-11-21\"`) is that day on this device.", instead: "Never the browser's own date formatting (`toLocaleDateString`, `Intl`, `getHours`) or a slice of an ISO string.", detail: "Dates and times, one way in every applet, in the person's language: `when.short(t)` is \"9:41 AM\" today, \"Yesterday\", \"Mon\", \"Nov 17\"; `when.day(t)` \"Today\", \"Yesterday\" or the date; `when.date(t)` \"Saturday, November 21\"; `when.time(t)` \"9:41 AM\"; `when.full(t)` the date and time; `when.ago(t)` \"now\", \"5m\", \"3h\", then as `short`; `when.parse(t)` a `Date` (or null). `t` is a Date, an ISO string, milliseconds or seconds; a date alone (`\"2026-11-21\"`, as a field holds one) is that day on this device, not midnight in London. Today as a field holds a date: `when.stamp(Date.now()).slice(0, 10)` (`when.stamp` is `\"2026-11-21 09-41\"`, this device's day and time).", why: "",
    code: "const t = Date.now() - 26 * 60 * 60 * 1000;\n\n<List label=\"One time, six ways\" rows={[\n  { key: \"short\", title: \"when.short(t)\", aside: when.short(t) },\n  { key: \"day\", title: \"when.day(t)\", aside: when.day(t) },\n  { key: \"date\", title: \"when.date(t)\", aside: when.date(t) },\n  { key: \"time\", title: \"when.time(t)\", aside: when.time(t) },\n  { key: \"ago\", title: \"when.ago(t)\", aside: when.ago(t) },\n  { key: \"full\", title: \"when.full(t)\", aside: when.full(t) },\n]} />",
    props: [["time","(t: unknown) => string"],["day","(t: unknown, now?: Date) => string"],["date","(t: unknown, now?: Date) => string"],["short","(t: unknown, now?: Date) => string"],["full","(t: unknown, now?: Date) => string"],["ago","(t: unknown, now?: Date) => string"],["stamp","(t: unknown) => string"],["path","(t: unknown, seconds?: boolean) => string"],["parse","(t: unknown) => Date | null"]],
    Example: whenCallExample },
  { name: "useSaved", group: "Time and state", level: 1, what: "`useState` that the app keeps on this device.", use: "A draft, the tab it was on, the item open: anything that should be there when the applet opens again.", instead: "Never the browser's own storage: the frame has none. What should follow the person to another device is a field on a record.", detail: "`useState` that the app keeps on this device: a draft, the box it was on, the item open. A set is kept at once, even from a view already closed (whose `(was) => …` starts from what is kept). See [Saved state](#saved-state).", why: "",
    code: "const [count, setCount] = useSaved(\"catalogue-count\", 0);\n\n<div className=\"pa-actions\">\n  <Button onClick={() => setCount(count + 1)}>Count one more</Button>\n  <span>{count} so far</span>\n</div>",
    props: [["useSaved<T>(key: string, initial: T): [T, (next: T | ((prev: T) => T)) => void]",""]],
    Example: useSavedCallExample },
  { name: "useSettings", group: "Time and state", level: 14, what: "An applet's settings as state: its choices, kept in a record of their own, `Parachute/Settings/<Name>`.", use: "For how the applet works that the person chooses once (where things land, what shows): it follows them to every device, and their AI can read and change it.", instead: "Not `useSaved` (one device only), and never a field on the applet's own record (a change there asks to allow it again, and an update writes over it).", detail: "`useSettings(name, defaults, { explain?, title?, store?, initialSave? })` is `[choices, save, { ready, saved, error, reload }]`: the defaults at first, then the record's choices once read (each default's own kind of value; what the record lacks stays the default). Reading writes nothing, but for the first run: with no record yet and the person's own main vault writable without asking, `initialSave` (a value, a function giving one, else the defaults; `false` for none) is written once. `save(next)` shows the new choices at once and keeps them in `Parachute/Settings/<name>` (reading legacy `Settings/<name>` if it is there, and moving it to the new place at the first save where `access` lets it only read the old one): its fields the choices, its body what they mean (`explain`). Ask for the record in `access`: `{ path: \"Parachute/Settings/<name>\", verbs: [read, create, update] }`. See [Its settings](#its-settings). Level 14; asking for `Parachute/Settings/<name>`, level 15.", why: "it reads and keeps the applet's settings record, so it needs a vault",
    code: "const [choices, save, state] = useSettings(\"Capture\", { folder: \"Inbox/\" }, { explain: (v) => `Captures land in ${v.folder}.` });\n\n<Field label=\"Captures land in\" value={choices.folder} onChange={(folder) => void save({ ...choices, folder })} />",
    props: [["useSettings<T extends Record<string, unknown>>(name: string, defaults: T, opts?: SettingsOptions<T>): [T, (next: T) => Promise<void>, { ready: boolean; saved: boolean; error: unknown; reload(): Promise<void> }]",""]],
    Example: null },
  { name: "useQueued", group: "Time and state", level: 18, what: "Its writes kept on this device until its vault is reached (`vault.queue`).", use: "To say in its own screen what hasn't gone yet: the app's foot line already says it for every applet.", instead: "Not `useSaved` for a write that should reach the vault.", detail: "`[{ id, record, kind, path, state, madeAt, last, recording?, copy? }]`, kept up to date; `[]` before an app of 12-11. See [Writing offline](#writing-offline). Level 18.", why: "it needs a vault",
    code: "const queued = useQueued();\n\n<span>{queued.length} kept</span>",
    props: [["useQueued(): Queued[]",""]],
    Example: null },
  { name: "settings", group: "Time and state", level: 14, what: "An applet's settings record, `Parachute/Settings/<Name>`, outside React: read it, save it.", use: "Where `useSettings` doesn't fit (a job, a load before the screen). `store: settings.vaults(key)` for an applet working through `vaults` on a picked vault.", instead: "In a screen, `useSettings`.", detail: "`settings(name, defaults, { explain?, title?, store? })` gives `{ path, read(), save(values), body(values) }`. `read()` is `{ values, saved }`: the defaults until the record is there (nothing is written by reading). `save` makes the record the first time and after that changes it, naming the version it read (`if_updated_at`; one changed meanwhile is read again). The store is the applet's own vault through `vault` (the record named in `access`); `settings.vaults(key)` keeps it in a vault reached through `vaults`; any `{ get(path), create(rec), update(id, change) }` does. See [Its settings](#its-settings). Level 14.", why: "it reads and keeps the applet's settings record, so it needs a vault",
    code: "<Button onClick={() => void settings(\"Capture\", DEFAULTS, { store: settings.vaults(key) }).save({ folder: \"Ideas/\" })}>Land in Ideas/</Button>",
    props: [["vaults","(key: string) => SettingsStore"]],
    Example: null },
  { name: "useTheme", group: "Time and state", level: 1, what: "The person's look as values: its colours, `scheme`, `density`, `motion`.", use: "Rarely: when code, not CSS, needs a value (a canvas, a chart). CSS reads the same values as variables (`var(--accent)`).", instead: "", detail: "The look as values (`accent`, `bg`, …, `scheme`, `density`, `motion`), or null until the app has sent it. Most applets need only the CSS variables.", why: "",
    code: "const theme = useTheme();\n\n<p>{theme ? `This screen is ${theme.scheme}, ${theme.density}, ${theme.motion}.` : \"Asking the app for the look…\"}</p>",
    props: [["useTheme(): Record<string, string> | null",""]],
    Example: useThemeCallExample },
  { name: "still", group: "Time and state", level: 7, what: "Whether nothing should move now: reduced motion, an e-paper screen, a still theme.", use: "Before any motion your own code makes (a drag, `requestAnimationFrame`). CSS on the theme's times needs nothing: they are 0 then.", instead: "", detail: "Whether nothing should move now: the device asks for less motion, an e-paper screen, Daylight on this screen, or a still theme ([LOOK.md](LOOK.md)). Ask it before any motion your own code makes (a `requestAnimationFrame` loop, `element.animate`, a drag that follows the finger): under still, land at once, and let a drag of 48 px do what letting go would. CSS on the theme's times (`--t-state`, …) needs nothing: they are 0 then. Level 7.", why: "",
    code: "<p>{still() ? \"Nothing moves on this screen.\" : \"This screen may move.\"}</p>",
    props: [["still(): boolean",""]],
    Example: stillCallExample },
  { name: "voiceNote", group: "Time and state", level: 1, what: "A recording made a note: the record is created, the sound attached, your Parachute asked for its words.", use: "For sound you have as bytes (a Record's `onRecorded` without `note`; with `note`, Record does this itself). `create(body)` makes the record at a path of yours; it returns that record.", instead: "", detail: "A recording made a note: `create(body)` makes the record (its path is yours), the recording is attached with transcription asked, and your Parachute writes the words in (`{ transcribe: false }`: attached with none asked, and no waiting line; optional `{ diarize: true | false | \"auto\" }` hints whether to separate speakers). A Record given `note` does this itself, and sends a long one while it records.", why: "it writes a record and attaches the recording, so it needs a vault",
    code: "<Record onRecorded={(r) => voiceNote(r, (body) => vault.createRecord({ path: `Journal/${when.path(Date.now())}`, body }))} />",
    props: [["voiceNote<R extends { id: string; updatedAt?: string | null; body_rev?: string | null }>(recording: { bytes: ArrayBuffer; type: string; duration: number; parts?: ArrayBuffer[] }, create: (body: string) => Promise<R>, opts?: { transcribe?: boolean; diarize?: boolean | \"auto\" }): Promise<R>",""]],
    Example: null },
  { name: "useTranscripts", group: "Time and state", level: 1, what: "While a voice note waits for its words: reads again a few times, and says the line to show meanwhile.", use: "With `voiceNote`, on the list showing the new note: `say(body)` is the waiting line (null once the words are in), `strip(body)` the text without Parachute's marker. Once its reads run out with a note still waiting, `stalled` is true: offer a quiet \"Check again\" that calls `again()` and reads once.", instead: "", detail: "While a voice note waits for its words: reads again a few times; `say(body)` is the line to show, `strip(body)` the text without Parachute's marker, `again()` after a new recording.", why: "it reads a vault again while your Parachute writes a voice note's words",
    code: "const words = useTranscripts(notes.map((n) => n.body), load);\n\n<List label=\"Notes\" rows={notes.map((n) => ({ key: n.id, title: words.say(n.body) ?? words.strip(n.body) }))} />",
    props: [["useTranscripts(bodies: readonly (string | null | undefined)[], reload: () => unknown, opts?: { every?: number; times?: number }): { say(body: string | null | undefined): string | null; strip(body: string | null | undefined): string; again(): void; stalled?: boolean }",""]],
    Example: null },
];
const LAYOUT: { name: string; what: string; code: string; Example: () => ReactNode }[] = [
  { name: "pa-actions", what: "Buttons side by side, wrapping when there is no room: a card's, a drawer's, a form's.", code: "<div className=\"pa-actions\"><Button kind=\"primary\">Save</Button><Button kind=\"quiet\">Cancel</Button></div>", Example: paActionsCallExample },
  { name: "pa-grid", what: "Lists or cards side by side where there is room (about 280 px each), stacked on a phone. With `Page wide` for a board.", code: "<div className=\"pa-grid\">\n  <List label=\"Doing\" rows={[{ key: \"1\", title: \"Seed swap poster\" }, { key: \"2\", title: \"Fernhill shop rebrand\" }]} />\n  <List label=\"Ideas\" rows={[{ key: \"3\", title: \"Cargo bike zine\" }, { key: \"4\", title: \"Hall signage\" }]} />\n</div>", Example: paGridCallExample },
  { name: "pa-tight", what: "For buttons your own CSS stacks with no gap (a picker's choices): on a phone each tap stays in its own button. It lays nothing out.", code: "<div className=\"pa-tight\"><Button small>Mon</Button><Button small>Tue</Button></div>", Example: paTightCallExample },
];
const GROUPS = ["All","The screen","Showing things","Taking words","Actions","States","Notes and links","Files and media","Time and state","Layout"];

/** A component of the person's own (a record tagged `component` in a vault of theirs), as the app hands it in `ready`. */
type Own = { id: string; name: string; glyph?: string; note?: string; vault: string; props: string[] };
/** A name to import it by: the id in capitals (`seed-order` is SeedOrder), a letter first when it starts with a figure. */
const importName = (id: string) => { const n = id.split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(""); return /^[0-9]/.test(n) ? `Part${n}` : n; };

/** Your own parts: the components in your vaults, each with the line that imports it into an applet (the shelf). */
function Yours({ own, late }: { own: Own[]; late: boolean }) {
  return (
    <section className="parts-part" id="yours" aria-label="Your own">
      <h2>Your own</h2>
      {own.length ? <>
        <p>Components in your vaults. An applet in the same vault imports one by its id, as it imports a part:</p>
        <List label="Your components" hideLabel rows={own.map((c, i) => ({ key: `${i} ${c.vault} ${c.id}`, title: c.name, glyph: c.glyph || undefined,
          meta: <>{c.note && <>{c.note}<br /></>}<code>{`import ${importName(c.id)} from "component:${c.id}";`}</code></>,
          aside: c.vault }))} />
      </> : late ? <p className="parts-quiet">Your vaults didn't answer in time, so your own components aren't listed. Come back to this page to look again.</p>
      : <p className="parts-quiet">None yet. A part you draw in one applet and want in another becomes a component: a record tagged <code>component</code>, imported by <code>component:</code> and its id. Ask your AI to make one from an applet's own part.</p>}
    </section>
  );
}

/** A line of the catalogue's words: `code` between backticks drawn as code, a link's words without its address. */
function Words({ children }: { children: string }) {
  return <>{children.split("`").map((s, i) => (i % 2 ? <code key={i}>{s}</code> : s.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")))}</>;
}

function Shown({ p }: { p: Part }) {
  return (
    <section className="parts-part" id={p.name} aria-label={p.name}>
      <h2>{p.name}</h2>
      <p><Words>{p.what}</Words></p>
      {p.Example ? <div className="parts-example"><p.Example /></div> : <p className="parts-quiet">Not drawn here, because {p.why}.</p>}
      <p><strong>When.</strong> <Words>{p.use}</Words></p>
      {p.instead && <p><strong>Instead.</strong> <Words>{p.instead}</Words></p>}
      <details>
        <summary>The code{p.props.length ? " and its props" : ""}</summary>
        <pre>{p.code}</pre>
        {p.detail && <p><strong>In full.</strong> <Words>{p.detail}</Words></p>}
        {p.props.length > 0 && <List label="Props" rows={p.props.map(([name, type]) => ({ key: name, title: <code>{name}</code>, meta: type ? <code>{type}</code> : undefined }))} />}
      </details>
    </section>
  );
}

export default function Parts() {
  const [group, setGroup] = useSaved("group", "All");
  const [own, setOwn] = useState<Own[] | null>(null);
  const [late, setLate] = useState(false);
  useEffect(() => { ready().then((r) => { const o = r as { own?: Own[]; ownLate?: boolean }; setOwn(o.own ?? []); setLate(o.ownLate === true); }, () => setOwn([])); }, []);
  const parts = PARTS.filter((p) => group === "All" || p.group === group);
  return (
    <Page title="Parts" kicker="For building applets">
      <style>{`
        .parts-part { border-top: var(--line-head); padding: var(--gap) 0; }
        .parts-part h2 { margin-top: 0; }
        .parts-example { border-inline-start: var(--line-quote); padding-inline-start: var(--pad); margin: var(--gap) 0; }
        .parts-quiet { color: var(--muted); }
        .parts-part pre { white-space: pre-wrap; overflow-wrap: anywhere; font-variant-ligatures: none; }
      `}</style>
      <p>The parts an applet draws with, from <code>"parachute"</code>, drawn by the app in your look. Build from these and an applet looks like the rest of Parachute.</p>
      <Tabs label="Kinds of part" current={group} onChange={setGroup} tabs={GROUPS.map((g) => ({ key: g, label: g }))} />
      {group === "All" && own !== null && <Yours own={own} late={late} />}
      {parts.map((p) => <Shown key={p.name} p={p} />)}
      {(group === "All" || group === "Layout") && LAYOUT.map((l) => (
        <section className="parts-part" id={l.name} key={l.name} aria-label={l.name}>
          <h2>{l.name}</h2>
          <p><Words>{l.what}</Words></p>
          <div className="parts-example"><l.Example /></div>
          <details><summary>The code</summary><pre>{l.code}</pre></details>
        </section>
      ))}
    </Page>
  );
}
