# Compose a screen

<!-- MADE FROM src/kit/catalogue.ts (LAYOUT, ARCHETYPES) by `npm run catalogue`. Don't edit this page: change the catalogue and run it again. src/kit/catalogue.test.tsx fails when it is stale. -->

How the [parts](PARTS.md) make a whole screen: the classes that lay them out, the type roles for markup of your own,
and five screens to start from. Why a screen is built this way: [DESIGN-RULES.md](DESIGN-RULES.md), "Composition".
Every class and part here is level 24: an applet that uses them says `"needs": 24`, or falls back.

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
| [Collection](#collection) | Recipes, books, places: things to browse, find and open. | `Search`, a `ChipGroup` of kinds, `Card`s with `onPress` (and `media` for a cover) in a `pa-grid`, an `Empty` with its first action |
| [Feed](#feed) | A journal, a log, notes over time: the newest first, grouped by day, and a way to add one. | a `Section` a day (`when.day`) with its `List`, `Write` to add (`dock` on a screen of its own) |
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

### Feed

A journal, a log, notes over time: the newest first, grouped by day, and a way to add one. Built from a `Section` a day (`when.day`) with its `List`, `Write` to add (`dock` on a screen of its own).

```tsx
const [text, setText] = useState("");
const hour = 3_600_000;
const entries = [
  { key: "3", at: Date.now() - 2 * hour, title: "Walked the long way home", body: "The light on the river." },
  { key: "2", at: Date.now() - 26 * hour, title: "Seed swap", body: "Traded beans for kale." },
  { key: "1", at: Date.now() - 30 * hour, title: "Fixed the gate" },
];
const days = [...new Set(entries.map((e) => when.day(e.at)))];

<Page title="Journal">
  {days.map((d) => (
    <Section key={d} title={d}>
      <List rows={entries.filter((e) => when.day(e.at) === d).map((e) => ({ key: e.key, title: e.title, meta: e.body, aside: when.time(e.at), onPress: () => {} }))} />
    </Section>
  ))}
  <Write label="Write an entry" value={text} onChange={setText} onSend={() => setText("")} placeholder="What happened?" />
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
