// Morning Dashboard: what today holds, at a glance, first thing in the morning. The next thing on the calendar (or what
// is late) leads; today's events run down a timeline; the day's tasks tick off where they stand, and a new one is a line
// away; what waits in the inbox sits beside what comes tomorrow.
import { useEffect, useRef, useState } from "react";
import { Drawer, Empty, Field, Lead, List, Loading, Meter, onShown, Page, Problem, Section, Tag, Timeline, ready, toast, vault, when } from "parachute";

type Rec = { id: string; path: string; updatedAt: string | null; createdAt?: string | null; fields?: Record<string, unknown>; body?: string };
type Event = { id: string; title: string; start: string; end: string | null; where: string };
type Task = { id: string; path: string; title: string; due: string | null; done: boolean; updatedAt: string | null };
type Capture = { id: string; title: string; words: string; at: string | null };

const CAL = "Calendar/", TASKS = "Tasks/", INBOX = "Inbox/";
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const nameOf = (r: Rec, folder: string) => r.path.slice(folder.length).replace(/\.md$/i, "");
const cleanName = (s: string) => s.replace(/[\\/:*?"<>|#[\]]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
const firstLine = (s: string) => s.replace(/^#+\s.*$/m, "").trim().split("\n")[0]?.trim() ?? "";

const toEvent = (r: Rec): Event | null => {
  const f = r.fields ?? {};
  const start = text(f.start);
  if (!start || !when.parse(start)) return null;
  return { id: r.id, title: text(f.title) || nameOf(r, CAL), start, end: text(f.end) || null, where: text(f.where) };
};
const toTask = (r: Rec): Task => {
  const f = r.fields ?? {};
  return { id: r.id, path: r.path, title: text(f.title) || nameOf(r, TASKS), due: text(f.due) || null, done: f.done === true, updatedAt: r.updatedAt };
};
const toCapture = (r: Rec): Capture => ({
  id: r.id,
  title: text(r.fields?.title) || nameOf(r, INBOX),
  words: firstLine(r.body ?? ""),
  // a capture named by its day (`Inbox/2026-12-18 idea`) is from that day; else when it was made
  at: /^\d{4}-\d{2}-\d{2}\b/.exec(nameOf(r, INBOX))?.[0] ?? r.createdAt ?? r.updatedAt,
});
const ms = (t: string | null) => (t ? when.parse(t)?.getTime() ?? 0 : 0);
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export default function MorningDashboard() {
  const [events, setEvents] = useState<Event[] | null>(null);
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [inbox, setInbox] = useState<Capture[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [now, setNow] = useState(() => Date.now());
  // tasks ticked on this screen stay in view (struck through) until the next read, so a tap never makes a row vanish
  const [tickedHere, setTickedHere] = useState<Record<string, true>>({});
  const [adding, setAdding] = useState(false);
  const [first, setFirst] = useState(false); // the first task, from the empty screen

  const asked = useRef(0);
  const load = async () => {
    const n = ++asked.current;
    try {
      const [cal, todo, caps] = await Promise.all([
        vault.queryRecords({ pathPrefix: CAL, includeFields: true, limit: 500 }) as Promise<Rec[]>,
        vault.queryRecords({ pathPrefix: TASKS, includeFields: true, limit: 500 }) as Promise<Rec[]>,
        vault.queryRecords({ pathPrefix: INBOX, includeBody: true, limit: 20 }) as Promise<Rec[]>,
      ]);
      if (n !== asked.current) return;
      setEvents(cal.map(toEvent).filter((e): e is Event => e !== null).sort((a, b) => ms(a.start) - ms(b.start)));
      setTasks(todo.map(toTask));
      setInbox(caps.map(toCapture).sort((a, b) => ms(b.at) - ms(a.at)));
      setNow(Date.now());
      setError(null);
    } catch (e) {
      if (n === asked.current) setError(e);
    }
  };
  useEffect(() => {
    ready().then(load);
    // back on screen later in the morning: what is next moves on with the clock
    return typeof onShown === "function" ? onShown((on: boolean) => { if (on) setNow(Date.now()); }) : undefined;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const today = when.ymd(now);
  const tomorrow = when.ymd(now + 86_400_000);
  const dayOf = (e: Event) => when.ymd(ms(e.start));
  const endOf = (e: Event) => (e.end ? ms(e.end) : ms(e.start));

  const todays = (events ?? []).filter((e) => dayOf(e) === today);
  const tomorrows = (events ?? []).filter((e) => dayOf(e) === tomorrow);
  const ahead = (events ?? []).filter((e) => endOf(e) > now);
  const next = ahead[0] ?? null;
  const stillToday = todays.filter((e) => endOf(e) > now).length;
  const past = todays.filter((e) => endOf(e) <= now);
  const coming = [...todays, ...tomorrows].filter((e) => endOf(e) > now);
  const isNow = (e: Event) => ms(e.start) <= now && endOf(e) > now;

  const all = tasks ?? [];
  const late = all.filter((t) => !t.done && t.due !== null && t.due < today).sort((a, b) => (a.due! < b.due! ? -1 : a.due! > b.due! ? 1 : 0));
  // what is for today: late and due today, open first (late at the head), then what was done today
  const rank = (t: Task) => (t.done ? 2 : t.due !== null && t.due < today ? 0 : 1);
  const nowList = all
    .filter((t) => (t.due === null || t.due <= today) && (!t.done || tickedHere[t.id] || (t.updatedAt !== null && when.ymd(t.updatedAt) === today)))
    .sort((a, b) => rank(a) - rank(b) || (a.due ?? today).localeCompare(b.due ?? today));
  const later = all.filter((t) => t.due !== null && t.due > today && (!t.done || tickedHere[t.id])).sort((a, b) => (a.due! < b.due! ? -1 : 1));
  const open = nowList.filter((t) => !t.done).length;
  const doneCount = nowList.length - open;

  const tick = async (t: Task) => {
    if (!t.updatedAt) return toast("This task has no version to save against. Pull down to read it again.", { error: true });
    const to = !t.done;
    setTasks((ts) => ts && ts.map((x) => (x.id === t.id ? { ...x, done: to } : x)));
    setTickedHere((h) => ({ ...h, [t.id]: true }));
    try {
      const saved: Rec = await vault.updateRecord(t.id, { if_updated_at: t.updatedAt, fields: { done: to } });
      setTasks((ts) => ts && ts.map((x) => (x.id === t.id ? { ...x, done: to, updatedAt: saved.updatedAt ?? x.updatedAt } : x)));
    } catch (e) {
      setTasks((ts) => ts && ts.map((x) => (x.id === t.id ? { ...x, done: t.done } : x)));
      const conflict = (e as { status?: number })?.status === 409;
      toast(conflict ? `${t.title} changed elsewhere. It is read again: tick it once more.` : `${t.title} isn't ${to ? "ticked off" : "back on the list"}: your vault didn't take the change. Try again.`, { error: true });
      if (conflict) void load();
    }
  };

  const add = async (raw: string) => {
    const title = cleanName(raw);
    if (!title) return;
    if (all.some((t) => t.path === `${TASKS}${title}`)) return toast(`There is already a task called ${title}.`, { error: true });
    setAdding(true);
    try {
      const made: Rec = await vault.createRecord({ path: `${TASKS}${title}`, body: "", types: ["task"], fields: { title, due: today, done: false } });
      setTasks((ts) => [...(ts ?? []), toTask({ ...made, fields: { title, due: today, done: false } })]);
      toast(`Added ${title} for today.`);
    } catch (e) {
      toast(`${title} isn't added: your vault didn't take it. Try again.`, { error: true });
      throw e; // the line keeps what was written
    } finally {
      setAdding(false);
    }
  };
  const quickAdd = <Field label="Add a task for today" placeholder="Call the school, buy rye…" action={adding ? "Adding…" : "Add"} onAction={add} />;

  // ── the one thing that matters this morning ──
  const lead = (() => {
    const lateNote = late.length ? ` ${count(late.length, "task")} ${late.length === 1 ? "is" : "are"} late.` : "";
    if (next && dayOf(next) === today) {
      const place = next.where ? ` · ${next.where}` : "";
      return isNow(next)
        ? <Lead kicker="On now" title={next.title} value={`Until ${when.time(endOf(next))}`} note={`Started ${when.time(next.start)}${place}.${lateNote}`} />
        : <Lead kicker={`Next · ${when.until(next.start)}`} title={next.title} value={when.time(next.start)} note={`${next.where || "No place given"}${next.end ? `, until ${when.time(next.end)}` : ""}.${lateNote}`} />;
    }
    if (late.length) {
      return <Lead tone="warning" kicker="Late" title={late.length === 1 ? late[0].title : `${late[0].title}, and ${count(late.length - 1, "more")}`}
        value={count(late.length, "task")} note={`Due ${when.day(late[0].due!)}. Tick it off below once it is done.`} />;
    }
    if (open) {
      const first = nowList.find((t) => !t.done)!;
      return <Lead kicker={todays.length ? "Nothing more on the calendar today" : "Nothing on the calendar today"} title="Due today" value={count(open, "task")}
        note={`${open === 1 ? "It is" : "First"}: ${first.title}.${next ? ` Next on the calendar: ${next.title}, ${when.until(next.start)}.` : ""}`} />;
    }
    return <Lead tone="success" kicker="All clear" title="Nothing more due today" value="Free"
      note={next ? `Next on the calendar: ${next.title}, ${when.until(next.start)}.` : "No events ahead and every task done."} />;
  })();

  const loaded = events !== null && tasks !== null && inbox !== null;
  const nothingAtAll = loaded && events.length === 0 && tasks.length === 0 && inbox.length === 0;

  const taskRow = (t: Task) => ({
    key: t.id,
    title: t.title,
    check: t.done,
    done: t.done,
    meta: t.due && t.due < today ? `Due ${when.short(t.due)}` : undefined,
    aside: !t.done && t.due !== null && t.due < today ? <Tag tone="danger">Late</Tag> : t.due && t.due > today ? when.until(t.due) : undefined,
    label: `${t.title}, ${t.done ? "done" : "not done"}${!t.done && t.due !== null && t.due < today ? `, late since ${when.day(t.due)}` : ""}`,
    onPress: () => void tick(t),
  });

  return (
    <Page title="Today" kicker={when.date(now)} wide onRefresh={load}>
      {error ? (
        <Problem error={error} onRetry={load}>Couldn't read your calendar, tasks and inbox.</Problem>
      ) : !loaded ? (
        <Loading>Reading today…</Loading>
      ) : nothingAtAll ? (
        <>
          <Empty icon="sun" title="Your morning, at a glance" action={{ label: "Add a task", onPress: () => setFirst(true) }}>
            Today's events, the tasks due and what waits to be sorted, each morning. Start with a task for today.
          </Empty>
          <Drawer open={first} onClose={() => setFirst(false)} title="A task for today">
            <Field label="What needs doing?" placeholder="Call the school, buy rye…" action={adding ? "Adding…" : "Add"} onAction={async (t: string) => { await add(t); setFirst(false); }} />
          </Drawer>
        </>
      ) : (
        <>
          <div className="pa-cols">
            <div data-span="7" className="pa-stack">
              {lead}
              <Section title="Tasks" note={nowList.length ? `${doneCount} of ${nowList.length} done today` : "Nothing due today"}
                aside={late.length ? <Tag tone="danger">{late.length} late</Tag> : undefined}>
                {nowList.length ? <Meter value={doneCount} of={nowList.length} label={`${doneCount} of ${nowList.length} of today's tasks done`} /> : null}
                {quickAdd}
                {nowList.length ? <List label="Due today" hideLabel rows={nowList.map(taskRow)} /> : null}
                {later.length ? <List label="Coming up" rows={later.slice(0, 5).map(taskRow)} /> : null}
              </Section>
            </div>
            <div data-span="5" className="pa-stack">
              <Section title="Calendar" note={todays.length ? `${count(todays.length, "event")} today${stillToday < todays.length ? `, ${stillToday} still to come` : ""}` : "Nothing on it today"}>
                <div className="pa-stack">
                {coming.length ? (
                  <Timeline label="What is still to come today and tomorrow" items={coming.map((e) => {
                    const state = isNow(e) ? "On now" : e === next ? "Next" : "";
                    return {
                      key: e.id,
                      at: e.start,
                      title: e.title,
                      meta: [state, e.where, e.end ? when.duration(endOf(e) - ms(e.start)) : ""].filter(Boolean).join(" · "),
                      ...(state ? { icon: "clock" as const, tone: "accent" as const } : {}),
                    };
                  })} />
                ) : (
                  <p className="pa-t-small">Nothing more on the calendar today or tomorrow.</p>
                )}
                {past.length ? <p className="pa-t-small">Earlier today: {past.map((e) => e.title).join(", ")}.</p> : null}
                </div>
              </Section>
              <Section title="Inbox" note={inbox.length ? `${count(inbox.length, "capture")} to sort` : "Nothing waiting"}>
                {inbox.length ? (
                  <List label="Captures" hideLabel rows={inbox.map((c) => ({ key: c.id, title: c.title, meta: c.words || undefined, aside: c.at ? when.short(c.at) : undefined }))} />
                ) : null}
              </Section>
            </div>
          </div>
        </>
      )}
    </Page>
  );
}
