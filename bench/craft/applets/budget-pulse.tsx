// Budget Pulse: am I on track this month? What's spent, against the month's budget and an even pace, by category.
// Reads Budget/Plan (currency, month, limits: [{ category, limit }]) and the spends in Budget/Spends/ (date, amount,
// category, what), this month and last; adds a spend, and changes the month's budget or a category's limit.
import { useEffect, useRef, useState } from "react";
import {
  Bars, Button, Callout, ChipGroup, Drawer, Empty, Field, Fields, Lead, List, Loading, Meter, num, Page, Problem, ready,
  Row, Section, StatGrid, Tag, toast, Trend, useSaved, vault, when,
} from "parachute";

type Rec = { id: string; path: string; updatedAt: string | null; fields?: Record<string, unknown> };
type Limit = { category: string; limit: number };
type Plan = { id: string; updatedAt: string | null; currency: string; month: number; limits: Limit[] };
type Spend = { id: string; date: string; amount: number; category: string; what: string };

const PLAN = "Budget/Plan";
const SPENDS = "Budget/Spends/";

// a month as "2026-12", from a year and a month counted from 0 (either may run past its ends)
const ym = (y: number, m: number) => { const t = y * 12 + m; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`; };
const daysIn = (y: number, m: number) => { const t = y * 12 + m, yy = Math.floor(t / 12), mm = t % 12; return mm === 1 ? (yy % 4 === 0 && (yy % 100 !== 0 || yy % 400 === 0) ? 29 : 28) : [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mm]; };
// today where the person is, as numbers: the year, the month from 0, the day
const todayParts = () => { const [y, m, d] = when.ymd().split("-").map(Number); return { y, m: m - 1, today: d }; };
const monthOf = (y: number, m: number) => when.month(`${ym(y, m)}-01`);
const cleanName = (s: string) => s.replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
const toNumber = (v: unknown) => { const n = typeof v === "number" ? v : parseFloat(String(v ?? "").replace(/[^0-9.\-]/g, "")); return Number.isFinite(n) ? n : NaN; };

const planOf = (r: Rec | null): Plan | null => {
  if (!r) return null;
  const f = r.fields ?? {};
  const limits = Array.isArray(f.limits)
    ? (f.limits as { category?: unknown; limit?: unknown }[]).flatMap((l) => (l && typeof l.category === "string" ? [{ category: l.category, limit: toNumber(l.limit) || 0 }] : []))
    : [];
  return { id: r.id, updatedAt: r.updatedAt, currency: typeof f.currency === "string" && f.currency ? f.currency : "USD", month: toNumber(f.month) || 0, limits };
};
const spendOf = (r: Rec): Spend | null => {
  const f = r.fields ?? {};
  const amount = toNumber(f.amount);
  const date = typeof f.date === "string" ? f.date.slice(0, 10) : "";
  if (!date || !Number.isFinite(amount)) return null;
  return { id: r.id, date, amount, category: typeof f.category === "string" && f.category ? f.category : "Other", what: typeof f.what === "string" ? f.what : "" };
};
const statusOf = (e: unknown) => (e as { status?: number })?.status;
const said = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function BudgetPulse() {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [spends, setSpends] = useState<Spend[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [adding, setAdding] = useState(false);
  const [planning, setPlanning] = useState(false);

  // the plan: by its id once known; else the budget-typed record in Budget/; else Budget/Plan among the folder's records
  const [planId, setPlanId] = useSaved<string | null>("plan", null);
  const findPlan = async (): Promise<Rec | null> => {
    if (planId) {
      const r: Rec | null = await vault.getRecord(planId).catch((e: unknown) => { if (statusOf(e) === 404) return null; throw e; });
      if (r?.path === PLAN) return r;
    }
    const typed: Rec[] = await vault.queryRecords({ pathPrefix: "Budget/", type: "budget", includeFields: true, limit: 50 });
    let found = typed.find((r) => r.path === PLAN) ?? null;
    for (let offset = 0; !found && offset < 5000; offset += 500) {
      const page: Rec[] = await vault.queryRecords({ pathPrefix: "Budget/", limit: 500, offset });
      const hit = page.find((r) => r.path === PLAN);
      if (hit) found = await vault.getRecord(hit.id);
      if (page.length < 500) break;
    }
    setPlanId(found?.id ?? null);
    return found;
  };
  const asked = useRef(0);
  const load = async () => {
    const n = ++asked.current;
    const { y, m } = todayParts();
    const from = `${ym(y, m - 1)}-01`;
    try {
      const readSpends = async () => {
        const rows: Rec[] = [];
        for (let offset = 0; offset < 5000; offset += 500) {
          const page: Rec[] = await vault.queryRecords({ pathPrefix: SPENDS, includeFields: true, fields: { date: { gte: from } }, limit: 500, offset });
          rows.push(...page);
          if (page.length < 500) break;
        }
        return rows;
      };
      const [p, rows] = await Promise.all([findPlan(), readSpends()]);
      if (n !== asked.current) return;
      setPlan(planOf(p as Rec | null));
      setSpends(rows.flatMap((r) => { const s = spendOf(r); return s && s.date >= from ? [s] : []; }));
      setError(null);
    } catch (e) {
      if (n === asked.current) setError(e);
    }
  };
  useEffect(() => { ready().then(() => void load()); }, []);

  if (error) {
    return (
      <Page title="Budget" wide onRefresh={load}>
        <Problem error={error} onRetry={load}>Couldn't read your budget.</Problem>
      </Page>
    );
  }
  if (spends === null) {
    return <Page title="Budget" wide><Loading>Reading this month's spends…</Loading></Page>;
  }

  // the month as it stands
  const { y, m, today } = todayParts();
  const thisMonth = ym(y, m), lastMonth = ym(y, m - 1);
  const dim = daysIn(y, m), dimLast = daysIn(y, m - 1);
  const cur = plan?.currency ?? "USD";
  const money = (n: number) => num.money(n, cur);
  const whole = (n: number) => num.money(Math.round(n), cur).replace(/[.,]00$/, "");
  const budget = plan?.month ?? 0;
  const mine = spends.filter((s) => s.date.startsWith(thisMonth)).sort((a, b) => (a.date < b.date ? 1 : -1));
  const before = spends.filter((s) => s.date.startsWith(lastMonth));
  const spent = mine.reduce((t, s) => t + s.amount, 0);
  const spentLast = before.reduce((t, s) => t + s.amount, 0);
  const lastByToday = before.filter((s) => Number(s.date.slice(8, 10)) <= today).reduce((t, s) => t + s.amount, 0);
  const pace = budget * (today / dim);
  const left = budget - spent;
  const toGo = dim - today;
  const perDay = left / (toGo + 1);
  const monthName = monthOf(y, m), lastName = monthOf(y, m - 1);

  const cumulative = (list: Spend[], days: number) => {
    const by = new Array(days + 1).fill(0);
    for (const s of list) { const d = Number(s.date.slice(8, 10)); if (d >= 1 && d <= days) by[d] += s.amount; }
    let run = 0;
    return by.slice(1).map((v, i) => { run += v; return { x: i + 1, y: Math.round(run * 100) / 100 }; });
  };

  // categories: the plan's, then any a spend names that the plan doesn't
  const cats = [...(plan?.limits.map((l) => l.category) ?? [])];
  for (const s of mine) if (!cats.includes(s.category)) cats.push(s.category);
  const byCat = cats.map((c) => {
    const value = mine.filter((s) => s.category === c).reduce((t, s) => t + s.amount, 0);
    const limit = plan?.limits.find((l) => l.category === c)?.limit;
    return { key: c, label: c, value: Math.round(value * 100) / 100, ...(limit ? { limit } : {}) };
  });
  const overCats = byCat.filter((b) => b.limit && b.value > b.limit);
  const nearCats = byCat.filter((b) => b.limit && b.value <= b.limit && b.value >= b.limit * 0.9);

  const addSpend = async (s: { amount: number; category: string; what: string }) => {
    const date = when.ymd();
    const what = cleanName(s.what) || s.category;
    try {
      // the same spend twice in a minute has the same name: the second is "… (2)", as a copy of a file is
      const base = `${SPENDS}${when.stamp(Date.now())} ${what}`;
      let made: Rec | null = null;
      for (let n = 1; !made; n++) {
        try { made = await vault.createRecord({ path: n === 1 ? base : `${base} (${n})`, body: "", types: ["spend"], fields: { date, amount: s.amount, category: s.category, what } }); }
        catch (e) { if ((e as { status?: number })?.status !== 409 || n >= 5) throw e; }
      }
      setSpends((all) => [...(all ?? []), { id: made.id, date, amount: s.amount, category: s.category, what }]);
      toast(`Added ${money(s.amount)} for ${what}.`);
      return true;
    } catch (e) {
      toast(`Not added: ${said(e)}`, { error: true });
      return false;
    }
  };

  // a change to the plan names the version it read; one changed meanwhile is read again and the change refused
  const savePlan = async (change: Record<string, unknown>, what: string) => {
    try {
      if (!plan) {
        const made: Rec = await vault.createRecord({ path: PLAN, body: "", fields: { currency: "USD", month: 0, limits: [], ...change } });
        setPlan(planOf(made));
        setPlanId(made.id);
      } else {
        const saved: Rec = await vault.updateRecord(plan.id, { fields: change, if_updated_at: plan.updatedAt! });
        setPlan(planOf({ ...saved, fields: { currency: plan.currency, month: plan.month, limits: plan.limits, ...(saved.fields ?? {}), ...change } }));
      }
      toast(`${what} saved.`);
    } catch (e) {
      if (statusOf(e) === 409) {
        toast("The plan changed elsewhere. Here it is as it is now; change it again.", { error: true });
        void load();
      } else toast(`${what} not saved: ${said(e)}`, { error: true });
      throw e;
    }
  };

  const drawers = (
    <>
      <AddSpend open={adding} onClose={() => setAdding(false)} categories={cats} currency={cur} onAdd={addSpend} />
      <PlanDrawer open={planning} onClose={() => setPlanning(false)} plan={plan} spentBy={byCat} money={money} onSave={savePlan} />
    </>
  );

  // nothing yet: what this becomes, and the first step
  if (!plan && mine.length === 0) {
    return (
      <Page title="Budget" wide onRefresh={load}>
        <Empty icon="wallet" title="Your month at a glance" action={{ label: "Set a budget", onPress: () => setPlanning(true) }}>
          Say what you mean to spend this month. Each spend you add then shows against it, by category and by day.
        </Empty>
        {drawers}
      </Page>
    );
  }

  const tone = budget && spent > budget ? "danger" : budget && spent > pace ? "warning" : undefined;
  const paceWords = !budget
    ? "Set a budget for the month to see what's left and the pace."
    : spent > budget
      ? `${whole(spent - budget)} over the ${whole(budget)} budget, with ${toGo} days to go.`
      : `${whole(left)} left of ${whole(budget)}, with ${toGo} ${toGo === 1 ? "day" : "days"} to go. ${spent > pace ? `${whole(spent - pace)} more than an even pace by today.` : `${whole(pace - spent)} less than an even pace by today.`}`;
  const status = !budget ? null : spent > budget ? <Tag tone="danger">Over budget</Tag> : spent > pace ? <Tag tone="warning">Spending fast</Tag> : <Tag tone="success">On track</Tag>;

  const lead = (
    <Lead kicker={`${monthName} · day ${today} of ${dim}`} title={<span className="pa-cluster">Spent so far{status}</span>} value={money(spent)} note={paceWords} tone={tone}
      actions={<div className="pa-actions">
        <Button kind="primary" icon="plus" onClick={() => setAdding(true)}>Add a spend</Button>
        <Button icon="wallet" onClick={() => setPlanning(true)}>{plan ? "Change the budget" : "Set a budget"}</Button>
      </div>} />
  );

  const stats = (
    <StatGrid label={`${monthName} so far`} items={[
      { key: "day", label: "A day so far", value: whole(spent / today) },
      ...(budget ? [left >= 0
        ? { key: "keep", label: "A day to go", value: whole(perDay) }
        : { key: "keep", label: "Over budget", value: whole(-left), tone: "danger" as const }] : []),
      { key: "last", label: lastName, value: whole(lastByToday),
        delta: `by day ${Math.min(today, dimLast)}` },
    ]} />
  );

  const thisSeries = cumulative(mine, today);
  const trendWords = budget
    ? `${monthName} is at ${whole(spent)} on day ${today}, ${spent > pace ? "above" : "below"} the even pace of ${whole(pace)}; ${lastName} ended at ${whole(spentLast)}`
    : `${monthName} is at ${whole(spent)} on day ${today}; ${lastName} ended at ${whole(spentLast)}`;
  const pulse = (
    <Section title="The month so far" note="What's spent by each day of the month, against an even pace">
      <Trend label={trendWords} table format={whole}
        series={[
          { name: monthName, points: thisSeries.length ? thisSeries : [{ x: 1, y: 0 }], tone: "accent" },
          ...(before.length ? [{ name: lastName, points: cumulative(before, dimLast), tone: "neutral" as const }] : []),
          ...(budget ? [{ name: `Even pace to ${whole(budget)}`, points: [{ x: 1, y: Math.round(budget / dim) }, { x: dim, y: budget }], tone: "neutral" as const }] : []),
        ]} />
      {budget > 0 && (
        <div className="pa-stack" data-gap="tight">
          <Row quiet><span>{whole(spent)} of {whole(budget)} spent</span><span>Even pace by today: {whole(pace)}</span></Row>
          <Meter value={spent} of={budget} limit={Math.round(pace)} over={spent > budget}
            label={`${money(spent)} of ${money(budget)} spent; an even pace by today is ${whole(pace)}${spent > pace ? `, so ${whole(spent - pace)} ahead of it` : ""}`} />
          <p className="pa-t-small">{spent > pace ? `The mark is an even pace by today; the hatched end is the ${whole(spent - pace)} spent past it.` : `The mark is an even pace by today: ${whole(pace - spent)} to spare.`}</p>
        </div>
      )}
    </Section>
  );

  const categories = (
    <Section title="By category" note={plan?.limits.length ? "Against each one's limit" : "No limits set yet"}
      aside={<Button small kind="quiet" onClick={() => setPlanning(true)}>Edit limits</Button>}>
      {overCats.length > 0 && (
        <Callout tone="danger" title={`${overCats.map((c) => c.label).join(" and ")} ${overCats.length === 1 ? "is" : "are"} over the limit`}>
          {overCats.map((c) => `${c.label}: ${whole(c.value - (c.limit ?? 0))} over ${whole(c.limit ?? 0)}`).join("; ")}.
        </Callout>
      )}
      {byCat.length ? (
        <Bars across table format={whole} items={byCat.map((b) => (overCats.includes(b) ? { ...b, label: `${b.label} · over`, tone: "danger" as const }
          : nearCats.includes(b) ? { ...b, label: `${b.label} · near`, tone: "warning" as const } : b))}
          label={overCats.length ? `${overCats.map((c) => c.label).join(", ")} over the limit` : nearCats.length ? `${nearCats.map((c) => c.label).join(", ")} near the limit; the rest well under` : "Every category is under its limit"} />
      ) : (
        <Empty icon="coins" title="No categories yet" action={{ label: "Set limits", onPress: () => setPlanning(true) }}>A limit for groceries, bills, eating out: each shows here against what's spent.</Empty>
      )}
    </Section>
  );

  const shown = mine.slice(0, 7);
  const recent = (
    <Section title="Spends this month" note={mine.length ? `${mine.length} · ${money(spent)}` : undefined}
      aside={<Button small kind="quiet" icon="plus" onClick={() => setAdding(true)}>Add</Button>}>
      {mine.length ? (
        <List label="Latest spends" hideLabel rows={shown.map((s) => ({
          key: s.id, title: s.what || s.category, meta: `${s.category} · ${when.short(s.date)}`, aside: <strong className="pa-t-body pa-t-num">{money(s.amount)}</strong>,
        }))} />
      ) : (
        <Empty icon="receipt" title={`Nothing spent in ${monthName} yet`} action={{ label: "Add a spend", onPress: () => setAdding(true) }}>
          Each spend shows here, on the line above and in its category.
        </Empty>
      )}
      {mine.length > shown.length && <p className="pa-t-small">And {mine.length - shown.length} earlier, {money(mine.slice(shown.length).reduce((t, s) => t + s.amount, 0))} in all.</p>}
    </Section>
  );

  return (
    <Page title="Budget" wide onRefresh={load}>
      <div className="pa-stack" data-gap="section">
        <div className="pa-stack">{lead}{stats}</div>
        <div className="pa-cols">
          <div data-span="7" className="pa-stack">{pulse}{categories}</div>
          <div data-span="5">{recent}</div>
        </div>
      </div>
      {drawers}
    </Page>
  );
}

function AddSpend({ open, onClose, categories, currency, onAdd }: {
  open: boolean; onClose: () => void; categories: string[]; currency: string;
  onAdd: (s: { amount: number; category: string; what: string }) => Promise<boolean>;
}) {
  const [amount, setAmount] = useState("");
  const [what, setWhat] = useState("");
  const [category, setCategory] = useState("");
  const [busy, setBusy] = useState(false);
  const cat = category || categories[0] || "";
  const value = toNumber(amount);
  const can = Number.isFinite(value) && value > 0 && !!cat.trim();
  const go = async () => {
    if (!can || busy) return;
    setBusy(true);
    const ok = await onAdd({ amount: Math.round(value * 100) / 100, category: cleanName(cat), what });
    setBusy(false);
    if (ok) { setAmount(""); setWhat(""); onClose(); }
  };
  return (
    <Drawer open={open} onClose={onClose} title="Add a spend">
      <div className="pa-stack">
        <Field label={`Amount (${currency})`} placeholder="12.50" value={amount} onChange={setAmount} />
        <Field label="What for" placeholder="Coffee and a bun" value={what} onChange={setWhat} />
        {categories.length ? (
          <ChipGroup labelled label="Category" value={cat} onChange={setCategory} options={categories.map((c) => ({ value: c, label: c }))} />
        ) : (
          <Field label="Category" placeholder="Groceries" value={category} onChange={setCategory} />
        )}
        <div className="pa-actions">
          <Button kind="primary" busy={busy} disabled={!can} onClick={go}>{busy ? "Adding…" : "Add the spend"}</Button>
          <Button kind="quiet" onClick={onClose}>Cancel</Button>
        </div>
        <p className="pa-t-small">Dated today, {when.date(Date.now())}.</p>
      </div>
    </Drawer>
  );
}

function PlanDrawer({ open, onClose, plan, spentBy, money, onSave }: {
  open: boolean; onClose: () => void; plan: Plan | null; spentBy: { label: string; value: number }[]; money: (n: number) => string;
  onSave: (change: Record<string, unknown>, what: string) => Promise<void>;
}) {
  const limits = plan?.limits ?? [];
  const save = async (name: string, value: unknown) => {
    const n = toNumber(value);
    if (!Number.isFinite(n) || n < 0) { toast("A budget is a number, 0 or more.", { error: true }); throw new Error("not a number"); }
    if (name === "month") return onSave({ month: n }, "The month's budget");
    const category = name.slice("limit:".length);
    return onSave({ limits: limits.map((l) => (l.category === category ? { category, limit: n } : l)) }, `${category}'s limit`);
  };
  const addCategory = async (text: string) => {
    const category = cleanName(text);
    if (!category) return;
    if (limits.some((l) => l.category.toLowerCase() === category.toLowerCase())) return toast(`${category} is already there.`);
    try { await onSave({ limits: [...limits, { category, limit: 0 }] }, `${category}`); } catch { /* said in a toast */ }
  };
  const spentOf = (c: string) => spentBy.find((b) => b.label === c)?.value ?? 0;
  return (
    <Drawer open={open} onClose={onClose} title={plan ? "The month's budget" : "Set a budget"}>
      <div className="pa-stack">
        <Fields label="Budget" onSave={save} fields={[
          { name: "month", label: "Month budget", kind: "number", value: plan?.month || null },
          ...limits.map((l) => ({ name: `limit:${l.category}`, label: `${l.category} limit`, kind: "number" as const, value: l.limit })),
        ]} />
        {limits.length > 0 && <p className="pa-t-small">Spent so far: {limits.map((l) => `${l.category} ${money(spentOf(l.category))}`).join(" · ")}.</p>}
        <Field label="A new category" placeholder="Gifts" action="Add" onAction={addCategory} />
        <div className="pa-actions"><Button kind="quiet" onClick={onClose}>Done</Button></div>
      </div>
    </Drawer>
  );
}
