import { useEffect, useState, type ReactNode } from "react";
import { app, Button, Empty, List, Loading, Page, Problem, toast, vaults, when } from "parachute";
import { Held, Rec, clean, label, mayChange, quiet, said } from "./helpers";
import { same } from "./changes";

// ── Templates and packs (T-476, docs/PACKS.md) ──
// A template is a record of type `template` at Templates/<type>/<name>: `for` the type it starts, `default` for the one
// New uses. A pack adds types, their templates and saved views with one tap; what it made is kept in the vault, so
// adding it again changes nothing.

/** The template New uses for a type: its default, else its first; null when it has none (or no template type yet). */
export async function templateFor(vault: string, type: string): Promise<Rec | null> {
  try {
    const t: { records: Rec[] } = await vaults.query(vault, { type: "template", where: [{ field: "for", op: "eq", value: type }], limit: 20 });
    return t.records.find((x) => x.fields.default === true) ?? t.records[0] ?? null;
  } catch { return null; }
}

/** A record's headings, each with a blank line under it: what stays of it as a template. No headings: all of it. */
const headingsOf = (body: string) => {
  // a `#` line inside a fenced block is code, not a heading
  let fenced = false;
  const hs = body.split("\n").filter((l) => { if (/^\s*(```|~~~)/.test(l)) { fenced = !fenced; return false; } return !fenced && /^#{1,6}\s+\S/.test(l); });
  return hs.length ? `${hs.join("\n\n")}\n` : body;
};

/** Make a record a template for its type: its headings, at Templates/<type>/<its name>; the default if it is the first. */
export async function makeTemplate(v: Held, r: Rec): Promise<Rec | null> {
  const type = r.types.find((t) => t !== "template");
  if (!type) return null;
  try {
    const first = !(await templateFor(v.key, type));
    const full: Rec = r.body === undefined ? await vaults.get(v.key, r.id) : r;
    const x: Rec = await vaults.create(v.key, { path: `Templates/${clean(type) || "_"}/${clean(r.title) || type}`, body: headingsOf(full.body ?? ""), types: ["template"], fields: { for: type, default: first } });
    toast(first ? `Made a template. A new ${label(type)} starts from it.` : `Made a template for ${label(type)}.`);
    return x;
  } catch (e) {
    // a create at a taken path comes back as a conflict
    toast(/conflict|exists|taken/.test(said(e)) ? `There is already a template called ${clean(r.title) || type}: rename one of them first.` : `The template wasn't made: ${said(e)}`, { error: true });
    return null;
  }
}

type Starter = { id: string; name: string; summary: string; version: number; source: string; types: Record<string, string[]>; records: string[] };
type Installed = { id: string; name: string; version: number; source: string; appliedAt: string | null; appliedBy: string | null; skipped: string[]; newer: number | null };
type Applied = { added: string[]; kept: string[]; notes: string[]; changed: boolean };
/** Who added it, in a person's words where the stamp says (an AI's sign-in, the app); a key's own name otherwise. */
const byWhom = (via: string | null) => (via === "mcp" ? "by an AI" : via === "api" ? "in Parachute" : via?.startsWith("key:") && via.length < 30 ? `with the key ${via.slice(4)}` : "");

type Brought = { picked: boolean; name?: string; found?: { pages: number; tables: number; rows: number; files?: number }; under?: string; made?: number; attached?: number; types?: string[]; notes?: string[]; left?: string[]; changed?: boolean };
export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** Import from Notion: the app's own picker for the export (a .zip), then what came in, and where to see it. The same
 *  export again changes nothing (it is a pack, with a receipt: docs/PACKS.md). */
export function FromNotion({ v, openType, done, children }: { v: Held; openType: (t: string) => void; done?: () => void; children?: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [r, setR] = useState<Brought | null>(null);
  // the call goes in the tap itself: the app opens its picker only while you tap
  const go = async () => {
    setBusy(true);
    try {
      const x: Brought = await vaults.importNotion(v.key);
      if (!x.picked) return;
      setR(x);
      toast(x.changed ? "Your Notion workspace is in." : "That export is here already. Nothing changed.");
      done?.();
    } catch (e) { quiet(e, "The Notion export wasn't brought in"); } finally { setBusy(false); }
  };
  // (the files attached this time: an export already here attached nothing new, whatever it holds)
  const filesCount = r?.changed ? (r.attached ?? 0) : 0;
  // Start now (the app's own screen, views/StartNow.tsx): what an old AI knows about the person, as their first note.
  // In a vault of their own only: it is about them
  const startNow = () => { app.open(`/v/${encodeURIComponent(v.key)}/start-now`).catch((e: unknown) => quiet(e, "That didn't open")); };
  return <>
    <div className="chips">{children}{children ? " " : ""}{v.mine && <><Button small onClick={startNow}>From ChatGPT or Claude</Button>{" "}</>}<Button small busy={busy} onClick={() => void go()}>{busy ? "Bringing it in…" : "Import from Notion"}</Button></div>
    {r?.found && <section aria-label="What came from Notion" className="stack">
      <p className="note-meta">{r.changed ? "From Notion" : "Already here from Notion"}: {count(r.found.tables, "table")} ({count(r.found.rows, "row")}){filesCount > 0 ? `, ${count(r.found.pages, "page")} and ${count(filesCount, "attachment")}` : ` and ${count(r.found.pages, "page")}`}, under {r.under ?? "Notion/"}.{r.changed ? "" : " Nothing changed."}</p>
      {(r.types ?? []).length > 0 && <div className="chips">{r.types!.map((t) => <Button key={t} small kind="quiet" onClick={() => openType(t)}>{label(t)}</Button>)}</div>}
      {(r.notes ?? []).slice(0, 5).map((n, i) => <p key={`${i}${n}`} className="note-meta">{n}</p>)}
      {(r.notes ?? []).length > 5 && <p className="note-meta">And {r.notes!.length - 5} more like these.</p>}
      {/* (each file left has its note above: listed by name too when the notes run past five) */}
      {(r.left ?? []).length > 0 && (r.notes ?? []).length > 5 && <p className="note-meta">{count(r.left!.length, "file")} skipped: {r.left!.slice(0, 3).map((f) => f.split("/").pop()).join(", ")}{r.left!.length > 3 ? "…" : ""}.</p>}
    </section>}
  </>;
}

/** The packs a vault has (Installed packs), and Parachute's own to add with one tap. */
export function Packs({ v, openType }: { v: Held; openType: (t: string) => void }) {
  const [p, setP] = useState<{ starters: Starter[]; installed: Installed[]; older?: boolean } | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<(Applied & { name: string; types: string[] }) | null>(null);
  const load = (quiet = false) => vaults.packs(v.key).then((x: typeof p) => { setP(x); setFailed(null); }, (e: unknown) => { if (!quiet) setFailed(e); });
  useEffect(() => { void load(); }, [v.key]);
  const canWrite = mayChange(v);
  const add = async (s: Starter) => {
    setBusy(s.id);
    try {
      const x: Applied = await vaults.addPack(v.key, s.id);
      setDone({ ...x, name: s.name, types: Object.keys(s.types) });
      toast(x.changed ? `Added ${s.name}.` : `${s.name} is already here. Nothing changed.`);
      await load();
    } catch (e) { quiet(e, `${s.name} wasn't added`); } finally { setBusy(null); }
  };
  const has = new Set((p?.installed ?? []).map((i) => i.id));
  return (
    <Page title="Packs" kicker={v.name} className="vlt" onRefresh={() => load()} onReread={() => load(true)}>
      {failed ? <Problem error={failed} onRetry={() => load()}>The packs in {v.name} couldn't be read</Problem> : !p ? <Loading /> : <>
        {p.older && <Empty>Packs need types, which come with a newer Parachute server (0.9). This vault's server is older.</Empty>}
        {done && <section aria-label={`What ${done.name} did`}>
          <p className="sect">{done.name}</p>
          {done.added.length > 0 && <p className="note-meta">Added {done.added.length === 1 ? done.added[0] : `${done.added.slice(0, -1).join(", ")} and ${done.added[done.added.length - 1]}`}.</p>}
          {!done.changed && <p className="note-meta">Everything in it was here already. Nothing changed.</p>}
          {done.notes.map((n) => <p key={n} className="note-meta">{n}</p>)}
          <div className="chips">{done.types.filter((t) => t !== "template").map((t) => <Button key={t} small kind="quiet" onClick={() => openType(t)}>{label(t)}</Button>)}</div>
        </section>}
        {p.installed.length > 0
          ? <List label="Installed packs" rows={p.installed.map((i) => ({ key: i.id, title: i.name, meta: [i.version ? `version ${i.version}` : "not finished: adding it stopped partway", i.appliedAt ? `added ${when.date(i.appliedAt)}` : "", byWhom(i.appliedBy)].filter(Boolean).join(" · "),
            aside: i.newer && canWrite ? <Button small onClick={() => { const s = p.starters.find((x) => x.id === i.id); if (s) void add(s); }} busy={busy === i.id}>{i.version ? `Update to ${i.newer}` : "Finish adding"}</Button> : i.newer ? (i.version ? `version ${i.newer} is out` : "not finished") : i.version ? "up to date" : "not finished: bring it in again" }))} />
          : !p.older && <p className="note-meta">No packs in {v.name} yet.</p>}
        {!p.older && p.starters.some((s) => !has.has(s.id)) && <p className="sect">Add a pack</p>}
        {!p.older && p.starters.filter((s) => !has.has(s.id)).map((s) => (
          <section key={s.id} aria-label={s.name}>
            <h2 className="pa-title">{s.name}</h2>
            <p>{s.summary}</p>
            <p className="note-meta">Types: {Object.entries(s.types).map(([t, f]) => `${label(t)} (${f.map(label).join(", ")})`).join("; ")}.</p>
            {s.records.length > 0 && <p className="note-meta">Records: {s.records.join(", ")}.</p>}
            <p className="note-meta">A type you already have keeps its fields, and a record of yours stays as it is.</p>
            {canWrite ? <Button kind="primary" busy={busy === s.id} onClick={() => void add(s)}>{busy === s.id ? "Adding…" : `Add ${s.name}`}</Button>
              : <p className="note-meta">Parachute only reads {v.name}, so it can't add a pack here.</p>}
          </section>))}
      </>}
    </Page>
  );
}
