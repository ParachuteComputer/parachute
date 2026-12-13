import { useEffect, useRef, useState } from "react";
import { Glyph } from "../../ui/Glyph";
import { Link, useLocation, useParams } from "react-router";
import { carryOn } from "../FrameRouter";
import ViewerLine from "./ViewerLine";
import type { Note } from "@openparachute/surface-client";
import { Bar } from "../../ui/Bar";
import { useApplets, useHome, useHomeLoaded, useVault, useVaultQuery } from "../data";
import { entryTime, folderOf, isHousekeeping, noteHref, tagsShown, titleOf } from "../../vault/notes";
import NoVault from "./NoVault";
import NoteRows from "./NoteRows";
import EmptyVault from "./EmptyVault";
import { Loading, Problem, Search } from "../../kit/screen";
import { appletPath, viewerHref } from "../../open/paths";
import { SIGN_IN_ENDED_ANY, signInAgainHref, signInEndedText } from "../../copy/signInEnded";
import { canWriteVault, isSharedVault, sharedLine } from "../vaultAccess";

const LIMIT = 60, MAX_PAGES = 5;

/** Up to LIMIT of the person's notes (or search hits), paging past Parachute's own housekeeping records (approvals,
 *  device reports, settings) so a busy vault's plain view isn't crowded out by them. When every page read held only
 *  housekeeping records, returns a full-page housekeeping slice so VaultView doesn't mistake it for an empty vault. */
export async function loadVaultNotes(
  c: { queryNotes(q: { search?: string; orderBy?: "updated_at" | "created_at"; sort?: "asc" | "desc"; limit?: number; offset?: number }): Promise<Note[]> },
  term: string,
): Promise<Note[]> {
  if (term) return c.queryNotes({ search: term, limit: LIMIT });
  const mine: Note[] = [];
  let firstBatch: Note[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const batch = await c.queryNotes({ orderBy: "updated_at", sort: "desc", limit: LIMIT, ...(page ? { offset: page * LIMIT } : {}) });
    if (page === 0) firstBatch = batch;
    for (const n of batch) {
      if (!isHousekeeping(n)) mine.push(n);
      if (mine.length >= LIMIT) return mine;
    }
    if (batch.length < LIMIT) break;
  }
  return mine.length ? mine : firstBatch;
}

/** A vault: in Vault when it is there and allowed (applet/parachuteSource.ts, docs/VAULT.md); else the plain view, the newest
 *  notes or what a search finds, under a line that leads to Vault. Every row is a link to the note's own address. */
export default function VaultView() {
  // one per vault: what one vault's visit decided (Vault or the plain view) doesn't carry to the next
  const { vault } = useParams();
  return <VaultVisit key={vault} />;
}

function VaultVisit() {
  const { vault: key } = useParams();
  const rec = useVault(key);
  const location = useLocation();
  const homeRead = useHomeLoaded();
  const viewer = useHome().viewer;
  // a carry-on the shell refused (the person already left, say) leaves the plain view here, never "Opening…" for good
  const [stay, setStay] = useState(false);
  // `?with=vault`: the plain view, asked for (the way back when Vault itself won't do)
  const plain = new URLSearchParams(location.search).get("with") === "vault";
  // decided once per visit: a Vault the home's read finds late doesn't take over a plain view the person is reading
  const firstRead = useRef<boolean | null>(null);
  if (homeRead && firstRead.current === null) firstRead.current = viewer?.status === "ok";
  const toViewer = firstRead.current === true && !!rec && viewer?.status === "ok" && !stay && !plain;
  useEffect(() => { if (toViewer && viewer && rec) carryOn(location.pathname, viewerHref(viewer, rec.key)).catch(() => setStay(true)); }, [toViewer]); // eslint-disable-line react-hooks/exhaustive-deps
  const [term, setTerm] = useState("");
  const load = useVaultQuery<Note[]>(rec, (c) => loadVaultNotes(c, term), [term]);
  const applets = useApplets(rec?.key);
  // the person's notes and applets: the records the app keeps for itself (its settings, approvals, saved views) stay in
  // Vault's "Parachute's own"
  const mine = load.state === "ok" ? load.data.filter((n) => !isHousekeeping(n)) : [];
  if (!rec) return <NoVault />;
  if (!homeRead || toViewer) return <main className="screen"><Bar title={rec.vault} back={true} /><Loading>Opening…</Loading></main>;
  return (
    <main className="screen">
      <Bar title={rec.vault} back={true} />
      {isSharedVault(rec) && <p className="quiet">{sharedLine(rec)}{rec.cloud && <> · <Link to="/settings/vaults">Leave or take a copy</Link></>}</p>}
      <ViewerLine vault={rec.key} />
      {applets?.ok && applets.entries.length > 0 && (
        <ul className="applets" aria-label="Applets">
          {applets.entries.map((a) => (
            <li key={a.noteId}><Link className="applet-chip" to={appletPath(rec.key, a.noteId)}><span aria-hidden="true"><Glyph g={a.manifest.glyph} /></span>{a.manifest.name}</Link></li>
          ))}
        </ul>
      )}
      {applets?.ok && (applets.unreadable?.length ?? 0) > 0 && (
        <ul className="plain" aria-label="Applets that can't be read">
          {applets.unreadable!.map((u) => (
            <li key={u.noteId} className="quiet small">{u.name} {u.duplicate ? "isn't shown" : "can't be read"}: {u.reason}</li>
          ))}
        </ul>
      )}
      {canWriteVault(rec) && <p className="row-buttons"><Link className="secondary" to={`/v/${encodeURIComponent(rec.key)}/new`}>New note</Link></p>}
      <Search label="Search this vault" onSearch={setTerm} live={250} />
      {load.state === "loading" && <Loading />}
      {load.state === "error" && (load.error === SIGN_IN_ENDED_ANY
        ? <Problem action={<Link to={signInAgainHref(rec.key)}>Sign in again</Link>}>{signInEndedText(rec.vault, (rec.whose ?? "mine") === "mine")}</Problem>
        : <Problem error={load.error}>Couldn't read {rec.vault}</Problem>)}
      {load.state === "ok" && (mine.length
        ? <NoteRows label={term ? "Search results" : "Notes"} rows={mine.map((n) => ({
          key: n.id, to: noteHref(rec.key, n.id), title: titleOf(n), meta: [folderOf(n), entryTime(n), ...tagsShown(n).map((t) => `#${t}`)].filter(Boolean).join(" · "),
        }))} />
        // nothing of the person's in the whole vault (it read short of a page): the welcome (T-476); a full page of only
        // the app's own records: say so, not that the vault is empty
        : !term && load.data.length < LIMIT ? <EmptyVault v={rec} />
        : <p className="quiet">{load.data.length ? (term ? "Nothing of yours matches among the first results; Vault searches further." : "Only Parachute's own records changed lately. Search, or open Vault, for yours.") : "Nothing matches."}</p>)}
    </main>
  );
}
