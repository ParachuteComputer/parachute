import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { updateLine } from "../../applet/level";
import type { Note } from "@openparachute/surface-client";
import type { FrameVault } from "../../bridge/protocol";
import { readerFor, useHome, useShownAgain, useVaults } from "../data";
import { isAppOwn, noteHref, titleOf } from "../../vault/notes";
import { Empty } from "../../kit/parts";
import EmptyVault from "./EmptyVault";
import { Loading, Problem, Search, Tabs } from "../../kit/screen";
import { when } from "../../kit/when";
import { VaultsToOpen } from "./Launcher";
import NoteRows from "./NoteRows";
import { canWriteVault, isSharedVault, sharedLine } from "../vaultAccess";

/** The newest notes (or what a search finds) of the chosen vaults, newest first: one list across them. */
type Row = { v: FrameVault; n: Note };
const updated = (n: Note) => (n as { updatedAt?: string }).updatedAt ?? "";
const PER_VAULT = 40, SHOWN = 60;
/** Vaults read at once: well under the frame bridge's 32 calls in flight (FRAME_LIMITS), so none is refused. */
const AT_ONCE = 6;

/** Each item through `f`, at most `n` at a time, in order. */
async function inTurns<T, R>(items: T[], n: number, f: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (next < items.length) { const i = next++; out[i] = await f(items[i]); } }));
  return out;
}

const isOfflineReason = (e: unknown): boolean => {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  const msg = e instanceof Error ? e.message : String(e ?? "");
  return /can't be reached|offline|failed to fetch|load failed|network/i.test(msg);
};

function useNotes(vaults: FrameVault[], term: string): { rows: Row[]; unread: string[]; offline: boolean } | null {
  const [rows, setRows] = useState<{ rows: Row[]; unread: string[]; offline: boolean } | null>(null);
  const keys = vaults.map((v) => v.key).join("|");
  // shown again after a shell screen (a note written in the editor): read again, the list as it was until the answer
  const again = useShownAgain();
  const asked = useRef("");
  useEffect(() => {
    let live = true;
    const q = `${keys}\u0000${term}`;
    if (asked.current !== q) setRows(null);
    asked.current = q;
    const unread: string[] = [];
    let offline = typeof navigator !== "undefined" && navigator.onLine === false;
    void inTurns(vaults, AT_ONCE, (v) => readerFor(v).queryNotes(term ? { search: term, limit: PER_VAULT } : { orderBy: "updated_at", sort: "desc", limit: PER_VAULT })
      .then((ns) => ns.filter((n) => !isAppOwn(n)).map((n) => ({ v, n })), (e) => { unread.push(v.vault); if (isOfflineReason(e)) offline = true; return [] as Row[]; }))
      .then((per) => {
        if (!live) return;
        // read again on show: a vault that couldn't be read this time keeps the rows it had
        setRows((was) => {
          const kept = was ? was.rows.filter((r) => unread.includes(r.v.vault)) : [];
          return { rows: [...per.flat(), ...kept].sort((a, b) => updated(b.n).localeCompare(updated(a.n))).slice(0, SHOWN), unread, offline };
        });
      });
    return () => { live = false; };
  }, [keys, term, again]); // eslint-disable-line react-hooks/exhaustive-deps
  return rows;
}

/**
 * Notes: the home of a bundle whose look is "notes" where it leaves Vault out (docs/NAVIGATION.md). Every vault's newest notes in one list, a search across them, the
 * vaults as tabs, and a new note. A tap opens the note (where Edit is); the bar below has Capture and Connect.
 */
export default function NotesHome() {
  const all = useVaults();
  const [params, setParams] = useSearchParams();
  const pick = params.get("in");
  const chosen = all.find((v) => v.key === pick) ?? null;
  const [q, setQ] = useState(params.get("q") ?? "");
  const [term, setTerm] = useState(q.trim());
  // the search and the tab live in the address, so Back from a note comes back to the same list
  useEffect(() => {
    const next = new URLSearchParams(params);
    if (term) next.set("q", term); else next.delete("q");
    if (next.toString() !== params.toString()) setParams(next, { replace: true });
  }, [term]); // eslint-disable-line react-hooks/exhaustive-deps
  const homeNow = useHome();
  const parachutes = homeNow.parachutes ?? [];
  const shown = chosen ? [chosen] : all;
  const read = useNotes(shown, term);
  const rows = read?.rows ?? null;
  const home = all.find((v) => v.home) ?? all[0];
  // an empty list's welcome: the vault shown, or on All the person's own home (never one vault named for several)
  const emptyIn = chosen ?? (all.length === 1 ? all[0]! : all.find((v) => v.home && !isSharedVault(v)) ?? null);
  // when viewing "All" with multiple vaults, pick a writable target if one exists; never point New note at a read-only vault
  const writeInto = chosen ? (canWriteVault(chosen) ? chosen : null) : (home && canWriteVault(home) ? home : all.find(canWriteVault) ?? null);
  const sharedView = shown.length === 1 && isSharedVault(shown[0]) ? shown[0] : null;
  const tab = (key: string) => {
    const next = new URLSearchParams(params);
    if (key) next.set("in", key); else next.delete("in");
    setParams(next, { replace: true });
  };
  return (
    <main className="screen notes-home">
      <header className="notes-head">
        <h1>Notes</h1>
        {writeInto && <Link className="primary notes-new" to={`/v/${encodeURIComponent(writeInto.key)}/new`}>New note</Link>}
      </header>
      {sharedView && <p className="quiet">{all.length === 1 ? `${sharedView.vault} · ` : ""}{sharedLine(sharedView)}{sharedView.cloud && <> · <Link to="/settings/vaults">Leave or take a copy</Link></>}</p>}
      {homeNow.notice === "bundle-record" && <p className="launcher-notice" role="status">Your setup didn't load, so this is Parachute's own. <Link to="/settings/you">Settings</Link></p>}
      {homeNow.notice === "bundle-newer" && <p className="launcher-notice" role="status">{updateLine(homeNow.noticeName ?? "your setup")} For now this is Parachute's own. <Link to="/settings/you">Settings</Link></p>}
      <Search label={chosen ? `Search ${chosen.vault}` : "Search every vault"} value={q} onChange={setQ} onSearch={setTerm} live={250} />
      {all.length > 1 && <Tabs label="Vaults" current={chosen?.key ?? ""} onChange={tab} tabs={[{ key: "", label: "All" }, ...all.map((v) => ({ key: v.key, label: v.vault }))]} />}
      {parachutes.map((p) => <VaultsToOpen key={p.hub} p={p} />)}
      {rows === null && <Loading>Reading your notes…</Loading>}
      {!!read?.unread.length && (read.offline
        ? <p className="launcher-notice" role="status">{rows && rows.length > 0 ? `Offline · showing cached notes (${read.unread.join(", ")} couldn't be reached).` : `Offline · ${read.unread.join(", ")} couldn't be reached and ${read.unread.length > 1 ? "have" : "has"} no cached notes on this device yet.`}</p>
        : <Problem>Couldn't read {read.unread.join(", ")} just now</Problem>)}
      {!read?.unread.length && read?.offline && rows && rows.length > 0 && <p className="launcher-notice" role="status">Offline · showing cached notes.</p>}
      {rows && rows.length > 0 && <NoteRows label={term ? "Search results" : "Notes"} rows={rows.map(({ v, n }) => ({
        key: `${v.key}/${n.id}`, to: noteHref(v.key, n.id), title: titleOf(n), meta: shown.length > 1 ? v.vault : "", aside: when.short(updated(n)),
      }))} />}
      {/* (a vault that couldn't be read is never shown as empty: its welcome waits until it is read) */}
      {rows && read && !rows.length && (!read.unread.length || read.unread.length < shown.length) && (term ? <p className="quiet">Nothing matches “{term}”.</p> : emptyIn ? (!read.unread.includes(emptyIn.vault) && <EmptyVault v={emptyIn} />) : <Empty>Nothing written here yet.</Empty>)}
      <p className="launcher-foot"><Link to="/add">Add a Parachute</Link></p>
    </main>
  );
}
