# Compose a screen

<!-- MADE FROM src/kit/catalogue.ts (LAYOUT, ARCHETYPES) by `npm run catalogue`. Don't edit this page: change the catalogue and run it again. src/kit/catalogue.test.tsx fails when it is stale. -->

How the [parts](PARTS.md) make a whole screen: the classes that lay them out, the type roles for markup of your own,
and eight screens to start from. Why a screen is built this way: [DESIGN-RULES.md](DESIGN-RULES.md), "Composition".
Every class and part here is level 24, but `Trend`, `Board`, `Timeline` and `Month`, which are level 25: an applet that
uses them says `"needs"` with the highest level it uses (`25` with any of those four), or falls back.

## Layout

Class names that lay parts out, on the theme's spacing. Each track is `minmax(0, 1fr)`, so a table or a long word
inside never pushes the page sideways. Your own CSS for what is yours goes beside them, on the tokens.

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

### pa-stack

One column on the rhythm, its parts apart by the density's gap: `data-gap` `tight`, `loose` or `section` for more or less.

```tsx
<div className="pa-stack" data-gap="tight">
  <p className="pa-t-head">Garden plan</p>
  <p className="pa-t-small">Tomatoes along the south fence.</p>
</div>
```

### pa-cluster

Things on one line that wrap when there is no room: tags, a figure and its word, small buttons.

```tsx
<div className="pa-cluster"><Tag tone="success">Active</Tag><Tag>Garden</Tag><span className="pa-t-small">Changed Monday</span></div>
```

### pa-aside

Content with a 280 px column beside it from 960 px wide (its last child), one column below. With `Page wide`.

```tsx
<div className="pa-aside">
  <List label="Notes" rows={[{ key: "1", title: "Garden plan" }, { key: "2", title: "Seed list" }]} />
  <Facts columns={1} items={[{ label: "Notes", value: 2 }, { label: "Changed", value: "Monday" }]} />
</div>
```

### pa-cols

Twelve columns: a child takes `data-span="3"` to `"12"` of them from 640 px wide, and all twelve below. Never wider than the page.

```tsx
<div className="pa-cols">
  <div data-span="8"><Bars label="Hours a day this week" items={[{ label: "M", value: 6 }, { label: "T", value: 7 }, { label: "W", value: 5 }]} /></div>
  <div data-span="4"><Figure plain label="This week" value="18 h" /></div>
</div>
```

### pa-t

Type roles for markup of your own, each with its face, size, weight and colour from the look: `pa-t-display`, `pa-t-title`, `pa-t-head`, `pa-t-lead`, `pa-t-body`, `pa-t-small`, `pa-t-label`, and `pa-t-num` for figures that line up. Never a `font:` of your own.

```tsx
<div className="pa-stack" data-gap="tight">
  <p className="pa-t-label">Saved this year</p>
  <p className="pa-t-display pa-t-num">{num.money(4500, "USD")}</p>
  <p className="pa-t-small">Toward the garden fund</p>
</div>
```

### pa-tight

For buttons your own CSS stacks with no gap (a picker's choices): on a phone each tap stays in its own button. It lays nothing out.

```tsx
<div className="pa-tight"><Button small>Mon</Button><Button small>Tue</Button></div>
```

## Screens

Pick the one closest to what the applet is for, copy it, and make it this thing: its own words, its own data,
its empty screen. Each is type-checked against the kit and drawn live at Applets › Parts › Screens.

| Screen | For | Built from |
|---|---|---|
| [Dashboard](#dashboard) | How am I doing: a budget, a week, a project. | `Lead` with a `Ring`, a `StatGrid`, `Bars` in a `Section`, a short `List` of what needs you, side by side in `pa-cols` |
| [Tracker](#tracker) | Habits, a log, a streak: today's few things and how the weeks went. | `Lead` with a `Ring`, today's rows with `check` and `done` in a `Section`, `Days` for the weeks |
| [Board](#board) | Stages of work: what is waiting, what is being done, what is done. | a `plain` `Lead` (an opening with no box) with how far along, a `ChipGroup` to narrow it, the `Board` with `onMove`, and a `Drawer` with the card's `Facts` |
| [Collection](#collection) | Recipes, books, places: things to browse, find and open. | `Search`, a `ChipGroup` of kinds, `Card`s with `onPress` (and `media` for a cover) in a `pa-grid`, an `Empty` with its first action |
| [Record](#record) | One thing in full: a client, a plant, a trip. Its note, its facts, what happened. | `Split`: a `List` of them, and the one open as its `Note` (its name and words), its `Facts` and a `Section` with its `Timeline` |
| [Feed](#feed) | A journal, a log, notes over time: the newest first, grouped by day, and a way to add one. | `Write` to add one (`dock` on a screen of its own), then a `Timeline`, newest first, under a heading a day |
| [Planner](#planner) | Dates ahead: what is on which day, and what is late. | a `Callout` for what is late, the `Month` with a count a day, and an agenda `List` beside it, in `pa-cols` |
| [Form](#form) | Adding or setting up one thing: a few choices, grouped, and one action. | `Section`s of `Field`, `Choice` and `Switch`, one primary `Button`, and `Said` for what it did |

### Dashboard

How am I doing: a budget, a week, a project. Built from `Lead` with a `Ring`, a `StatGrid`, `Bars` in a `Section`, a short `List` of what needs you, side by side in `pa-cols`.

```tsx
const spent = 1204, budget = 1500;
const byCategory = [
  { label: "Groceries", value: 412, limit: 380 },
  { label: "Transport", value: 96, limit: 150 },
  { label: "Eating out", value: 140, limit: 200 },
  { label: "Home", value: 556, limit: 770 },
];

<Page title="Budget" wide>
  <Lead kicker="December" title="Spent so far" value={num.money(spent, "USD")}
    note={`${num.money(budget - spent, "USD")} left of ${num.money(budget, "USD")}, with 12 days to go.`}
    media={<Ring value={spent} of={budget} label={`${num.percent(spent / budget)} of the month's budget spent`}><span className="pa-t-head">{num.percent(spent / budget)}</span></Ring>}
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
  </div>
</Page>
```

### Tracker

Habits, a log, a streak: today's few things and how the weeks went. Built from `Lead` with a `Ring`, today's rows with `check` and `done` in a `Section`, `Days` for the weeks.

```tsx
const [done, setDone] = useState<Record<string, boolean>>({ stretch: true, read: true });
const habits = [
  { key: "stretch", title: "Stretch", meta: "12-day streak" },
  { key: "water", title: "Eight glasses of water" },
  { key: "read", title: "Read 20 pages" },
];
const count = habits.filter((h) => done[h.key]).length;

<Page title="Habits">
  <Lead kicker={when.date(Date.now())} title="Done today" value={`${count} of ${habits.length}`} note="A tick keeps a streak going."
    media={<Ring value={count} of={habits.length} label={`Today: ${count} of ${habits.length} habits done`}><span className="pa-t-head">{count}</span><span className="pa-t-label">of {habits.length}</span></Ring>} />
  <Section title="Habits" aside={<Button small kind="quiet" icon="plus">Add</Button>}>
    <List rows={habits.map((h) => ({ ...h, check: !!done[h.key], done: !!done[h.key], onPress: () => setDone({ ...done, [h.key]: !done[h.key] }) }))} />
  </Section>
  <Section title="Last four weeks" note="A tile a day, deeper for more done">
    <Days label="Habits done a day" counts={[1, 2, 3, 2, 0, 3, 3, 2, 1, 3, 3, 2, 2, 3, 1, 0, 2, 3, 3, 3, 2, 1, 3, 2, 3, 3, 2, 2]} />
  </Section>
</Page>
```

### Board

Stages of work: what is waiting, what is being done, what is done. Built from a `plain` `Lead` (an opening with no box) with how far along, a `ChipGroup` to narrow it, the `Board` with `onMove`, and a `Drawer` with the card's `Facts`.

```tsx
const [who, setWho] = useState("all");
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
const done = jobs.filter((j) => j.stage === "done").length;

<Page title="Studio" wide>
  <Lead plain kicker="December" title="Done this month" value={`${done} of ${jobs.length}`} note="One waiting on sizes from the hall." />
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
  </Drawer>
</Page>
```

### Collection

Recipes, books, places: things to browse, find and open. Built from `Search`, a `ChipGroup` of kinds, `Card`s with `onPress` (and `media` for a cover) in a `pa-grid`, an `Empty` with its first action.

```tsx
const [q, setQ] = useState("");
const [shelf, setShelf] = useState("reading");
const books = [
  { key: "1", title: "The Overstory", author: "Richard Powers", shelf: "reading", note: "Page 212 of 502" },
  { key: "2", title: "Piranesi", author: "Susanna Clarke", shelf: "reading", note: "Page 40 of 272" },
  { key: "3", title: "Braiding Sweetgrass", author: "Robin Wall Kimmerer", shelf: "want", note: "From Ines" },
];
const shown = books.filter((b) => b.shelf === shelf && b.title.toLowerCase().includes(q.toLowerCase()));

<Page title="Shelf" wide>
  <Search label="Search the shelf" value={q} onChange={setQ} onSearch={setQ} />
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
  )}
</Page>
```

### Record

One thing in full: a client, a plant, a trip. Its note, its facts, what happened. Built from `Split`: a `List` of them, and the one open as its `Note` (its name and words), its `Facts` and a `Section` with its `Timeline`.

```tsx
const [open, setOpen] = useState<string | null>("ines");
const day = 86_400_000;
const clients = [
  { key: "ines", name: "Ines Marlow", what: "Garden co-op", since: "March 2024", next: when.ymd(Date.now() + 3 * day), notes: "Prefers mornings. Invoices **net 30**.\n\n- [ ] Send the spring quote" },
  { key: "sam", name: "Sam Okafor", what: "Print shop", since: "June 2025", next: when.ymd(Date.now() + 18 * day), notes: "Wants proofs as PDF." },
];
const c = clients.find((x) => x.key === open);

<Page title="Clients" wide>
  <Split open={!!c} onBack={() => setOpen(null)} empty={<Empty icon="user" title="Pick a client">Their notes, facts and history open here.</Empty>}
    list={<List label="Clients" rows={clients.map((x) => ({ key: x.key, title: x.name, meta: x.what, current: x.key === open, onPress: () => setOpen(x.key) }))} />}
    detail={c && (
      <>
        <Note path={`Clients/${c.name}`} body={c.notes} />
        <Facts columns={3} items={[
          { label: "Client since", value: c.since, icon: "calendar" },
          { label: "Next call", value: when.until(c.next), icon: "phone" },
          { label: "Works with", value: c.what, icon: "briefcase" },
        ]} />
        <Section title="History">
          <Timeline label={`History with ${c.name}`} items={[
            { key: "quote", at: when.ymd(Date.now() - 2 * day), title: "Sent the winter quote", icon: "send" },
            { key: "call", at: when.ymd(Date.now() - 9 * day), title: "Call about the spring beds", meta: "40 minutes", icon: "phone" },
            { key: "paid", at: when.ymd(Date.now() - 30 * day), title: "Invoice paid", icon: "receipt", tone: "success" },
          ]} />
        </Section>
      </>
    )} />
</Page>
```

### Feed

A journal, a log, notes over time: the newest first, grouped by day, and a way to add one. Built from `Write` to add one (`dock` on a screen of its own), then a `Timeline`, newest first, under a heading a day.

```tsx
const [text, setText] = useState("");
const hour = 3_600_000;
const entries = [
  { key: "3", at: Date.now() - 2 * hour, title: "Walked the long way home", meta: "The light on the river." },
  { key: "2", at: Date.now() - 26 * hour, title: "Seed swap", meta: "Traded beans for kale." },
  { key: "1", at: Date.now() - 30 * hour, title: "Fixed the gate" },
];

<Page title="Journal">
  <Write label="Write an entry" value={text} onChange={setText} onSend={() => setText("")} placeholder="What happened?" />
  <Timeline label="Journal, newest first" items={entries.map((e) => ({ ...e, onPress: () => {} }))} />
</Page>
```

### Planner

Dates ahead: what is on which day, and what is late. Built from a `Callout` for what is late, the `Month` with a count a day, and an agenda `List` beside it, in `pa-cols`.

```tsx
const day = 86_400_000;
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
const show = (d: string) => { setPicked(d); setMonth(d.slice(0, 7)); };

<Page title="Plans" wide>
  {late.length > 0 && (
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
  </div>
</Page>
```

### Form

Adding or setting up one thing: a few choices, grouped, and one action. Built from `Section`s of `Field`, `Choice` and `Switch`, one primary `Button`, and `Said` for what it did.

```tsx
const [name, setName] = useState("");
const [often, setOften] = useState("daily");
const [remind, setRemind] = useState(true);
const [said, setSaid] = useState("");

<Page title="New habit">
  <Section title="The habit">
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
    <Button kind="primary" disabled={!name.trim()} onClick={() => setSaid(`${name.trim()} is on your list.`)}>Add the habit</Button>
  </div>
  <Said then="It shows under Habits.">{said}</Said>
</Page>
```
