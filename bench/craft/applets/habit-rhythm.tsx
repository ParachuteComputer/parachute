// Habit rhythm: today's habits to tick, and how my habits and energy have gone over the weeks.
// Reads and writes Rhythm/Habits/ (title, icon, per_week, days: the YYYY-MM-DD days it was done) and Rhythm/Energy/
// (one record a day: day, level 1 to 5). Started from the Tracker screen (docs/SCREENS.md).
import { useEffect, useRef, useState } from "react";
import {
  Choice, Days, Drawer, Empty, Field, Lead, List, Loading, Month, Page, Problem, Ring, Row, Said, Section,
  Spark, StatGrid, Tag, Bars, Button, num, ready, toast, useTheme, vault, when,
} from "parachute";

type Rec = { id: string; path: string; updatedAt: string | null; fields?: Record<string, unknown> };
type Habit = { id: string; path: string; updatedAt: string | null; title: string; icon?: string; perWeek: number; days: string[] };
type Energy = { id: string; path: string; updatedAt: string | null; day: string; level: number };

const HABITS = "Rhythm/Habits/";
const ENERGY = "Rhythm/Energy/";
const DAY = 86_400_000;
const LEVELS = [
  { value: "1", label: "1", says: "Running on empty." },
  { value: "2", label: "2", says: "Low, getting by." },
  { value: "3", label: "3", says: "Steady, an ordinary day." },
  { value: "4", label: "4", says: "Good, with some to spare." },
  { value: "5", label: "5", says: "Bright, a lot to give." },
];
const OFTEN = [
  { value: "3", label: "3 a week", says: "Three days a week is the aim." },
  { value: "5", label: "5 a week", says: "Five days a week is the aim." },
  { value: "7", label: "Every day", says: "Every day is the aim." },
];

// days as keys (when.ymd: this device's day), and walking them at noon, so a change of clocks never skips one
const noon = (d: string) => (when.parse(d)?.getTime() ?? Date.now()) + 12 * 3_600_000;
const shift = (d: string, n: number) => when.ymd(noon(d) + n * DAY);
const between = (a: string, b: string) => Math.round((noon(b) - noon(a)) / DAY);
/** Monday of the week a day is in (2024-01-01 was a Monday): weeks start on Monday, as Month and Days draw them. */
const monday = (d: string) => shift(d, -(((between("2024-01-01", d) % 7) + 7) % 7));
const nameOf = (r: Rec) => r.path.slice(r.path.lastIndexOf("/") + 1);
const cleanName = (s: string) => s.replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
const isDay = (x: unknown): x is string => typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x);
const iconFor = (title: string) => {
  const t = title.toLowerCase();
  if (/water|drink|glass/.test(t)) return "droplet";
  if (/read|book|page/.test(t)) return "book-open";
  if (/walk|run|step|stretch|yoga/.test(t)) return "footprints";
  if (/sleep|bed|lights/.test(t)) return "moon";
  if (/write|journal/.test(t)) return "edit";
  return "check-circle";
};

const habitOf = (r: Rec): Habit => {
  const f = r.fields ?? {};
  const per = Number(f.per_week);
  return {
    id: r.id, path: r.path, updatedAt: r.updatedAt,
    title: typeof f.title === "string" && f.title.trim() ? f.title : nameOf(r),
    icon: typeof f.icon === "string" ? f.icon : undefined,
    perWeek: per >= 1 && per <= 7 ? Math.round(per) : 7,
    days: Array.isArray(f.days) ? [...new Set(f.days.filter(isDay))] : [],
  };
};
const energyOf = (r: Rec): Energy | null => {
  const f = r.fields ?? {};
  const day = isDay(f.day) ? f.day : nameOf(r);
  const level = Number(f.level);
  return isDay(day) && level >= 1 && level <= 5 ? { id: r.id, path: r.path, updatedAt: r.updatedAt, day, level: Math.round(level) } : null;
};

/** Days in a row it was done, ending today (or yesterday, while today is still open). */
const streakOf = (days: Set<string>, today: string) => {
  let d = days.has(today) ? today : shift(today, -1), n = 0;
  while (days.has(d)) { n++; d = shift(d, -1); }
  return n;
};
const say = (n: number) => ["None", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"][n] ?? num.count(n);

// a habit's line under its name: its words, then its four weeks in a slot of their own (beside them on a computer, under them below)
const css = `
.rhythm .rhythm-row { display: grid; grid-template-columns: minmax(0, 1fr); align-items: center; gap: var(--s1) var(--s3); }
.rhythm .rhythm-strip, .rhythm .rhythm-spark { white-space: nowrap; display: inline-flex; align-items: center; gap: var(--s2); }
@media (min-width: 1200px) { .rhythm .rhythm-row { grid-template-columns: minmax(0, 1fr) auto; } }
`;

export default function HabitRhythm() {
  const today = when.ymd();
  const [habits, setHabits] = useState<Habit[] | null>(null);
  const [energy, setEnergy] = useState<Energy[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [picked, setPicked] = useState(today);
  const [adding, setAdding] = useState(false);
  const [often, setOften] = useState("7");
  const [said, setSaid] = useState("");
  const theme = useTheme();

  // what the saves start from: the newest of each, whatever the screen drew last
  const habitsNow = useRef<Habit[]>([]);
  const energyNow = useRef<Energy[]>([]);
  habitsNow.current = habits ?? [];
  energyNow.current = energy ?? [];
  // one save at a time for each record, in the order tapped, each on the version the one before it saved
  const chains = useRef<Record<string, Promise<unknown>>>({});
  const inTurn = (key: string, job: () => Promise<unknown>) => {
    const next = (chains.current[key] ?? Promise.resolve()).then(job, job);
    chains.current[key] = next.catch(() => {});
    return next;
  };

  const asked = useRef(0);
  const load = async () => {
    const n = ++asked.current;
    try {
      const [h, e]: [Rec[], Rec[]] = await Promise.all([
        vault.queryRecords({ pathPrefix: HABITS, includeFields: true, limit: 500 }),
        vault.queryRecords({ pathPrefix: ENERGY, includeFields: true, limit: 500 }),
      ]);
      if (n !== asked.current) return;
      setHabits(h.map(habitOf).sort((a, b) => a.title.localeCompare(b.title)));
      setEnergy(e.map(energyOf).filter((x): x is Energy => !!x).sort((a, b) => (a.day < b.day ? -1 : 1)));
      setError(null);
    } catch (err) {
      if (n === asked.current) setError(err);
    }
  };
  useEffect(() => { ready().then(load); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // a change to a habit, on the screen and at once in what the next save starts from
  const putHabit = (id: string, change: Partial<Habit>) => {
    habitsNow.current = habitsNow.current.map((x) => (x.id === id ? { ...x, ...change } : x));
    setHabits((hs) => hs && hs.map((x) => (x.id === id ? { ...x, ...change } : x)));
  };

  // a tick adds the day (today, or a day picked in the month) to the habit's days (an untick takes it out), saved on the version read
  const tick = (h: Habit, day = today) => {
    const on = !h.days.includes(day);
    const apply = (days: string[]) => (on ? [...new Set([...days, day])] : days.filter((d) => d !== day));
    putHabit(h.id, { days: apply(h.days) });
    void inTurn(h.id, async () => {
      const cur = habitsNow.current.find((x) => x.id === h.id);
      if (!cur) return;
      const save = (base: Habit) => vault.updateRecord(base.id, { fields: { days: apply(base.days) }, if_updated_at: base.updatedAt! });
      try {
        try {
          const saved: Rec = await save(cur);
          putHabit(h.id, { updatedAt: saved.updatedAt });
        } catch (e) {
          if ((e as { status?: number })?.status !== 409) throw e;
          // changed elsewhere since it was read: read it again and put the tick on what is there now
          const fresh = await vault.getRecord(h.id);
          if (!fresh) throw new Error("it is gone from the vault");
          const base = habitOf(fresh);
          const saved: Rec = await save(base);
          putHabit(h.id, { updatedAt: saved.updatedAt, days: apply(base.days) });
        }
      } catch (e) {
        // the tick goes back as it was
        setHabits((hs) => hs && hs.map((x) => (x.id !== h.id ? x : { ...x, days: on ? x.days.filter((d) => d !== day) : [...new Set([...x.days, day])] })));
        toast(`${h.title} not saved: ${e instanceof Error ? e.message : String(e)}`, { error: true });
      }
    });
  };

  // today's energy: the first log makes Rhythm/Energy/<today>, a later one changes it
  const logEnergy = (value: string) => {
    const level = Number(value);
    const was = energyNow.current.find((x) => x.day === today);
    setEnergy((es) => {
      const rest = (es ?? []).filter((x) => x.day !== today);
      return [...rest, { id: was?.id ?? "", path: `${ENERGY}${today}`, updatedAt: was?.updatedAt ?? null, day: today, level }];
    });
    setSaid("");
    void inTurn(`energy:${today}`, async () => {
      const cur = energyNow.current.find((x) => x.day === today && x.id);
      try {
        let saved: Rec;
        if (cur) {
          try {
            saved = await vault.updateRecord(cur.id, { fields: { day: today, level }, if_updated_at: cur.updatedAt! });
          } catch (e) {
            if ((e as { status?: number })?.status !== 409) throw e;
            const fresh = await vault.getRecord(cur.id);
            if (!fresh) throw new Error("today's record is gone from the vault");
            saved = await vault.updateRecord(cur.id, { fields: { day: today, level }, if_updated_at: fresh.updatedAt! });
          }
        } else {
          try {
            saved = await vault.createRecord({ path: `${ENERGY}${today}`, body: "", types: ["energy"], fields: { day: today, level } });
          } catch (e) {
            // logged meanwhile on another device: today's record is there, so change it instead
            if ((e as { status?: number })?.status !== 409) throw e;
            const there = (await vault.queryRecords({ pathPrefix: ENERGY, includeFields: true })).find((r) => r.path === `${ENERGY}${today}`);
            if (!there) throw e;
            saved = await vault.updateRecord(there.id, { fields: { day: today, level }, if_updated_at: there.updatedAt! });
          }
        }
        const back = energyOf(saved) ?? { id: saved.id, path: saved.path, updatedAt: saved.updatedAt, day: today, level };
        // the next log starts from this version at once, before the screen draws again
        energyNow.current = energyNow.current.map((x) => (x.day === today ? { ...back, level: x.level } : x));
        setEnergy((es) => (es ?? []).map((x) => (x.day === today ? { ...back, level: x.level } : x)));
        setSaid(`Energy ${level} logged for today.`);
      } catch (e) {
        setEnergy((es) => {
          const rest = (es ?? []).filter((x) => x.day !== today);
          // back to what it was before this tap (with the version a save before it made)
          const before = was && { ...was, ...(cur ? { id: cur.id, updatedAt: cur.updatedAt } : {}) };
          return before ? [...rest, before].sort((a, b) => (a.day < b.day ? -1 : 1)) : rest;
        });
        toast(`Energy not saved: ${e instanceof Error ? e.message : String(e)}`, { error: true });
      }
    });
  };

  const addHabit = async (raw: string) => {
    const title = cleanName(raw);
    if (!title) return;
    if (habitsNow.current.some((h) => h.title.toLowerCase() === title.toLowerCase())) {
      toast(`${title} is already a habit.`, { error: true });
      return;
    }
    try {
      const fields = { title, icon: iconFor(title), per_week: Number(often), days: [] as string[] };
      const made: Rec = await vault.createRecord({ path: `${HABITS}${title}`, body: "", types: ["habit"], fields });
      setHabits((hs) => [...(hs ?? []), habitOf({ ...made, fields: { ...fields, ...(made.fields ?? {}) } })].sort((a, b) => a.title.localeCompare(b.title)));
      setAdding(false);
      toast(`Added ${title}.`);
    } catch (e) {
      toast(`${title} not added: ${e instanceof Error ? e.message : String(e)}`, { error: true });
      throw e;
    }
  };

  const addDrawer = (
    <Drawer open={adding} onClose={() => setAdding(false)} title="A new habit">
      <div className="pa-stack">
        <Choice label="How often" options={OFTEN} value={often} onChange={setOften} />
        <Field label="Habit" placeholder="Walk after lunch" action="Add habit" onAction={(t: string) => addHabit(t).catch(() => {})} />
      </div>
    </Drawer>
  );

  if (error) {
    return (
      <Page title="Rhythm" wide onRefresh={load} className="rhythm">
        <Problem error={error} onRetry={load}>Couldn't read your habits and energy.</Problem>
      </Page>
    );
  }
  if (!habits || !energy) {
    return <Page title="Rhythm" wide className="rhythm"><Loading>Reading your habits…</Loading></Page>;
  }

  // ---- what the screen says, worked out from the records ----
  const sets = new Map(habits.map((h) => [h.id, new Set(h.days)]));
  const doneToday = habits.filter((h) => sets.get(h.id)!.has(today));
  const left = habits.filter((h) => !sets.get(h.id)!.has(today));
  const thisMonday = monday(today);
  const elapsed = between(thisMonday, today) + 1; // days of this week so far, today counted
  const levelOn = new Map(energy.map((e) => [e.day, e.level]));
  const todayLevel = levelOn.get(today);
  const doneIn = (h: Habit, from: string, to: string) => { let n = 0; for (let d = from; d <= to; d = shift(d, 1)) if (sets.get(h.id)!.has(d)) n++; return n; };

  const doneOn: Record<string, number> = {};
  for (const h of habits) for (const d of h.days) doneOn[d] = (doneOn[d] ?? 0) + 1;

  // this week against each habit's aim: the ring, and a word on each row when it is met or slipping
  const week = habits.map((h) => {
    const n = doneIn(h, thisMonday, today);
    const need = Math.max(0, h.perWeek - n);
    const chances = 7 - elapsed + (sets.get(h.id)!.has(today) ? 0 : 1); // days left to do it, today if not done yet
    return { h, n, need, chances };
  });
  const weekKept = week.reduce((a, w) => a + Math.min(w.n, w.h.perWeek), 0);
  const weekAim = habits.reduce((a, h) => a + h.perWeek, 0);
  const plain = !!theme && (String(theme.daylight) === "true" || theme.look === "daylight");

  const rows = week.map(({ h, n, need, chances }) => {
    const s = sets.get(h.id)!;
    const done = s.has(today);
    const streak = streakOf(s, today);
    const last28 = Array.from({ length: 28 }, (_, i) => (s.has(shift(today, i - 27)) ? 1 : 0));
    const count28 = last28.reduce((a: number, b) => a + b, 0);
    const status = need === 0
      ? <Tag tone="success">Aim met</Tag>
      : need > chances ? <Tag tone="warning">Out of reach this week</Tag>
      : need === chances ? <Tag tone="warning">No days to spare</Tag>
      : undefined;
    return {
      key: h.id,
      title: h.title,
      meta: (
        <span className="rhythm-row">
          <span className="pa-cluster">
            <span>{n} of {h.perWeek} this week{streak > 1 ? ` · ${streak} days running` : ""}</span>
            {status}
          </span>
          {plain
            ? <span className="rhythm-strip">{count28} of the last 28 days</span>
            : <span className="rhythm-strip"><Days inline counts={last28} label={`${count28} of 28`} /></span>}
        </span>
      ),
      check: done,
      done,
      label: `${h.title}, ${done ? "done today" : "not done yet today"}, ${n} of ${h.perWeek} this week, ${count28} of the last 28 days`,
      onPress: () => tick(h),
    };
  });

  // habits kept against their aim, a week at a time (this week: against the days so far)
  const weeks = Array.from({ length: 8 }, (_, i) => shift(thisMonday, (i - 7) * 7));
  const started = habits.flatMap((h) => h.days).sort()[0];
  const kept = weeks.filter((w) => started && shift(w, 6) >= started).map((w) => {
    const end = w === thisMonday ? today : shift(w, 6);
    const share = w === thisMonday ? elapsed / 7 : 1;
    const done = habits.reduce((a, h) => a + Math.min(doneIn(h, w, end), h.perWeek), 0);
    const aim = habits.reduce((a, h) => a + h.perWeek * share, 0);
    return { w, pct: aim ? Math.min(1, done / aim) : 0 };
  });
  const best = [...kept].sort((a, b) => b.pct - a.pct)[0];
  const nowKept = kept[kept.length - 1];
  const keptSays = nowKept
    ? `This week ${num.percent(nowKept.pct)} of the aim so far${best && best !== nowKept ? `; best was the week of ${when.md(best.w)}, ${num.percent(best.pct)}` : ""}`
    : "";

  // energy over the last four weeks, the days it was logged
  const month28 = Array.from({ length: 28 }, (_, i) => shift(today, i - 27));
  const levels28 = month28.map((d) => levelOn.get(d)).filter((x): x is number => x !== undefined);
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const firstHalf = month28.slice(0, 14).map((d) => levelOn.get(d)).filter((x): x is number => x !== undefined);
  const secondHalf = month28.slice(14).map((d) => levelOn.get(d)).filter((x): x is number => x !== undefined);
  const one = (n: number) => num.count(n, 1);
  const drift = firstHalf.length && secondHalf.length
    ? (avg(secondHalf) - avg(firstHalf) > 0.2 ? `Up from ${one(avg(firstHalf))} the two weeks before` : avg(secondHalf) - avg(firstHalf) < -0.2 ? `Down from ${one(avg(firstHalf))} the two weeks before` : "About the same as the two weeks before")
    : undefined;
  const bestHabit = week.length ? habits.map((h) => ({ h, n: month28.filter((d) => sets.get(h.id)!.has(d)).length }))
    .sort((a, b) => b.n / (b.h.perWeek * 4) - a.n / (a.h.perWeek * 4))[0] : undefined;

  const pickedLevel = levelOn.get(picked);
  const pickedDone = habits.filter((h) => sets.get(h.id)!.has(picked));

  const lead = habits.length > 0 && (
    <Lead
      kicker={when.date(Date.now())}
      title="Done today"
      value={`${doneToday.length} of ${habits.length}`}
      tone={left.length === 0 ? "success" : undefined}
      note={left.length === 0
        ? "All done for today."
        : `${say(left.length)} to go: ${left.map((h) => h.title).join(", ")}.${todayLevel ? "" : " Energy not logged yet."}`}
      media={weekAim > 0 && (
        <Ring value={weekKept} of={weekAim} label={`This week: ${weekKept} of the ${weekAim} habit days aimed for`}>
          <span className="pa-t-head pa-t-num">{num.percent(weekKept / weekAim)}</span>
          <span className="pa-t-label">of the week's aim</span>
        </Ring>
      )}
    />
  );

  const today_ = habits.length ? (
    <Section title="Today" note="Tap a habit when it's done" aside={<Button small kind="quiet" icon="plus" onClick={() => setAdding(true)}>Add</Button>}>
      <List label="Today's habits" hideLabel rows={rows} />
    </Section>
  ) : (
    <Empty icon="calendar-check" title="Your daily rhythm" action={{ label: "Add a first habit", onPress: () => setAdding(true) }}>
      The few things you mean to do each day, and how the weeks went. Add one to start, or ask your AI.
    </Empty>
  );

  const energyToday = (
    <Section title="Energy" note={todayLevel ? `Today: ${todayLevel}. ${LEVELS[todayLevel - 1].says}` : "How much do you have to give today?"}>
      <div className="pa-stack">
        <div>
          <Choice label="Today, from 1 to 5" options={LEVELS} value={todayLevel ? String(todayLevel) : ""} onChange={logEnergy} />
          <Said>{said}</Said>
        </div>
        {levels28.length > 1 && (
          <Row quiet>
            <span>Four weeks, {levels28.length} days logged</span>
            <span className="rhythm-spark">
              <Spark tone="neutral" values={levels28} label={`Energy, four weeks: from ${levels28[0]} to ${levels28[levels28.length - 1]}`} />
              <span>latest <span className="pa-t-num">{levels28[levels28.length - 1]}</span></span>
            </span>
          </Row>
        )}
        {(levels28.length > 0 || (bestHabit && bestHabit.n > 0)) && (
          <StatGrid columns={2} label="The last four weeks" items={[
            ...(levels28.length ? [{ key: "avg", label: "Energy on average", value: one(avg(levels28)), ...(drift ? { delta: drift } : {}) }] : []),
            ...(bestHabit && bestHabit.n > 0 ? [{ key: "best", label: "Kept best", value: num.percent(Math.min(1, bestHabit.n / (bestHabit.h.perWeek * 4))), delta: `${bestHabit.h.title}, ${bestHabit.n} days` }] : []),
          ]} />
        )}
      </div>
    </Section>
  );

  const keptView = kept.length > 0 && (
    <Section title="Habits kept, by week" note="Against each habit's aim; this week so far">
      <Bars label={keptSays} table max={1} format={(n) => num.percent(n)} target={{ value: 1, label: "The aim" }}
        items={kept.map((k) => ({ key: k.w, label: when.md(k.w), value: k.pct, tone: "neutral" as const }))} />
    </Section>
  );

  const monthView = (
    <Section title="By day" note="Habits done each day; pick a day to see it">
      <Month label="Habits done by day" month={month} onMonth={setMonth} counts={doneOn} selected={picked}
        onSelect={(d: string) => { setPicked(d); setMonth(d.slice(0, 7)); }} />
    </Section>
  );

  const dayView = (
    <Section title="Selected day" note={picked === today ? "Today: tick its habits above" : `${when.date(picked)}${picked > today ? ": still to come" : ". Missed a tick? Tap it to set it right"}`}>
      <div className="pa-stack">
        <StatGrid columns={2} label="The selected day" items={[
          { key: "energy", label: "Energy", value: pickedLevel ? `${pickedLevel} of 5` : "—", ...(pickedLevel ? {} : { delta: "Not logged" }) },
          ...(habits.length ? [{ key: "done", label: "Habits done", value: `${pickedDone.length} of ${habits.length}` }] : []),
        ]} />
        {picked < today && habits.length > 0 && (
          <List label={`Habits on ${when.date(picked)}`} hideLabel rows={habits.map((h) => {
            const done = sets.get(h.id)!.has(picked);
            return { key: h.id, title: h.title, check: done, done, label: `${h.title} on ${when.date(picked)}, ${done ? "done" : "not done"}`, onPress: () => tick(h, picked) };
          })} />
        )}
      </div>
    </Section>
  );

  return (
    <Page title="Rhythm" wide onRefresh={load} className="rhythm">
      <style>{css}</style>
      {lead}
      <div className="pa-cols">
        <div data-span="7">{today_}</div>
        <div data-span="5">{energyToday}</div>
      </div>
      {(habits.length > 0 || energy.length > 0) && <div className="pa-cols">
        <div data-span="7">{monthView}</div>
        <div data-span="5" className="pa-stack" data-gap="loose">
          {dayView}
          {keptView}
        </div>
      </div>}
      {addDrawer}
    </Page>
  );
}
