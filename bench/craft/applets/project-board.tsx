// Project Board: the seed swap's work by stage (waiting, doing, in review, done) and whose it is. Each card is a note in
// Projects/Seed swap/ with its fields: title, status (backlog | doing | review | done), owner, due (a day), milestone;
// its body is the card's note. Moving a card saves its status; adding one makes a note there.
import { useEffect, useRef, useState } from "react";
import { Board, Button, ChipGroup, Drawer, Empty, Facts, Field, Fields, Lead, Loading, Note, onOpen, Page, Problem, ready, Tag, toast, useSaved, vault, when } from "parachute";

const FOLDER = "Projects/Seed swap/";
const STAGES = [
  { key: "backlog", title: "Waiting" },
  { key: "doing", title: "Doing" },
  { key: "review", title: "In review" },
  { key: "done", title: "Done" },
];
const NO_ONE = "";

type Card = { id: string; path: string; updatedAt: string | null; title: string; status: string; owner: string; due: string; milestone: string };
type Rec = { id: string; path: string; updatedAt: string | null; body?: string; body_rev?: string | null; fields?: Record<string, unknown> };

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const stageOf = (v: unknown) => (STAGES.some((s) => s.key === v) ? (v as string) : "backlog");
const stageTitle = (key: string) => STAGES.find((s) => s.key === key)?.title ?? key;
const toCard = (r: Rec): Card => ({
  id: r.id,
  path: r.path,
  updatedAt: r.updatedAt,
  title: text(r.fields?.title) || r.path.slice(FOLDER.length),
  status: stageOf(r.fields?.status),
  owner: text(r.fields?.owner),
  due: text(r.fields?.due),
  milestone: text(r.fields?.milestone),
});
const cleanName = (s: string) => s.replace(/[\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const byDue = (a: Card, b: Card) => (a.due || "9999").localeCompare(b.due || "9999") || a.title.localeCompare(b.title);
const isLate = (c: Card, today: string) => c.status !== "done" && !!c.due && c.due < today;
const dueWords = (c: Card, today: string) => {
  if (!c.due) return "";
  if (c.status === "done") return when.md(c.due);
  return isLate(c, today) ? `Due ${when.md(c.due)}` : `Due ${when.until(c.due)}`;
};
const ownerWords = (o: string) => o || "No one yet";

const css = `
.board-app .card-note { border-top: var(--divider-w) solid var(--line); padding-top: var(--s4); }
`;

export default function ProjectBoard() {
  const [cards, setCards] = useState<Card[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [who, setWho] = useSaved<string>("who", "all");
  const [openId, setOpenId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Rec | null>(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState({ owner: NO_ONE, milestone: "", due: "", status: "backlog" });
  const today = when.ymd();

  const asked = useRef(0);
  const load = async () => {
    const n = ++asked.current;
    try {
      const all: Rec[] = [];
      for (let offset = 0; ; offset += 500) {
        const page: Rec[] = await vault.queryRecords({ pathPrefix: FOLDER, includeFields: true, limit: 500, offset });
        all.push(...page);
        if (page.length < 500 || offset >= 4500) break;
      }
      if (n !== asked.current) return;
      setCards(all.map(toCard));
      setError(null);
    } catch (e) {
      if (n === asked.current) setError(e);
    }
  };

  // the card asked last: a slower read of one tapped before it never takes its place
  const opening = useRef<string | null>(null);
  const openCard = async (id: string) => {
    opening.current = id;
    setOpenId(id);
    setDetail(null);
    try {
      const r: Rec | null = await vault.getRecord(id);
      if (opening.current !== id) return;
      if (r) setDetail(r);
      else { setOpenId(null); toast("That card is gone.", { error: true }); }
    } catch (e) {
      if (opening.current !== id) return;
      setOpenId(null);
      toast(`Couldn't open the card: ${errText(e)}`, { error: true });
    }
  };

  useEffect(() => {
    ready().then(() => void load());
    return onOpen((o: { note: { id: string } }) => void openCard(o.note.id));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const move = async (id: string, to: string) => {
    const card = cards?.find((c) => c.id === id);
    if (!card || card.status === to) return;
    const was = card.status;
    const put = (fields: Partial<Card>) => setCards((all) => all?.map((c) => (c.id === id ? { ...c, ...fields } : c)) ?? all);
    put({ status: to });
    const save = (at: string | null) => vault.updateRecord(id, { if_updated_at: at!, fields: { status: to } });
    try {
      let saved: Rec;
      try {
        saved = await save(card.updatedAt);
      } catch (e) {
        // someone changed the card since it was read: read it again and make the same move on what is there now
        if ((e as { status?: number })?.status !== 409) throw e;
        const now: Rec | null = await vault.getRecord(id);
        if (!now) throw new Error("the card is gone");
        saved = await save(now.updatedAt);
      }
      put({ updatedAt: saved.updatedAt });
      toast(`${card.title}: ${stageTitle(to)}.`);
    } catch (e) {
      put({ status: was });
      toast(`Not moved: ${errText(e)}`, { error: true });
    }
  };

  const add = async (raw: string) => {
    const title = cleanName(raw);
    if (!title) return toast("Give the card a title first.", { error: true });
    if (cards?.some((c) => c.path === `${FOLDER}${title}`)) return toast(`There is already a card called ${title}.`, { error: true });
    const fields: Record<string, unknown> = { title, status: draft.status };
    if (draft.owner) fields.owner = draft.owner;
    if (draft.milestone) fields.milestone = draft.milestone;
    if (draft.due) fields.due = draft.due;
    try {
      const made: Rec = await vault.createRecord({ path: `${FOLDER}${title}`, body: "", types: ["card"], fields });
      setCards((all) => [...(all ?? []), toCard({ ...made, fields: { ...fields, ...made.fields } })]);
      setAdding(false);
      setDraft((d) => ({ ...d, due: "" }));
      toast(`Added ${title} to ${stageTitle(draft.status)}.`);
    } catch (e) {
      toast(`Not added: ${errText(e)}`, { error: true });
      throw e;
    }
  };

  const startAdding = () => {
    setDraft((d) => ({ ...d, owner: who !== "all" ? who : d.owner }));
    setAdding(true);
  };

  const list = cards ?? [];
  const owners = [...new Set(list.map((c) => c.owner))].sort((a, b) => (a === NO_ONE ? 1 : b === NO_ONE ? -1 : a.localeCompare(b)));
  // milestones in the order the work meets them: by the first day one of their cards is due
  const firstDue = (m: string) => list.filter((c) => c.milestone === m).map((c) => c.due || "9999").sort()[0];
  const milestones = [...new Set(list.map((c) => c.milestone).filter(Boolean))].sort((a, b) => firstDue(a).localeCompare(firstDue(b)) || a.localeCompare(b));
  const filter = who === "all" || owners.includes(who) ? who : "all";
  const shown = list.filter((c) => filter === "all" || c.owner === filter).sort(byDue);
  const late = shown.filter((c) => isLate(c, today));
  const count = (stage: string) => shown.filter((c) => c.status === stage).length;
  const done = count("done");
  const open = openId ? list.find((c) => c.id === openId) ?? null : null;

  const addButton = <Button kind="primary" icon="plus" onClick={startAdding}>Add a card</Button>;

  let content;
  if (error) {
    content = <Problem error={error} onRetry={() => load()}>Couldn't read the seed swap's cards.</Problem>;
  } else if (cards === null) {
    content = <Loading>Reading the board…</Loading>;
  } else if (cards.length === 0) {
    content = (
      <Empty icon="kanban" title="The seed swap's board" action={{ label: "Add the first card", onPress: startAdding }}>
        Each job as a card, from waiting to done.
      </Empty>
    );
  } else {
    content = (
      <>
        <ChipGroup label="Whose" wrap={false} value={filter} onChange={(v: string) => setWho(v)} options={[
          { value: "all", label: "Everyone", count: list.length },
          ...owners.map((o) => ({ value: o, label: ownerWords(o), count: list.filter((c) => c.owner === o).length })),
        ]} />
        <Lead title={filter === "all" ? "Done so far" : `${filter}'s, done so far`} value={`${done} of ${shown.length}`}
          tone={late.length ? "danger" : undefined}
          note={[
            `${count("doing")} being done, ${count("review")} in review, ${count("backlog")} waiting.`,
            late.length === 1 ? `Late: ${late[0].title} (${ownerWords(late[0].owner)}, due ${when.md(late[0].due)}).`
              : late.length > 1 ? `${late.length} late: ${late.map((c) => c.title).join(", ")}.` : "",
          ].filter(Boolean).join(" ")}
          actions={late.length ? <Button icon="flag" onClick={() => void openCard(late[0].id)}>{late.length === 1 ? "Open the late card" : "Open the first late card"}</Button> : undefined} />
        <Board label="The seed swap's work by stage" onMove={(id: string, to: string) => void move(id, to)}
          columns={STAGES.map((st) => {
            const items = shown.filter((c) => c.status === st.key);
            return {
              ...st,
              items: items.map((c) => ({
                key: c.id,
                title: c.title,
                meta: [filter === "all" ? ownerWords(c.owner) : "", dueWords(c, today), c.milestone].filter(Boolean).join(" · "),
                tags: isLate(c, today) ? [<Tag key="late" tone="danger">Late</Tag>] : [],
                onPress: () => void openCard(c.id),
              })),
            };
          })} />
      </>
    );
  }

  return (
    <Page title="Seed swap" kicker="Project board" wide className="board-app" aside={cards && cards.length > 0 ? addButton : undefined} onRefresh={() => load()}>
      <style>{css}</style>
      {content}

      <Drawer open={!!openId} onClose={() => setOpenId(null)} title={open?.title ?? "Card"}>
        {open && (
          <div className="pa-stack">
            <Facts items={[
              { label: "Stage", value: stageTitle(open.status), icon: "kanban" },
              { label: "Whose", value: ownerWords(open.owner), icon: "user" },
              { label: "Due", value: open.due ? (isLate(open, today) ? `${when.date(open.due)} (late)` : when.date(open.due)) : "", icon: "calendar" },
              { label: "Milestone", value: open.milestone, icon: "flag" },
            ]} />
            <div className="card-note">
              {detail === null ? <Loading>Reading the note…</Loading>
                : detail.body?.trim() ? <Note id={detail.id} body={detail.body} path={detail.path} />
                : <p className="pa-t-small">No note on this card yet.</p>}
            </div>
          </div>
        )}
      </Drawer>

      <Drawer open={adding} onClose={() => setAdding(false)} title="Add a card">
        <div className="pa-stack">
          <Field label="Title" placeholder="What needs doing" action="Add card" onAction={add} />
          <ChipGroup label="Stage" labelled value={draft.status} onChange={(v: string) => setDraft((d) => ({ ...d, status: v }))}
            options={STAGES.map((s) => ({ value: s.key, label: s.title }))} />
          {owners.some(Boolean) && (
            <ChipGroup label="Whose" labelled value={draft.owner} onChange={(v: string) => setDraft((d) => ({ ...d, owner: v }))}
              options={[...owners.filter(Boolean).map((o) => ({ value: o, label: o })), { value: NO_ONE, label: "No one yet" }]} />
          )}
          {milestones.length > 0 && (
            <ChipGroup label="Milestone" labelled value={draft.milestone} onChange={(v: string) => setDraft((d) => ({ ...d, milestone: v }))}
              options={[...milestones.map((m) => ({ value: m, label: m })), { value: "", label: "None" }]} />
          )}
          <Fields fields={[{ name: "due", label: "Due", kind: "date", value: draft.due || null }]}
            onSave={(_n: string, v: unknown) => setDraft((d) => ({ ...d, due: typeof v === "string" ? v : "" }))} />
        </div>
      </Drawer>
    </Page>
  );
}
