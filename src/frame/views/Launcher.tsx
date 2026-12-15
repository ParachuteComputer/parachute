import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { Glyph } from "../../ui/Glyph";
import { Loading } from "../../kit/screen";
import { siteOfHost } from "../../vault/site";
import { useHold } from "../../ui/hold";
import { Link } from "react-router";
import { updateLine } from "../../applet/level";
import type { Note } from "@openparachute/surface-client";
import type { FrameApplet, FrameComponent, FrameParachute, FramePointer, FrameVault } from "../../bridge/protocol";
import { addEmbed, addVault, bringIn, dismissVault, notNowApplet, pinApplet, readerFor, startApplet, useApplets, useComponents, useHome, usePointers, useShownAgain, useVaultQuery, useVaults, useVaultsLoaded, useHomeLoaded } from "../data";
import { titleOf } from "../../vault/notes";
import { Days } from "../../kit/parts";
import { when } from "../../kit/when";
import { appletPath } from "../../open/paths";
import { PinButton } from "../../ui/PinButton";
import { signInAgainHref, signInEndedText } from "../../copy/signInEnded";

/** Parachute's own that Make it mine copies into the home (applet/mine.ts MINE_NAMES, written out: the frame imports
 *  nothing of the shell's applet code, src/frame/boundary.test.ts). */
const MINE = ["parachute:vault", "parachute:capture"];

/** A day inside a line of words: "today", "yesterday", "Monday, November 17". */
const inLine = (day: string) => (day === "Today" || day === "Yesterday" ? day.toLowerCase() : day);

const updated = (n: Note) => (n as { updatedAt?: string }).updatedAt ?? null;

/**
 * Applets (T-476, 11-30): every applet the person has, one tap from every screen (the bar's Applets, `/applets`). First
 * what their AI just made (New, listed there only), then theirs, newest first, whatever vault each is in, then Parachute's own under From
 * Parachute, each with Pin and Make it mine. The open bundle decides which are listed (shell/bundles.ts); listing runs
 * nothing. It is also where Back from a first screen lands in a bundle whose home is the list.
 * Vaults are in Settings (and in a Vault applet, when the app lists one); the person's vaults this device doesn't read yet,
 * which the bundle draws applets from, end the list, a tap each to open (T-476: Library sat in one, unseen). Each applet's
 * Pin puts it on the bar or takes it off; a long-press (or a right-click) offers opening it on start.
 */
export default function Launcher() {
  const vaults = useVaults();
  const home = useHome();
  const [asked, setAsked] = useState<{ v: FrameVault; a: FrameApplet } | null>(null);
  const [part, setPart] = useState<{ v: FrameVault; c: FrameComponent } | null>(null);
  // how many each vault lists, once read: the list says when there is nothing in it at all
  const [counts, setCounts] = useState<Record<string, number>>({});
  const count = useCallback((key: string, n: number) => setCounts((c) => (c[key] === n ? c : { ...c, [key]: n })), []);
  // only the vaults held now count (one signed out of while the list shows leaves with its count)
  const read = vaults.every((v) => counts[v.key] !== undefined);
  // what the person's AI just made is listed once, under New, until Pin or Not now: not again under Yours (T-476 walk)
  const newOnes = home.newApplets ?? [];
  const newIn = (key: string) => new Set(newOnes.filter((p) => p.vault === key).map((p) => p.noteId));
  const anyApplets = !!home.official?.length || newOnes.length > 0 || vaults.some((v) => (counts[v.key] ?? 0) > 0);
  // nothing of theirs but what is under New: no Yours over an empty list
  const onlyNew = read && newOnes.length > 0 && vaults.every((v) => (counts[v.key] ?? 0) === 0);
  const many = vaults.length > 1;
  // Start here, above the list: known before the list draws (and kept per vault), so it never pushes the list down
  const homeVault = vaults.find((v) => v.home);
  // (the home record too: Start here's rows are its applets, so nothing is drawn above the list after it)
  const vaultsRead = useVaultsLoaded(), homeRead = useHomeLoaded();
  const fresh = useFresh(homeVault, vaultsRead && homeRead);
  // Pin, on any row: one tap, written to the open bundle's record by the shell
  const [pinning, setPinning] = useState(false);
  const [pinError, setPinError] = useState("");
  const pin = (v: FrameVault, a: FrameApplet, on: boolean) => {
    if (pinning) return;
    setPinning(true); setPinError("");
    pinApplet(v.key, a.noteId, on).then(() => setPinning(false), (e: unknown) => { setPinError(e instanceof Error && e.message !== "not_allowed" ? e.message : "That needs a tap."); setPinning(false); });
  };
  const toOpen = (home.parachutes ?? []).filter((p) => p.fresh?.length);
  // Parachute's own, in the home vault: listed after the person's own (Connect is in Settings; Notes is Vault's now)
  const h0 = vaults.find((v) => v.home);
  const ownOnes = h0 ? (home.official ?? []) : [];
  return (
    <main className="screen launcher">
      <h1 className="launcher-title">Applets</h1>
      {home.notice === "bundle-record" && <p className="launcher-notice" role="status">Your setup didn't load, so here is every applet. <Link to="/settings/you">Settings</Link></p>}
      {home.notice === "bundle-newer" && <p className="launcher-notice" role="status">{updateLine(home.noticeName ?? "your setup")} For now this is Parachute's own. <Link to="/settings/you">Settings</Link></p>}
      {fresh === undefined ? <Loading /> : <>
      {/* what the person's AI just made (shell/newApplets.ts): first, under New, until Pin or Not now */}
      {(home.newApplets ?? []).length > 0 && <>
        <h2 className="lately-label">New</h2>
        <ol className="entries" aria-label="New">
          {(home.newApplets ?? []).map((p) => { const v = vaults.find((x) => x.key === p.vault); return v ? <NewEntry key={`${p.vault} ${p.noteId}`} v={v} noteId={p.noteId} busy={pinning}
            onPin={home.barTheirs ? null : (a) => pin(v, a, true)} onNotNow={() => { if (pinning) return; setPinning(true); setPinError(""); notNowApplet(v.key, p.noteId).then(() => setPinning(false), (e: unknown) => { setPinError(e instanceof Error && e.message !== "not_allowed" ? e.message : "That needs a tap."); setPinning(false); }); }}
            onHold={(a) => setAsked({ v, a })} /> : null; })}
        </ol>
      </>}
      {fresh && homeVault && <StartHere v={homeVault} />}
      {pinError && <p className="error" role="alert">{pinError}</p>}
      {ownOnes.length > 0 && !onlyNew && <h2 className="lately-label">Yours</h2>}
      <ol className="entries" aria-label="Applets">
        {vaults.map((v) => <VaultEntries key={v.key} v={v} skip={newIn(v.key)} many={many} otherHome={vaults.some((x) => !x.home && (x.whose ?? "mine") === "mine")} onCount={count} busy={pinning} onPin={home.barTheirs ? null : (a, on) => pin(v, a, on)} onHold={(a) => setAsked({ v, a })} />)}
        {read && !anyApplets && <li className="entry-quiet">No applets here yet.</li>}
        {read && anyApplets && ownOnes.length > 0 && !newOnes.length && vaults.every((v) => (counts[v.key] ?? 0) === 0) && <li className="entry-quiet">None of your own yet: ask your AI to make one.</li>}
      </ol>
      {/* what an applet is built from, beside asking for one (T-476 appletkit, Aaron's yes to call b) */}
      {read && <p className="entry-quiet">Your AI builds applets from these, in your look: <Link to="/parts">Parts for building applets</Link></p>}
      {/* Parachute's own (docs/design/PARACHUTE-SOURCE.md), in the home: from the app, each with Pin and Make it mine */}
      {ownOnes.length > 0 && h0 && <>
        <h2 className="lately-label">From Parachute</h2>
        <ol className="entries" aria-label="From Parachute">
          {ownOnes.map((a) => <Entry key={a.noteId} v={h0} a={a} where="" home={home.start?.vault === h0.key && home.start.noteId === a.noteId} pinned={home.bar.some((p) => p.vault === h0.key && p.noteId === a.noteId)} busy={pinning}
            onPin={home.barTheirs || home.barOwn?.includes(a.noteId) ? null : (on) => pin(h0, a, on)} onHold={() => setAsked({ v: h0, a })}
            after={(h0.whose ?? "mine") === "mine" && MINE.includes(a.noteId) ? <Link className="quiet-button entry-mine" to={`${appletPath(h0.key, a.noteId)}?mine=1`} aria-label={`Make ${a.manifest.name} mine`}>Make it mine</Link> : null} />)}
        </ol>
      </>}
      {toOpen.length > 0 && <section className="launcher-closed" aria-label="Your vaults not open here">
        <h2 className="lately-label">Not open here yet</h2>
        <p className="quiet small">Their applets show here once you open them.</p>
        {toOpen.map((p) => <VaultsToOpen key={p.hub} p={p} />)}
      </section>}
      <Components vaults={vaults} onPart={(v, c) => setPart({ v, c })} />
      </>}
      {asked && <AppletSheet v={asked.v} a={asked.a} onClose={() => setAsked(null)} />}
      {part && <ComponentSheet v={part.v} c={part.c} onClose={() => setPart(null)} />}
    </main>
  );
}

/** A record of the person's own, not one Parachute or a hub put there (the hub's #guide notes, the app's settings,
 *  applets, templates, views, receipts). */
const theirs = (n: Note) => {
  const path = (n as { path?: string }).path ?? "", tags = (n as { tags?: string[] }).tags ?? [];
  return !/^(Parachute|Applets|Templates|\.parachute)\//.test(path) && !tags.some((t) => t === "guide" || t === "applet" || t === "component" || t.startsWith("parachute"));
};

/** Whether a home vault holds something of the person's, per vault for this session: once it does, it stays known; a
 *  new vault is read again on each visit (the list waits for it). */
const known = new Map<string, boolean>();
const started = (n: Note) => theirs(n) || ((n as { path?: string }).path ?? "").startsWith("Parachute/Receipts/");
const FRESH_PAGE = 200;
/** At most this many pages (2,000 notes) are read: a vault with more of Parachute's own and none of the person's is
 *  taken as started (no Start here), so the read stays short. */
const FRESH_MAX_PAGES = 10;

/** Whether a vault holds nothing of the person's yet (neither a record of theirs nor a pack receipt). Pages past
 *  Parachute's own records and hub #guide notes instead of deciding from the 200 newest notes alone. */
export async function isFreshVault(reader: { queryNotes(q: { pathPrefix?: string; orderBy?: "updated_at" | "created_at"; sort?: "asc" | "desc"; limit?: number; offset?: number }): Promise<Note[]> }): Promise<boolean> {
  const [receipts, first] = await Promise.all([
    reader.queryNotes({ pathPrefix: "Parachute/Receipts/", limit: 1 }).catch(() => [] as Note[]),
    reader.queryNotes({ orderBy: "updated_at", sort: "desc", limit: FRESH_PAGE }),
  ]);
  if (receipts.length > 0 || first.some(started)) return false;
  if (first.length < FRESH_PAGE) return true;
  // the rest at once, so the answer comes in two reads' time, inside the list's wait (useFresh: 1.5 s)
  const pages = await Promise.all(Array.from({ length: FRESH_MAX_PAGES - 1 }, (_, i) => reader.queryNotes({ orderBy: "updated_at", sort: "desc", limit: FRESH_PAGE, offset: (i + 1) * FRESH_PAGE })));
  for (const notes of pages) {
    if (notes.some(started)) return false;
    if (notes.length < FRESH_PAGE) return true;
  }
  return false;
}

/** `undefined` until the vaults are read and, for a home vault not read before, while its first read runs (the list
 *  waits for it, at most 1.5 s: then it draws without Start here, which this visit then never adds above it). Never
 *  another vault's answer: a home that changes is read for itself. */
function useFresh(v: FrameVault | undefined, loaded: boolean): boolean | undefined {
  const [state, setState] = useState<{ key: string; fresh: boolean | undefined } | null>(null);
  // once the list has drawn, a home that changes under it (signed out of, another made home) neither blanks it nor
  // puts Start here above it: only a Start here already shown may go
  const shown = useRef(false);
  useEffect(() => {
    if (!loaded || !v) return;
    const key = v.key;
    const first = shown.current ? false : known.get(key);
    setState({ key, fresh: first });
    if (first === false) return;
    let live = true, drawn = false;
    const draw = (fresh: boolean) => { drawn = true; setState({ key, fresh }); };
    const late = setTimeout(() => { if (live && !drawn) draw(false); }, 1500);
    isFreshVault(readerFor(v)).then((isNew) => {
      // (only "not new" is kept: a vault read as new is read again on the next visit, which waits for it, so a Start
      // here that something since then ended never shows first and then goes)
      if (!isNew) known.set(key, false);
      // drawn already: only a Start here that goes may change it (nothing new pushes the list down)
      if (live && (!drawn || !isNew)) draw(isNew);
    }, () => { if (live && !drawn) draw(false); });
    return () => { live = false; clearTimeout(late); };
  }, [v?.key, loaded]);
  // shown again after a shell screen (a first note written in the editor, a pack added): a Start here shown is read
  // again, and goes once the vault holds something of the person's; nothing new is put above the list
  const again = useShownAgain();
  const seen = useRef(again);
  useEffect(() => {
    if (seen.current === again) return;
    seen.current = again;
    if (!v || state?.key !== v.key || state.fresh !== true) return;
    let live = true;
    const key = v.key;
    isFreshVault(readerFor(v)).then((isNew) => {
      if (isNew) return;
      known.set(key, false);
      if (live) setState({ key, fresh: false });
    }, () => {});
    return () => { live = false; };
  }, [again]); // eslint-disable-line react-hooks/exhaustive-deps
  const fresh = !loaded ? undefined : !v ? false : state?.key === v.key ? state.fresh : shown.current ? false : known.get(v.key);
  if (fresh !== undefined) shown.current = true;
  return fresh;
}

/** A new person's first screen (T-476 first run): while their home vault holds nothing of theirs, the two ways to
 *  make it theirs, as rows of the list. Gone once anything of theirs is in it, or a pack they added. */
function StartHere({ v }: { v: FrameVault }) {
  const home = useHome();
  const own = (name: string) => (home.official ?? []).find((a) => a.manifest.name === name);
  const vault = own("Vault");
  // (a bundle that offers none of Parachute's own: no Start here, as before)
  if (!vault) return null;
  const row = (a: FrameApplet, name: string, life: string, ask = "") => (
    <li><Link className="entry" to={`${appletPath(v.key, a.noteId)}${ask}`}>
      <span className="entry-glyph" aria-hidden="true"><Glyph g={a.manifest.glyph} /></span>
      <span className="entry-name">{name}</span>
      <span className="entry-life">{life}</span>
    </Link></li>
  );
  return (
    <section aria-label="Start here">
      <h2 className="lately-label">Start here</h2>
      <ol className="entries start-here">
        {/* Vault opens on a vault's notes; importing and packs are one step from them, and this row leads straight there */}
        {row(vault, "Bring in what you have", "Import from Notion, or start from a pack: clients and sessions, a reading list, people and projects", `?${new URLSearchParams({ vault: v.key, show: "tables" })}`)}
        {/* Connect an AI is the app's own screen (/connect, views/ConnectAI.tsx) */}
        <li><Link className="entry" to="/connect">
          <span className="entry-glyph" aria-hidden="true"><Glyph g="⌁" /></span>
          <span className="entry-name">Connect your AI</span>
          <span className="entry-life">one address for Claude, ChatGPT or Gemini; choose Write so it can save here</span>
        </Link></li>
      </ol>
    </section>
  );
}

/** One vault's applets in the list (and, in the home, the ones brought in from other Parachutes), but those under New
 *  (`skip`). */
function VaultEntries({ v, skip, many, otherHome, onCount, busy, onPin, onHold }: { v: FrameVault; skip: ReadonlySet<string>; many: boolean; otherHome: boolean; onCount: (key: string, n: number) => void; busy: boolean; onPin: ((a: FrameApplet, on: boolean) => void) | null; onHold: (a: FrameApplet) => void }) {
  const applets = useApplets(v.key);
  const home = useHome();
  const pointers = usePointers();
  // newest first (when the hub says when each was made); the rest after, as listed
  const all = applets?.ok ? [...applets.entries].sort((a, b) => (b.made ?? "").localeCompare(a.made ?? "")) : [];
  // a sub-applet (docs/SUB-APPLETS.md) is listed under its parent, not on its own; one whose parent isn't in this list
  // (under New, or not offered by the bundle) is listed on its own, saying whose part it is
  const here = new Set(all.filter((a) => !skip.has(a.noteId)).map((a) => a.noteId));
  const shown = all.filter((a) => !skip.has(a.noteId) && (!a.parent || !here.has(a.parent.noteId)));
  const subsOf = (noteId: string, depth = 0): { a: FrameApplet; depth: number }[] => all.filter((x) => x.parent?.noteId === noteId && !skip.has(x.noteId)).flatMap((a) => [{ a, depth: depth + 1 }, ...(depth < 4 ? subsOf(a.noteId, depth + 1) : [])]);
  const unreadable = applets?.ok ? (applets.unreadable ?? []) : [];
  const brought = v.home ? pointers.filter((p) => p.kind === "applet") : [];
  useEffect(() => { if (applets) onCount(v.key, shown.length + unreadable.length + brought.length + (applets.ok ? 0 : 1)); }, [applets, shown.length, unreadable.length, brought.length, v.key, onCount]);
  const where = many || (v.whose && v.whose !== "mine") ? [v.vault, whoseLine(v, false)].filter(Boolean).join(" · ") : "";
  return <>
    {shown.map((a) => {
      const isHome = home.start?.vault === v.key && home.start.noteId === a.noteId;
      const pinned = home.bar.some((p) => p.vault === v.key && p.noteId === a.noteId);
      return <Fragment key={a.noteId}>
        <Entry v={v} a={a} where={a.parent ? [where, `part of ${a.parent.name}`].filter(Boolean).join(" · ") : where} home={isHome} pinned={pinned} busy={busy} onPin={a.parent ? null : onPin && ((on) => onPin(a, on))} onHold={() => onHold(a)} />
        {subsOf(a.noteId).map(({ a: s, depth }) => <Entry key={s.noteId} v={v} a={s} where={`part of ${s.parent?.name ?? a.manifest.name}`} home={false} pinned={false} busy={busy} onPin={null} onHold={() => onHold(s)} depth={depth} />)}
      </Fragment>;
    })}
    {unreadable.map((u) => (
      <li key={u.noteId} className="entry-row entry-unreadable">
        <div className="entry">
          <span className="entry-glyph" aria-hidden="true"><Glyph g="!" /></span>
          <span className="entry-name">{u.name}</span>
          <span className="entry-life">{where && <span className="entry-where">{where} · </span>}{u.duplicate ? "Not shown" : "Can't be read"}: {u.reason}</span>
        </div>
      </li>
    ))}
    {brought.map((p) => <Brought key={p.noteId} p={p} />)}
    {/* plain words for what is wrong (vault/failure.ts): a Parachute that isn't reached is a line, not an error */}
    {applets && !applets.ok && <li className="entry-quiet">{applets.why === "offline" ? (v.home ? <>Can't reach {v.vault}, your main vault, just now. <Link to="/settings/vaults">{otherHome ? "Choose another main vault" : "Settings"}</Link></> : `Can't reach ${v.vault} just now.`)
      : applets.why === "refused" ? <>{signInEndedText(v.vault, (v.whose ?? "mine") === "mine")} <Link to={signInAgainHref(v.key)}>Sign in again</Link></> : `The applets in ${v.vault} couldn't be read.`}</li>}
  </>;
}

/** Components (docs/OTHER-PARACHUTES.md): what can be put on the home applet's page, a tap each. Shown only when there are some. */
function Components({ vaults, onPart }: { vaults: FrameVault[]; onPart: (v: FrameVault, c: FrameComponent) => void }) {
  const [some, setSome] = useState<Record<string, boolean>>({});
  const tell = useCallback((key: string, yes: boolean) => setSome((s) => (s[key] === yes ? s : { ...s, [key]: yes })), []);
  const any = vaults.some((v) => some[v.key]);
  return (
    <section className={any ? "launcher-parts" : "launcher-parts empty"} aria-label="Components" hidden={!any}>
      <h2 className="lately-label">Components</h2>
      <ul className="parts-list" aria-label="Components">
        {vaults.map((v) => <VaultComponents key={v.key} v={v} onSome={tell} onPart={(c) => onPart(v, c)} />)}
      </ul>
    </section>
  );
}
function VaultComponents({ v, onSome, onPart }: { v: FrameVault; onSome: (key: string, yes: boolean) => void; onPart: (c: FrameComponent) => void }) {
  const parts = useComponents(v.key);
  const list = parts?.ok ? parts.entries : [];
  useEffect(() => { onSome(v.key, list.length > 0); }, [list.length, v.key, onSome]);
  return <>{list.map((c) => <li key={c.noteId}><button type="button" className="part-chip" onClick={() => onPart(c)}><span aria-hidden="true"><Glyph g={c.glyph} /></span> {c.name}</button></li>)}</>;
}

/** The person's vaults on a Parachute that this device doesn't read yet (docs/design/SCOPES.md): the sign-in reads only
 *  the home, and each other vault is one quiet line. A tap asks the hub to read that one vault (the shell's,
 *  vault/newVaults.ts); Not now stops offering it here. */
export function VaultsToOpen({ p }: { p: FrameParachute }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!p.fresh?.length) return null;
  const add = (v: string) => {
    if (busy) return;
    setBusy(true); setError("");
    // the app leaves for the hub; it stays busy until then
    addVault(p.hub, v).catch((e: unknown) => { setError(e instanceof Error && e.message !== "not_allowed" ? e.message : "That needs a tap."); setBusy(false); });
  };
  return (
    <ul className="parachute-new plain" aria-label={`Vaults to open on ${p.name}`}>
      {p.fresh.map((v) => (
        <li key={v}>
          <button type="button" className="parachute-new-add" disabled={busy} onClick={() => add(v)}>Open <b>{v}</b>{p.lines?.[v] && <span className="quiet"> · {p.lines[v]}</span>}</button>
          <button type="button" className="quiet-button" disabled={busy} aria-label={`Not now: ${v}`} onClick={() => void dismissVault(p.hub, v).catch(() => undefined)}>Not now</button>
        </li>
      ))}
      {error && <li className="error" role="alert">{error}</li>}
    </ul>
  );
}

/** Whose a chapter is, under its name: the home, or someone else's (and where). The person's other vaults need no word. */
export function whoseLine(v: FrameVault, many: boolean): string | null {
  if (v.home) return many ? "your main vault" : null;
  if (v.whose === "trusted") return `someone else's, trusted · at ${siteOfHost(v.host)}`;
  if (v.whose === "theirs") return `someone else's · at ${siteOfHost(v.host)}`;
  return null;
}

/** One the person's AI made, in the list's New: its row, then Pin and Not now. */
function NewEntry({ v, noteId, busy, onPin, onNotNow, onHold }: { v: FrameVault; noteId: string; busy: boolean; onPin: ((a: FrameApplet) => void) | null; onNotNow: () => void; onHold: (a: FrameApplet) => void }) {
  const applets = useApplets(v.key, false);
  const a = applets?.ok ? applets.entries.find((x) => x.noteId === noteId) : undefined;
  if (!a) return null;
  return <Entry v={v} a={a} where="" home={false} pinned={false} busy={busy} onPin={onPin && (() => onPin(a))} onHold={() => onHold(a)}
    after={<button type="button" className="quiet-button" disabled={busy} aria-label={`Not now: ${a.manifest.name}`} onClick={onNotNow}>Not now</button>} />;
}

function Entry({ v, a, where, home, pinned, busy, onPin, onHold, after, depth = 0 }: { v: FrameVault; a: FrameApplet; where: string; home: boolean; pinned: boolean; busy: boolean; onPin: ((on: boolean) => void) | null; onHold: () => void; after?: React.ReactNode;
  /** a sub-applet's row, this many under its top applet: set in by the glyph's column, as its line under it is */ depth?: number }) {
  const hold = useHold(onHold);
  const o = a.opens[0];
  const load = useVaultQuery<Note[]>(o ? v : null, (r) => r.queryNotes({ tag: o!.type, pathPrefix: o!.path, orderBy: "updated_at", sort: "desc", limit: 30 }), [o?.type, o?.path]);
  let life = home ? "opens on start" : a.manifest.note ?? "";
  if (o && load.state === "ok") {
    const newest = load.data[0];
    life = newest ? `${titleOf(newest)}, ${inLine(when.day(updated(newest)))}` : "nothing in it yet";
  }
  return (
    <li className={depth ? "entry-row entry-sub" : "entry-row"} style={depth ? { paddingInlineStart: 54 * depth } : undefined}>
      <Link className="entry" to={appletPath(v.key, a.noteId)} {...hold}>
        <span className="entry-glyph" aria-hidden="true"><Glyph g={a.manifest.glyph} /></span>
        <span className="entry-name">{a.manifest.name}{home && <span className="entry-home">Home</span>}</span>
        <span className="entry-life">{where && <span className="entry-where">{where} · </span>}{life}</span>
        {a.copy?.newer && <span className="entry-life entry-newer">Parachute's {a.copy.of} is newer than your copy</span>}
        {o && load.state === "ok" && <span className="entry-days" aria-hidden="true"><Days times={load.data.map(updated)} days={7} inline /></span>}
      </Link>
      {/* (none on a bar someone else offers, nor for one of Parachute's own the bundle places on the bar itself) */}
      {onPin && <PinButton name={a.manifest.name} pinned={pinned} busy={busy} onToggle={() => onPin(!pinned)} />}
      {/* a copy Make it mine made, with Parachute's newer now: Go back is one tap away, on the shell's own sheet */}
      {a.copy?.newer && <Link className="quiet-button entry-mine" to={`${appletPath(v.key, a.noteId)}?mine=back`} aria-label={`Go back to Parachute's ${a.copy.of}`}>Go back</Link>}
      {after}
    </li>
  );
}

/** An applet brought in from someone else's Parachute (a pointer in the home vault): it opens where it lives, and says
 *  where that is. Its own screen checks the pin and asks before anything runs. */
function Brought({ p }: { p: FramePointer }) {
  const line = !p.at ? `from ${p.from.vault} · this device isn't signed in there` : p.changed ? `from ${p.from.vault} · changed since you brought it in` : `from ${p.from.vault} · at ${siteOfHost(p.from.host)}`;
  return (
    <li>
      <Link className="entry entry-brought" to={p.at ? appletPath(p.at, p.record) : "/add"}>
        <span className="entry-glyph" aria-hidden="true"><Glyph g={p.glyph ?? "◇"} /></span>
        <span className="entry-name">{p.name}</span>
        <span className="entry-life">{line}</span>
      </Link>
    </li>
  );
}

/** A component: put it on the home's page, or (from someone else's vault) bring it in. Each a tap here, which the shell
 *  writes; it asks on its own sheet before it runs. */
function ComponentSheet({ v, c, onClose }: { v: FrameVault; c: FrameComponent; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  const theirs = !!v.whose && v.whose !== "mine";
  const pointers = usePointers();
  const isBrought = pointers.some((p) => p.kind === "component" && p.at === v.key && p.record === c.noteId);
  const act = (f: () => Promise<string | null>) => () => {
    if (busy) return;
    setBusy(true); setSaid("");
    f().then((done) => { if (done) { setSaid(done); setBusy(false); } else onClose(); }, (e: unknown) => { setSaid(e instanceof Error && e.message !== "not_allowed" ? e.message : "That needs a tap."); setBusy(false); });
  };
  useEffect(() => { const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; addEventListener("keydown", esc); return () => removeEventListener("keydown", esc); }, [onClose]);
  return (
    <div className="sheet-scrim" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <section className="sheet" role="dialog" aria-modal="true" aria-label={c.name}>
        <h2><span aria-hidden="true"><Glyph g={c.glyph} /></span> {c.name} <span className="quiet">in {v.vault}</span></h2>
        {c.note && <p className="quiet">{c.note}</p>}
        <ul className="plain sheet-list">
          <li><button type="button" className="sheet-choice" disabled={busy} onClick={act(async () => (await addEmbed(v.key, c.noteId)) === "already" ? "It's on your home already." : "Added to your home. It shows under your home applet, and asks before it runs.")}>Add to home</button></li>
          {theirs && !isBrought && <li><button type="button" className="sheet-choice" disabled={busy} onClick={act(async () => { await bringIn(v.key, c.noteId); return null; })}>Bring into my Parachute</button></li>}
        </ul>
        {said && <p role="status">{said}</p>}
        <div className="grant-actions"><button type="button" className="quiet-button" onClick={onClose}>{said ? "Done" : "Cancel"}</button></div>
      </section>
    </div>
  );
}

/** Open on start (and, for someone else's, bring it in): each a tap here, which the shell writes into the open bundle's
 *  record. Pinning is the row's own Pin. */
function AppletSheet({ v, a, onClose }: { v: FrameVault; a: FrameApplet; onClose: () => void }) {
  const home = useHome();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const isHome = home.start?.vault === v.key && home.start.noteId === a.noteId;
  const pointers = usePointers();
  const theirs = !!v.whose && v.whose !== "mine";
  const isBrought = pointers.some((p) => p.kind === "applet" && p.at === v.key && p.record === a.noteId);
  const act = (f: () => Promise<unknown>) => () => {
    if (busy) return;
    setBusy(true); setError("");
    f().then(onClose, (e: unknown) => { setError(e instanceof Error && e.message !== "not_allowed" ? e.message : "That needs a tap."); setBusy(false); });
  };
  useEffect(() => { const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; addEventListener("keydown", esc); return () => removeEventListener("keydown", esc); }, [onClose]);
  return (
    <div className="sheet-scrim" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <section className="sheet" role="dialog" aria-modal="true" aria-label={a.manifest.name}>
        <h2><span aria-hidden="true"><Glyph g={a.manifest.glyph} /></span> {a.manifest.name} <span className="quiet">in {v.vault}</span></h2>
        <ul className="plain sheet-list">
          {/* (a sub-applet opens from its parent: never on start, docs/SUB-APPLETS.md) */}
          {!theirs && !a.parent && <li><button type="button" className="sheet-choice" disabled={busy} onClick={act(() => startApplet(v.key, isHome ? null : a.noteId))}>{isHome ? "Don't open on start" : "Open on start"}</button></li>}
          {theirs && !isBrought && <li><button type="button" className="sheet-choice" disabled={busy} onClick={act(() => bringIn(v.key, a.noteId))}>Bring into my Parachute</button></li>}
          {theirs && isBrought && <li className="quiet sheet-note">Brought into your Parachute.</li>}
        </ul>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="grant-actions"><button type="button" className="quiet-button" onClick={onClose}>Cancel</button></div>
      </section>
    </div>
  );
}
