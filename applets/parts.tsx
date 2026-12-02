// Parts: every part of the kit, drawn live with made-up content, with when to use it, its props and the code.
// MADE FROM src/kit/catalogue.ts by `npm run catalogue` (src/kit/catalogue.gen.ts). Don't edit this file: change the
// catalogue, or the part's types in applets/parachute.d.ts, and run it again. src/kit/catalogue.test.tsx fails when
// this file is stale. The app shows it at Settings › Your AI › Parts for building applets; it asks for nothing of the vault.
import { type ReactNode, useState } from "react";
import { Button, Card, Choice, Days, Drawer, Empty, Field, Fields, List, Loading, MailBody, Note, Page, Problem, Said, Search, still, Table, Tabs, toast, useSaved, useTheme, when, Write } from "parachute";

function TabsExample() {
  const [tab, setTab] = useState("reading");
  return (
    <>
      <Tabs label="Shelves" current={tab} onChange={setTab}
        tabs={[{ key: "reading", label: "Reading", count: 2 }, { key: "want", label: "Want to read" }, { key: "read", label: "Read" }]} />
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

function ListExample() {
  return (
    <>
      <List label="Reading · 2" rows={[
        { key: "1", title: "The Overstory", meta: "Richard Powers", aside: "p. 212", glyph: "❧", onPress: () => {} },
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
      <Days counts={[1, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1, 0, 1, 1, 1, 0, 1, 1, 1, 1, 1, 0, 1, 1, 1, 1, 1]} label="Stretching, the last four weeks" />
    </>
  );
}

function FieldExample() {
  return (
    <>
      <Field label="Add a book" placeholder="A title" action="Add" onAction={(title) => toast(`Added ${title}`)} />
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
        <Button kind="primary" onClick={() => toast("Saved")}>Save</Button>
        <Button>Later</Button>
        <Button kind="quiet">Cancel</Button>
        <Button small>Small</Button>
      </div>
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
      <Empty>No books yet. Add one above, or ask your AI.</Empty>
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

function MailBodyExample() {
  return (
    <>
      <MailBody text={"Hello Dana,\n\nThe proofs are ready. Tell me which cover you want.\n\n> On Monday you wrote:\n> Send them when they're ready."} />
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
        <Card title="In progress"><p>2 projects</p></Card>
        <Card title="Overdue"><p>1 project</p></Card>
        <Card title="Budget"><p>4,500</p></Card>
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

type Part = { name: string; group: string; level: number; what: string; use: string; instead: string; why: string; code: string; props: string[][]; Example: (() => ReactNode) | null };
const PARTS: Part[] = [
  { name: "Page", group: "The screen", level: 1, what: "The applet's screen: its title, one width and margin, a way back, pull to read again.", use: "Start every applet with it. Give `onRefresh` your load function; `wide` for a board or a table on a computer.", instead: "Never a main element or a page title of your own.", why: "the Parts page is itself a Page (its title, its width and its margins)",
    code: "<Page title=\"Reading\" kicker=\"Shelf\" aside={<Button small>Sort</Button>} onRefresh={load}>\n  <List label=\"Reading\" rows={rows} />\n</Page>",
    props: [["title?","ReactNode"],["kicker?","ReactNode"],["aside?","ReactNode"],["back?","{ label: string; onPress: () => void }"],["onRefresh?","() => unknown"],["wide?","boolean"],["scroll?","boolean"],["start?","\"first\" | \"last\""],["className?","string"],["children?","ReactNode"]],
    Example: null },
  { name: "Tabs", group: "The screen", level: 1, what: "Places to switch between in one screen. The one shown is marked.", use: "A few views of the same things (Open, Done; Want, Reading, Finished). More than fit scroll sideways.", instead: "Not for filters that combine, and not for navigation between applets.", why: "",
    code: "const [tab, setTab] = useState(\"reading\");\n\n<Tabs label=\"Shelves\" current={tab} onChange={setTab}\n  tabs={[{ key: \"reading\", label: \"Reading\", count: 2 }, { key: \"want\", label: \"Want to read\" }, { key: \"read\", label: \"Read\" }]} />",
    props: [["label","string"],["tabs","readonly { key: string; label: ReactNode; count?: number }[]"],["current","string"],["onChange","(key: string) => void"]],
    Example: TabsExample },
  { name: "Drawer", group: "The screen", level: 4, what: "A panel that rises from the foot of the screen over the page.", use: "A record's detail, a short form or a choice, opened from a row. It follows the finger and gives focus back.", instead: "Not a second screen: a long form or a reading view is a screen of its own (hold `onBack`).", why: "",
    code: "const [open, setOpen] = useState(false);\n\n<Button onClick={() => setOpen(true)}>Open the drawer</Button>\n<Drawer open={open} onClose={() => setOpen(false)} title=\"The Overstory\">\n  <p>Richard Powers. Page 212 of 502.</p>\n  <div className=\"pa-actions\">\n    <Button kind=\"primary\" onClick={() => setOpen(false)}>Finished</Button>\n    <Button kind=\"quiet\" onClick={() => setOpen(false)}>Close</Button>\n  </div>\n</Drawer>",
    props: [["open","boolean"],["onClose","() => void"],["title?","ReactNode"],["label?","string"],["children?","ReactNode"]],
    Example: DrawerExample },
  { name: "Pages", group: "The screen", level: 7, what: "A part of a screen that scrolls on its own: a talk between a head and the line you write in.", use: "Only for a part of a screen that scrolls on its own, under a head that stays: a conversation. A whole screen that opens at its newest is `<Page start=\"last\">`; every other screen scrolls as a `Page`.", instead: "", why: "it fills the room its box gives it, so it needs a screen of its own",
    code: "<Pages start=\"last\">\n  {messages.map((m) => <p key={m.id}>{m.text}</p>)}\n</Pages>",
    props: [["start?","\"first\" | \"last\""],["name?","string"],["handle?","Ref<{ toElement(el: Element): void; toEnd(): void; toStart(): void } | null>"],["className?","string"],["children?","ReactNode"]],
    Example: null },
  { name: "List", group: "Showing things", level: 1, what: "Things of a kind, as rows under a label.", use: "Any list: tasks, clients, books, orders. A row has a title, a line under it (`meta`), a word at the right (`aside`), a mark (`glyph`), a box to tick (`check`), a count (`badge`), and words across its foot for what wants the person (`under`). A row with `onPress` is a button; one that opens a page of its own says so with `go` (a ›), and its `aside` says what is set there now.", instead: "Never a list element of your own, and never one `Card` per row. A status is a word in `aside` or `meta`, not a coloured pill.", why: "",
    code: "<List label=\"Reading · 2\" rows={[\n  { key: \"1\", title: \"The Overstory\", meta: \"Richard Powers\", aside: \"p. 212\", glyph: \"❧\", onPress: () => {} },\n  { key: \"2\", title: \"Braiding Sweetgrass\", meta: \"Robin Wall Kimmerer\", badge: 3, strong: true, onPress: () => {} },\n  { key: \"3\", title: \"Return the library copy\", check: false, under: \"Late\", onPress: () => {} },\n]} />",
    props: [["label?","ReactNode"],["hideLabel?","boolean"],["rows","readonly Row[]"],["more?","{ label: string; onPress: () => void; busy?: boolean }"],["rows[].key?","string"],["rows[].title","ReactNode"],["rows[].meta?","ReactNode"],["rows[].aside?","ReactNode"],["rows[].glyph?","string"],["rows[].check?","boolean"],["rows[].onPress?","() => void"],["rows[].badge?","ReactNode"],["rows[].strong?","boolean"],["rows[].current?","boolean"],["rows[].under?","ReactNode"],["rows[].label?","string"],["rows[].data?","Record<string, string>"],["rows[].go?","boolean"]],
    Example: ListExample },
  { name: "Card", group: "Showing things", level: 1, what: "A block that stands apart from the rows around it, with a title.", use: "A summary, the one thing to decide, a figure that matters. Buttons in it go in a `pa-actions` row.", instead: "Use few: rows are a `List`, not cards. For cards side by side, put them in a `pa-grid`.", why: "",
    code: "<Card title=\"Seed order\">\n  <p>Rye, late kale, the striped beans from last year.</p>\n  <div className=\"pa-actions\"><Button small kind=\"primary\">Send it</Button><Button small>Later</Button></div>\n</Card>",
    props: [["title?","ReactNode"],["children?","ReactNode"]],
    Example: CardExample },
  { name: "Table", group: "Showing things", level: 3, what: "Records as rows and columns. The first column stays in view; a header can sort.", use: "When the columns are the point: orders with a total and a date, figures to compare.", instead: "On a phone a `List` reads better for anything with fewer than three columns.", why: "",
    code: "<Table label=\"Orders\" columns={[{ key: \"customer\", label: \"Customer\" }, { key: \"placed\", label: \"Placed\" }, { key: \"total\", label: \"Total\", align: \"end\" }]}\n  rows={[\n    { key: \"1041\", cells: { customer: \"June Halloran\", placed: \"Nov 29\", total: \"64.50\" }, onPress: () => {} },\n    { key: \"1040\", cells: { customer: \"Chidi Abara\", placed: \"Nov 28\", total: \"18.00\" }, onPress: () => {} },\n  ]} />",
    props: [["label","string"],["columns","readonly { key: string; label: ReactNode; align?: \"start\" | \"end\"; width?: number; sortable?: boolean }[]"],["rows?","readonly { key: string; cells: Record<string, ReactNode>; onPress?: () => void; current?: boolean; label?: string }[]"],["groups?","readonly { key: string; label: ReactNode; count?: number; rows: readonly { key: string; cells: Record<string, ReactNode>; onPress?: () => void; current?: boolean; label?: string }[] }[]"],["sort?","{ by: string; dir: \"asc\" | \"desc\" }"],["onSort?","(key: string) => void"],["more?","{ label: string; onPress: () => void; busy?: boolean }"]],
    Example: TableExample },
  { name: "Fields", group: "Showing things", level: 3, what: "A record's fields, name and value, each changed where it stands.", use: "A record's detail or a short form over its fields: a choice, a number, a date, yes or no, a line of text. `onSave(name, value)` runs on Enter or on leaving a field, and on the pick for a choice. Say what went wrong in it (a `toast`) and throw: a rejection puts the old value back.", instead: "Not for a note's body or a long answer: that is `Write`.", why: "",
    code: "<Fields label=\"This book\" onSave={() => {}} fields={[\n  { name: \"status\", kind: \"choice\", choices: [\"want\", \"reading\", \"finished\"], value: \"reading\" },\n  { name: \"pages\", kind: \"number\", value: 502 },\n  { name: \"lent\", label: \"Lent out\", kind: \"yesno\", value: false },\n]} />",
    props: [["label?","string"],["fields","readonly { name: string; label?: ReactNode; kind?: \"text\" | \"number\" | \"yesno\" | \"choice\" | \"date\" | \"list\" | \"long\"; choices?: readonly string[]; value: unknown; readOnly?: boolean }[]"],["onSave?","(name: string, value: unknown) => Promise<unknown> | void"]],
    Example: FieldsExample },
  { name: "Days", group: "Showing things", level: 1, what: "What happened, a day at a time: a strip of marks, weeks set apart, today marked.", use: "A habit's last four weeks, a streak, how often something was written. Give `counts` (one number a day, today last) or `times`. With `inline` it sits in a row's `meta`.", instead: "It shows; it is not a control. The kit has no progress bar: say progress in words (\"3 of 5 this week\") or with `Days`.", why: "",
    code: "<Days counts={[1, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1, 0, 1, 1, 1, 0, 1, 1, 1, 1, 1, 0, 1, 1, 1, 1, 1]} label=\"Stretching, the last four weeks\" />",
    props: [["counts?","readonly number[]"],["times?","readonly (string | number | null | undefined)[]"],["days?","number"],["label?","string"],["inline?","boolean"]],
    Example: DaysExample },
  { name: "Field", group: "Taking words", level: 1, what: "One line to write on, with its one action.", use: "Adding a thing by name: a task, a book, a client. `onAction(text)` runs on the button or Enter, and the line clears itself.", instead: "Never a raw input. Several values at once are `Fields`; more than a line is `Write`.", why: "",
    code: "<Field label=\"Add a book\" placeholder=\"A title\" action=\"Add\" onAction={(title) => toast(`Added ${title}`)} />",
    props: [["label","ReactNode"],["placeholder?","string"],["action?","string"],["onAction?","(text: string) => unknown"],["value?","string"],["onChange?","(text: string) => void"],["clearOnAction?","boolean"]],
    Example: FieldExample },
  { name: "Write", group: "Taking words", level: 1, what: "A box to write in, and its action.", use: "A note, a message, a longer answer. `line` makes it one line that grows; `dock` pins it at the foot of the screen, as a chat's box.", instead: "Never a raw textarea.", why: "",
    code: "const [draft, setDraft] = useState(\"\");\n\n<Write label=\"A note about it\" labelled value={draft} onChange={setDraft} onSend={() => { toast(\"Kept\"); setDraft(\"\"); }} send=\"Keep\" />",
    props: [["label","string"],["labelled?","boolean"],["value","string"],["onChange","(text: string) => void"],["onSend?","() => unknown"],["send?","ReactNode"],["sendLabel?","string"],["canSend?","boolean"],["busy?","boolean"],["enter?","\"send\" | \"newline\""],["line?","boolean"],["dock?","boolean"],["maxLength?","number"],["placeholder?","string"],["inputRef?","Ref<HTMLTextAreaElement | null>"],["onKeyDown?","(e: KeyboardEvent<HTMLTextAreaElement>) => void"],["children?","ReactNode"]],
    Example: WriteExample },
  { name: "Search", group: "Taking words", level: 1, what: "A search box. Enter searches; emptying it searches for nothing.", use: "Finding among more rows than fit a screen. With `live`, it searches at each pause in typing.", instead: "", why: "",
    code: "const [found, setFound] = useState(\"\");\n\n<Search label=\"Search the shelf\" placeholder=\"Search\" live={300} onSearch={setFound} />\n<p>{found ? `Looking for “${found}”` : \"Nothing typed yet.\"}</p>",
    props: [["label","string"],["placeholder?","string"],["value?","string"],["onChange?","(text: string) => void"],["onSearch","(text: string) => void"],["live?","number"]],
    Example: SearchExample },
  { name: "Record", group: "Taking words", level: 1, what: "The microphone button: the app's own recorder.", use: "A voice note. `onRecorded({ bytes, type, duration })` runs on Send; hand it to `voiceNote` to make it a note the hub transcribes.", instead: "Never the browser's microphone: the frame has none.", why: "it opens the app's recorder, which an applet reaches only with `reach: [voice]` on its card",
    code: "<Write label=\"Say something\" value={text} onChange={setText} onSend={send} send=\"Send\">\n  <Record onRecorded={(r) => voiceNote(r, (body) => vault.createRecord({ path: `Journal/${when.path(Date.now())}`, body }))} />\n</Write>",
    props: [["onRecorded","(r: { bytes: ArrayBuffer; type: string; duration: number }) => unknown"],["label?","string"],["max_s?","number"],["disabled?","boolean"],["kind?","\"primary\" | \"plain\" | \"quiet\""],["small?","boolean"],["children?","ReactNode"]],
    Example: null },
  { name: "Button", group: "Actions", level: 1, what: "A button in the app's look.", use: "`primary` for the one main action of a screen; plain (the default) for the rest; `quiet` for a way out. `small` inside a row or a card. It takes `onClick`.", instead: "Never a raw button element, and never a colour of your own on one. Side by side, they go in a `pa-actions` row.", why: "",
    code: "<div className=\"pa-actions\">\n  <Button kind=\"primary\" onClick={() => toast(\"Saved\")}>Save</Button>\n  <Button>Later</Button>\n  <Button kind=\"quiet\">Cancel</Button>\n  <Button small>Small</Button>\n</div>",
    props: [["kind?","\"primary\" | \"plain\" | \"quiet\""],["small?","boolean"],["busy?","boolean"]],
    Example: ButtonExample },
  { name: "toast", group: "Actions", level: 1, what: "A short word after an action, rising at the foot of the screen and gone by itself.", use: "Saying what a tap did: \"Saved\", \"Not sent: offline\". With `{ error: true }` for what failed after an action.", instead: "Not for what failed while reading: that is `Problem`, which stays and offers Try again.", why: "",
    code: "<div className=\"pa-actions\">\n  <Button onClick={() => toast(\"Saved\")}>Say it worked</Button>\n  <Button onClick={() => toast(\"Not saved: it changed somewhere else\", { error: true })}>Say it failed</Button>\n</div>",
    props: [["toast(text: string, opts?: { error?: boolean }): void",""]],
    Example: toastCallExample },
  { name: "Choice", group: "Actions", level: 10, what: "One of two to four, side by side, with a line under it saying what the chosen one does.", use: "A setting: light or dark, how often, which view. Each option may say what it does (`says`), so the choice explains itself before and after the tap.", instead: "More than four, or options with long words: a `List` of rows with `check`. Never radios of your own.", why: "",
    code: "const [motion, setMotion] = useState<\"flowing\" | \"still\">(\"flowing\");\n\n<Choice label=\"Motion\" value={motion} onChange={setMotion} options={[\n  { value: \"flowing\", label: \"Flowing\", says: \"Sheets rise and pages ease in, briefly.\" },\n  { value: \"still\", label: \"Still\", says: \"Nothing moves.\" },\n]} />",
    props: [["label","string"],["options","readonly { value: T; label: string; says?: ReactNode }[]"],["value","T"],["onChange","(value: T) => void"],["disabled?","boolean"]],
    Example: ChoiceExample },
  { name: "Said", group: "Actions", level: 10, what: "The one line that says what a tap just did, under the thing tapped.", use: "After a change that stays on the screen: a setting, a form you keep using. In ink with a tick; `then` says what follows, quieter.", instead: "After an action that leaves the screen or finishes a task, `toast`. While reading, `Loading`. Never a status line of your own.", why: "",
    code: "const [said, setSaid] = useState(\"\");\n\n<div>\n  <Button onClick={() => setSaid(\"Saved to Inbox.\")}>Keep it</Button>\n  <Said then=\"It shows in Vault.\">{said}</Said>\n</div>",
    props: [["children?","ReactNode"],["then?","ReactNode"]],
    Example: SaidExample },
  { name: "Empty", group: "States", level: 1, what: "What shows when there is nothing yet: a sprig and a line.", use: "An empty list. Say what to do next, in the person's words.", instead: "", why: "",
    code: "<Empty>No books yet. Add one above, or ask your AI.</Empty>",
    props: [["children?","ReactNode"]],
    Example: EmptyExample },
  { name: "Loading", group: "States", level: 1, what: "The quiet line while something is read.", use: "While the first read is on its way. It shows only after 300 ms, so a quick read never flashes it.", instead: "Never a line or a spinner of your own.", why: "",
    code: "<Loading>Reading the shelf…</Loading>",
    props: [["children?","ReactNode"]],
    Example: LoadingExample },
  { name: "Problem", group: "States", level: 1, what: "What went wrong, said once, with Try again.", use: "A read that failed. Your words first; the error's own words sit under Details.", instead: "After an action that failed, a `toast` with `{ error: true }`.", why: "",
    code: "<Problem error={new Error(\"The vault didn't answer (timeout)\")} onRetry={() => toast(\"Trying again\")}>Couldn't read the shelf.</Problem>",
    props: [["error?","unknown"],["onRetry?","() => unknown"],["children?","ReactNode"]],
    Example: ProblemExample },
  { name: "Note", group: "Notes and links", level: 1, what: "A note's text as the app's note view draws it: markdown, and typed notes as their type.", use: "Showing a record's body. Give its `id` and its attached pictures are drawn; give `tags` and `fields` so a typed note draws as its type.", instead: "Never render markdown yourself.", why: "",
    code: "<Note path=\"Recipes/Rye bread\" body={\"## Rye bread\\n\\nMix 500 g rye with water and **rest it overnight**.\\n\\n- [ ] Feed the starter\\n- [x] Buy caraway\"} />",
    props: [["id?","string"],["body","string"],["path?","string"],["tags?","readonly string[]"],["fields?","Record<string, unknown>"],["onLink?","(target: string) => void"],["fetchBlob?","(src: string) => Promise<Blob>"]],
    Example: NoteExample },
  { name: "MailBody", group: "Notes and links", level: 9, what: "A message's body as a good mail app draws it, its HTML made safe.", use: "Mail, or any text or HTML that came from someone else. Its addresses are links (they open with `links` on the card), a quoted reply is folded, and web pictures wait for the person's yes.", instead: "", why: "",
    code: "<MailBody text={\"Hello Dana,\\n\\nThe proofs are ready. Tell me which cover you want.\\n\\n> On Monday you wrote:\\n> Send them when they're ready.\"} />",
    props: [["html?","string | null"],["text?","string | null"],["pictures?","boolean"],["onShowPictures?","() => void"],["inline?","(cid: string) => Promise<Blob | null>"]],
    Example: MailBodyExample },
  { name: "Link", group: "Notes and links", level: 1, what: "One link to a note or a web address.", use: "Naming a note inside your own words. A note opens in the app; a web address in the browser (with `links`).", instead: "Never an anchor of your own. To open a row's record, `link.open(record)` in its `onPress`.", why: "it asks the app where a note lives, which an applet does with `open` on its card",
    code: "<p>See <Link to=\"[[Rye bread]]\" from=\"Recipes/Index\">the rye bread</Link> for the timings.</p>",
    props: [["to","string"],["from?","string"],["children?","ReactNode"]],
    Example: null },
  { name: "Linked", group: "Notes and links", level: 1, what: "Plain text with the links in it drawn as `Link`s.", use: "A message or a line someone wrote that may name notes. With `web`, its web addresses too.", instead: "", why: "it asks the app where each note lives, which an applet does with `open` on its card",
    code: "<Linked text=\"Proofs are in [[Autumn catalogue]]; the brief is at https://example.com/brief\" web />",
    props: [["text","string"],["web?","boolean"]],
    Example: null },
  { name: "link", group: "Notes and links", level: 1, what: "The links as calls: open a note, follow a link, find the links in text.", use: "`link.open(record)` in a row's `onPress` opens that note in the app. `link.follow(target, { from })` follows a link as written.", instead: "", why: "it opens notes in the app, which an applet does with `open` on its card",
    code: "<List label=\"Books\" rows={books.map((b) => ({ key: b.id, title: b.path.replace(\"Books/\", \"\"), onPress: () => link.open(b) }))} />",
    props: [["to","(record: string | { id: string }) => Promise<string>"],["follow","(target: string, opts?: { from?: string; choose?: boolean }) => Promise<boolean>"],["open","(record: string | { id: string }) => Promise<boolean>"],["parse","(text: string) => unknown"],["find","(text: string) => unknown[]"]],
    Example: null },
  { name: "when", group: "Time and state", level: 1, what: "Dates and times, said one way in every applet, in the person's language.", use: "Every date and time you show. `when.short` for a row's `aside`, `when.day` for a heading, `when.ago` for how long since. A date alone (`\"2026-11-21\"`) is that day on this device.", instead: "Never the browser's own date formatting (`toLocaleDateString`, `Intl`, `getHours`) or a slice of an ISO string.", why: "",
    code: "const t = Date.now() - 26 * 60 * 60 * 1000;\n\n<List label=\"One time, six ways\" rows={[\n  { key: \"short\", title: \"when.short(t)\", aside: when.short(t) },\n  { key: \"day\", title: \"when.day(t)\", aside: when.day(t) },\n  { key: \"date\", title: \"when.date(t)\", aside: when.date(t) },\n  { key: \"time\", title: \"when.time(t)\", aside: when.time(t) },\n  { key: \"ago\", title: \"when.ago(t)\", aside: when.ago(t) },\n  { key: \"full\", title: \"when.full(t)\", aside: when.full(t) },\n]} />",
    props: [["time","(t: unknown) => string"],["day","(t: unknown, now?: Date) => string"],["date","(t: unknown, now?: Date) => string"],["short","(t: unknown, now?: Date) => string"],["full","(t: unknown, now?: Date) => string"],["ago","(t: unknown, now?: Date) => string"],["stamp","(t: unknown) => string"],["path","(t: unknown, seconds?: boolean) => string"],["parse","(t: unknown) => Date | null"]],
    Example: whenCallExample },
  { name: "useSaved", group: "Time and state", level: 1, what: "`useState` that the app keeps on this device.", use: "A draft, the tab it was on, the item open: anything that should be there when the applet opens again.", instead: "Never the browser's own storage: the frame has none. What should follow the person to another device is a field on a record.", why: "",
    code: "const [count, setCount] = useSaved(\"catalogue-count\", 0);\n\n<div className=\"pa-actions\">\n  <Button onClick={() => setCount(count + 1)}>Count one more</Button>\n  <span>{count} so far</span>\n</div>",
    props: [["useSaved<T>(key: string, initial: T): [T, (next: T | ((prev: T) => T)) => void]",""]],
    Example: useSavedCallExample },
  { name: "useTheme", group: "Time and state", level: 1, what: "The person's look as values: its colours, `scheme`, `density`, `motion`.", use: "Rarely: when code, not CSS, needs a value (a canvas, a chart). CSS reads the same values as variables (`var(--accent)`).", instead: "", why: "",
    code: "const theme = useTheme();\n\n<p>{theme ? `This screen is ${theme.scheme}, ${theme.density}, ${theme.motion}.` : \"Asking the app for the look…\"}</p>",
    props: [["useTheme(): Record<string, string> | null",""]],
    Example: useThemeCallExample },
  { name: "still", group: "Time and state", level: 7, what: "Whether nothing should move now: reduced motion, an e-paper screen, a still theme.", use: "Before any motion your own code makes (a drag, `requestAnimationFrame`). CSS on the theme's times needs nothing: they are 0 then.", instead: "", why: "",
    code: "<p>{still() ? \"Nothing moves on this screen.\" : \"This screen may move.\"}</p>",
    props: [["still(): boolean",""]],
    Example: stillCallExample },
  { name: "voiceNote", group: "Time and state", level: 1, what: "A recording made a note: the record is created, the sound attached, the hub asked for its words.", use: "In `Record`'s `onRecorded`. `create(body)` makes the record at a path of yours.", instead: "", why: "it writes a record and attaches the recording, so it needs a vault",
    code: "<Record onRecorded={(r) => voiceNote(r, (body) => vault.createRecord({ path: `Journal/${when.path(Date.now())}`, body }))} />",
    props: [["voiceNote(recording: { bytes: ArrayBuffer; type: string; duration: number }, create: (body: string) => Promise<{ id: string; updatedAt?: string | null; body_rev?: string | null }>): Promise<unknown>",""]],
    Example: null },
  { name: "useTranscripts", group: "Time and state", level: 1, what: "While a voice note waits for its words: reads again a few times, and says the line to show meanwhile.", use: "With `voiceNote`, on the list that shows the new note: `say(body)` is the waiting line (or null once the words are in), `strip(body)` the text without the hub's marker.", instead: "", why: "it reads records again while the hub writes a voice note's words, so it needs a vault",
    code: "const words = useTranscripts(notes.map((n) => n.body), load);\n\n<List label=\"Notes\" rows={notes.map((n) => ({ key: n.id, title: words.say(n.body) ?? words.strip(n.body) }))} />",
    props: [["useTranscripts(bodies: readonly (string | null | undefined)[], reload: () => unknown, opts?: { every?: number; times?: number }): { /** the line to show while this note waits for its words; null once they are in */ say(body: string | null | undefined): string | null; /** the note's text without the hub's marker */ strip(body: string | null | undefined): string; again(): void }",""]],
    Example: null },
];
const LAYOUT: { name: string; what: string; code: string; Example: () => ReactNode }[] = [
  { name: "pa-actions", what: "Buttons side by side, wrapping when there is no room: a card's, a drawer's, a form's.", code: "<div className=\"pa-actions\"><Button kind=\"primary\">Save</Button><Button kind=\"quiet\">Cancel</Button></div>", Example: paActionsCallExample },
  { name: "pa-grid", what: "Lists or cards side by side when there is room (about 280 px each), one under another on a phone. With `Page wide` for a board.", code: "<div className=\"pa-grid\">\n  <Card title=\"In progress\"><p>2 projects</p></Card>\n  <Card title=\"Overdue\"><p>1 project</p></Card>\n  <Card title=\"Budget\"><p>4,500</p></Card>\n</div>", Example: paGridCallExample },
  { name: "pa-tight", what: "For a box where your own CSS stacks buttons with no gap between them (a picker's choices): on a phone each button's tap stays inside its own box, so none takes its neighbour's. It lays nothing out itself.", code: "<div className=\"pa-tight\"><Button small>Mon</Button><Button small>Tue</Button></div>", Example: paTightCallExample },
];
const GROUPS = ["All","The screen","Showing things","Taking words","Actions","States","Notes and links","Time and state","Layout"];

/** A line of the catalogue's words: `code` between backticks drawn as code. */
function Words({ children }: { children: string }) {
  return <>{children.split("`").map((s, i) => (i % 2 ? <code key={i}>{s}</code> : s))}</>;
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
        {p.props.length > 0 && <List label="Props" rows={p.props.map(([name, type]) => ({ key: name, title: <code>{name}</code>, meta: type ? <code>{type}</code> : undefined }))} />}
      </details>
    </section>
  );
}

export default function Parts() {
  const [group, setGroup] = useSaved("group", "All");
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
      <p>The parts an applet draws with, from <code>"parachute"</code>, drawn by the app in your look. Build from these and an applet looks like the rest of Parachute with no CSS of its own.</p>
      <Tabs label="Kinds of part" current={group} onChange={setGroup} tabs={GROUPS.map((g) => ({ key: g, label: g }))} />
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
