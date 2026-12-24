// What waits on this device to go to a vault (T-679 Phase 1, docs/design/OUTBOX.md), as the person sees it: one quiet
// line above the bar while anything waits ("2 waiting to send", "1 needs you"), and its sheet, Waiting to send: what
// waits, what needs the person (a sign-in, an offline copy, what a vault refused) with what they can do about it, and
// what was sent this week. And the ask before signing out of a vault that still holds unsent work or unsaved drafts.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Link } from "react-router";
import { deviceOutbox } from "../vault/outbox/store";
import { discard, discardVault, fileOf, outboxSender, saveAsPlainNote, unsentFor } from "../vault/outbox";
import { accountOf } from "../vault/outbox/hub";
import { going, needsYou, wantsSignIn, type OutboxItem } from "../vault/outbox/types";
import { isHousekeepingPath } from "../applet/tiers";
import { findVault, listVaults, type VaultRecord } from "../vault/store";
import { firstWords, folderOf, noteHref } from "../vault/notes";
import { canWrite } from "../vault/writeAsk";
import { askVault } from "../vault/signInFlow";
import { goTo } from "../vault/hubPage";
import { saveFileOut } from "./device";
import { useModalFocus } from "./modalFocus";
import { draftsFor, type Draft } from "../vault/drafts";
import { keptRecordingsFor, type KeptRecording } from "./recorder/forApplet";
import { appletsNow } from "../applet/useApplets";
import { when } from "../kit/when";

/** Every item on this device, as it changes. */
export function useOutbox(): OutboxItem[] {
  const store = deviceOutbox();
  useEffect(() => { void store.ready().catch(() => {}); }, [store]);
  useSyncExternalStore(store.subscribe, store.version);
  return store.all();
}

/** What an item is, in a few words: its attachment name, else its note's name, else its first words. */
const attachBlobOf = (i: OutboxItem) => (i.kind === "attach" ? (i.blobs ?? [])[0] : undefined);
const nameOf = (i: OutboxItem) => {
  const b = attachBlobOf(i);
  if (b) {
    if ("key" in b) return b.name || (b.type.startsWith("audio/") ? "Voice attachment" : "Attachment");
    return "Voice recording";
  }
  const last = (i.result?.path ?? i.payload.path ?? "").split("/").pop()?.replace(/\.[A-Za-z0-9]{1,8}$/, "");
  return last || firstWords(i.payload.body) || (i.kind === "create" ? "A new note" : "A change");
};
const whereOf = (i: OutboxItem) => {
  const f = folderOf({ path: i.payload.path ?? "" });
  const loc = f ? `${f} in ${i.vault.name}` : i.vault.name;
  const b = attachBlobOf(i);
  if (b) {
    const type = "key" in b ? b.type : (b.type || "audio");
    const note = (i.result?.path ?? i.payload.path ?? "").split("/").pop()?.replace(/\.[A-Za-z0-9]{1,8}$/, "");
    return [type, note ? `on ${note}` : "", loc].filter(Boolean).join(" · ");
  }
  return loc;
};
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** User-facing items waiting to send: excludes internal bookkeeping (`follow-up` items and housekeeping paths under
 *  `Parachute/` or `.parachute/`) and folds follow-up `attach` / `change` items targeting a record whose `create` is
 *  still waiting (and collapses duplicate queued `change` items on the same record). Standalone attachments on existing
 *  records still count individually. */
export function userWaiting(items: readonly OutboxItem[]): OutboxItem[] {
  const active = items.filter((i) => going(i) && i.kind !== "follow-up" && !isHousekeepingPath(i.result?.path ?? i.payload.path));
  const created = new Set(active.filter((i) => i.kind === "create").map((i) => `${i.vault.key}\u0000${i.record}`));
  const changed = new Set<string>();
  const out: OutboxItem[] = [];
  for (const i of active) {
    const key = `${i.vault.key}\u0000${i.record}`;
    if (i.kind !== "create" && created.has(key)) continue;
    if (i.kind === "change") {
      if (changed.has(key)) continue;
      changed.add(key);
    }
    out.push(i);
  }
  return out;
}

/** The quiet line above the bar while anything waits or needs the person: a tap opens the sheet. */
/** `stacked`: another of FootLine.tsx's lines holds the foot (an update, a recording, a preview...): this one sits above
 *  it. A frame's preview draws its own line (FrameArea.tsx): styles.css stacks this one above it. */
export function OutboxLine({ stacked = false }: { stacked?: boolean }) {
  const items = useOutbox();
  const [open, setOpen] = useState(false);
  const waiting = userWaiting(items).length, needs = items.filter(needsYou).length;
  const showing = waiting + needs > 0;
  // the foot grows by the line, as for an update (FootLine.tsx); by two lines when it is stacked on another
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("outbox-showing", showing);
    root.classList.toggle("outbox-stacked", showing && stacked);
    return () => { root.classList.remove("outbox-showing"); root.classList.remove("outbox-stacked"); };
  }, [showing, stacked]);
  return (
    <>
      {showing && (
        <aside className={stacked ? "update-line outbox-line stacked" : "update-line outbox-line"} aria-label="Waiting to send">
          <button type="button" className="quiet-button outbox-count" onClick={() => setOpen(true)}>
            {[waiting ? count(waiting, "waiting to send", "waiting to send") : "", needs ? count(needs, "needs you", "need you") : ""].filter(Boolean).join(" · ")}
          </button>
        </aside>
      )}
      {open && <OutboxSheet onClose={() => setOpen(false)} />}
    </>
  );
}

/** The sheet's first line, true to what is in it (T-700 R2): what waits by itself goes when the vault can be reached;
 *  what waits for a sign-in that ended, or may only read, goes only once the person signs in again with write, and what
 *  the vault refused for its own reasons, or that changed meanwhile, only once they say what to do. */
export function outboxHeader(waiting: readonly OutboxItem[], needs: readonly OutboxItem[]): string {
  const signIn = needs.some(wantsSignIn), choose = needs.some((i) => !wantsSignIn(i));
  if (!needs.length) return "Kept on this device. It goes to your vault when it can be reached.";
  const parts = [
    ...(waiting.length ? ["what waits goes when your vault can be reached"] : []),
    ...(signIn ? [`${waiting.length || choose ? "what needs a sign-in goes" : "it goes"} once you sign in again with write access`] : []),
    ...(choose ? ["what needs you goes only once you choose what to do with it"] : []),
  ];
  const said = parts.join("; ");
  return `Kept on this device. ${said[0]!.toUpperCase()}${said.slice(1)}.`;
}

/** The items held by one that needs the person (named in their `after`, or earlier on the same record, or held behind
 *  such a one), as the sender holds them (flusher.ts free); `items` in order. */
function heldBehind(items: readonly OutboxItem[]): Set<OutboxItem> {
  const stuck = new Set<string>(), records = new Set<string>(), held = new Set<OutboxItem>();
  for (const i of items) {
    const at = `${i.vault.key}\u0000${i.record}`;
    const behind = i.state === "waiting" && (records.has(at) || !!i.after?.some((a) => stuck.has(a)));
    if (behind) held.add(i);
    if (behind || (needsYou(i) && i.state !== "conflict")) { stuck.add(i.id); records.add(at); }
  }
  return held;
}

/** Waiting to send: what waits, what needs the person, what went this week. */
export function OutboxSheet({ onClose }: { onClose: () => void }) {
  const items = useOutbox();
  const waiting = userWaiting(items), needs = items.filter(needsYou), sent = items.filter((i) => i.state === "done").reverse();
  const held = heldBehind(items);
  const [busy, setBusy] = useState(false);
  const dialogRef = useRef<HTMLElement>(null);
  useModalFocus(dialogRef, onClose);
  const sendNow = () => { setBusy(true); void outboxSender().sendNow().finally(() => setBusy(false)); };
  return (
    <div className="sheet-scrim sheet-over-frames" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <section ref={dialogRef} tabIndex={-1} className="sheet outbox-sheet" role="dialog" aria-modal="true" aria-label="Waiting to send">
        <h2>Waiting to send</h2>
        <p className="quiet">{outboxHeader(waiting.filter((i) => !held.has(i)), needs)}</p>
        {needs.length > 0 && (
          <section aria-label="Needs you">
            <h3>Needs you</h3>
            <ul className="outbox-list">{needs.map((i) => <NeedsYou key={i.id} item={i} onClose={onClose} />)}</ul>
          </section>
        )}
        {waiting.length > 0 && (
          <section aria-label="Waiting">
            <h3>Waiting</h3>
            <ul className="outbox-list">
              {waiting.map((i) => (
                <li key={i.id}>
                  <strong>{nameOf(i)}</strong>
                  <span className="quiet"> · {whereOf(i)} · written {when.short(Date.parse(i.madeAt))}{held.has(i) ? " · goes after one that needs you" : i.last ? ` · ${i.last}` : ""}</span>
                </li>
              ))}
            </ul>
            <button type="button" className="primary" disabled={busy} onClick={sendNow}>{busy ? "Sending…" : "Send now"}</button>
          </section>
        )}
        {!waiting.length && !needs.length && <p>Nothing waits: everything you wrote has reached your vaults.</p>}
        {sent.length > 0 && (
          <details className="outbox-sent">
            <summary>Sent this week ({sent.length})</summary>
            <ul className="outbox-list">
              {sent.map((i) => (
                <li key={i.id}>
                  {i.result && findVault(i.vault.key) ? <Link to={noteHref(i.vault.key, i.result.id)} onClick={onClose}>{nameOf(i)}</Link> : <span>{nameOf(i)}</span>}
                  <span className="quiet"> · {whereOf(i)}{i.doneAt ? ` · sent ${when.short(Date.parse(i.doneAt))}` : ""}{i.last ? ` · ${i.last}` : ""}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
        <div className="grant-actions"><button type="button" className="quiet-button" onClick={onClose}>Close</button></div>
      </section>
    </div>
  );
}

const compareHref = (vaultKey: string, itemId: string) => `/v/${encodeURIComponent(vaultKey)}/compare/${encodeURIComponent(itemId)}`;

function NeedsYou({ item, onClose }: { item: OutboxItem; onClose: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const [said, setSaid] = useState("");
  const rec = findVault(item.vault.key);
  const signIn = () => { if (rec) void askVault(rec, "write", "open", "/").then((u) => goTo(u), () => setSaid("Your Parachute didn't answer.")); };
  const asFile = async () => { const f = fileOf(item); try { setSaid(`Saved as ${await saveFileOut(f.name, f.bytes, f.type)}.`); } catch (e) { setSaid(e instanceof Error ? e.message : "It couldn't be saved."); } };
  return (
    <li>
      <strong>{nameOf(item)}</strong>
      <span className="quiet"> · {whereOf(item)}</span>
      <p className="small">{item.last}</p>
      <div className="outbox-acts">
        {item.state === "needs-sign-in" && rec && <button type="button" className="quiet-button" onClick={signIn}>Sign in to {item.vault.name}</button>}
        {/* (refused, not signed out: it may be allowed again under the same sign-in, if it was written under that one) */}
        {item.state === "needs-sign-in" && item.refused && rec && canWrite(rec.key) && (!item.vault.account || !accountOf(rec) || accountOf(rec) === item.vault.account)
          && <button type="button" className="quiet-button" onClick={() => void outboxSender().signedIn(item.vault.key, accountOf(rec))}>Try again</button>}
        {item.state === "conflict" && item.copy && rec && (
          <>
            <Link className="quiet-button" to={compareHref(item.vault.key, item.id)} onClick={onClose}>Compare</Link>
            <Link className="quiet-button" to={noteHref(item.vault.key, item.copy.id)} onClick={onClose}>Open your copy</Link>
            <Link className="quiet-button" to={noteHref(item.vault.key, item.copy.of)} onClick={onClose}>Open the note</Link>
            <button type="button" className="quiet-button" onClick={() => void deviceOutbox().put({ ...item, state: "done", doneAt: new Date().toISOString() })}>Done</button>
          </>
        )}
        {(item.state === "rejected" || item.state === "needs-sign-in") && (
          <>
            {item.state === "rejected" && rec && item.payload.body !== undefined && <button type="button" className="quiet-button" onClick={() => void saveAsPlainNote(item.id)}>Save as plain note</button>}
            {item.payload.body !== undefined && <button type="button" className="quiet-button" onClick={() => void asFile()}>Save as file</button>}
            {confirm
              ? <><span className="small">Discard it from this device?</span> <button type="button" className="quiet-button" onClick={() => void discard(item.id)}>Discard</button> <button type="button" className="quiet-button" onClick={() => setConfirm(false)}>Keep it</button></>
              : <button type="button" className="quiet-button" onClick={() => setConfirm(true)}>Discard</button>}
          </>
        )}
      </div>
      {said && <p className="small" role="status">{said}</p>}
    </li>
  );
}

/** Before signing out of vaults (one, or all of one Parachute's): when this device holds work for them that hasn't
 *  reached them (what waits in the outbox, and unsaved drafts: vault/drafts.ts) or kept long recordings, ask first,
 *  naming it; otherwise sign out at once. Long recordings stay on this device by default unless the person taps the
 *  button to remove them too. */
let signOutHeld = false;
export function useSignOutGuard(signOut: (v: VaultRecord, opts?: { removeRecordings?: boolean }) => void | Promise<unknown>,
  /** once the sign-out is done, with what was signed out of, as the ask named it */ after?: (name: string) => void) {
  const [asking, setAsking] = useState<{ vs: VaultRecord[]; name: string; drafts: Draft[]; recordings: KeptRecording[] } | null>(null);
  const afterRef = useRef(after);
  afterRef.current = after;
  const out = async (vs: VaultRecord[], name: string, removeRecordings = false) => {
    for (const v of vs) {
      await discardVault(v.key).catch(() => {});
      await signOut(v, removeRecordings ? { removeRecordings: true } : undefined);
    }
    afterRef.current?.(name);
  };
  // (a tap while an ask looks, or is open, anywhere on the screen, is not a second sign-out: one ask at a time, held
  // until it closes or its screen goes)
  const mine = useRef(false);
  const close = () => { if (mine.current) { mine.current = false; signOutHeld = false; } setAsking(null); };
  useEffect(() => () => { if (mine.current) { mine.current = false; signOutHeld = false; } }, []);
  const ask = async (vs: VaultRecord | VaultRecord[], name?: string): Promise<void> => {
    if (signOutHeld) return;
    signOutHeld = true; mine.current = true;
    let shown = false;
    try {
      const list = Array.isArray(vs) ? vs : [vs];
      await deviceOutbox().ready().catch(() => {});
      // one draft once, though it may be another of these vaults' too (Vault, in one, kept it of the other)
      const drafts = [...new Map((await Promise.all(list.map((v) => draftsFor(v.key)))).flat().map((d) => [d.at, d])).values()];
      const keySet = new Set(list.map((v) => v.key));
      const allVaults = listVaults();
      const removingAll = allVaults.length > 0 && allVaults.every((v) => keySet.has(v.key));
      const ids = (key: string) => { const r = appletsNow(key); return r?.state === "ok" ? r.found.entries.map((e) => e.noteId) : []; };
      const recordings = (await Promise.all(list.map((v) => keptRecordingsFor([v.key], removingAll, ids(v.key)).catch(() => [] as KeptRecording[])))).flat()
        .filter((r, i, all) => all.findIndex((o) => o.subject === r.subject && o.rec.id === r.rec.id) === i);
      if (drafts.length || list.some((v) => unsentFor(v.key).length) || recordings.length) {
        setAsking({ vs: list, name: name ?? list[0]!.vault, drafts, recordings });
        shown = true;
      } else {
        await out(list, name ?? list[0]!.vault);
      }
    } finally { if (!shown && mine.current) { mine.current = false; signOutHeld = false; } }
  };
  const sheet = asking ? (
    <SignOutAsk
      vs={asking.vs}
      name={asking.name}
      drafts={asking.drafts}
      recordings={asking.recordings}
      onClose={close}
      signOut={(removeRecordings = false) => {
        // held until the sign-out is done, not only the sheet: a second tap mustn't start a second wipe of the same vault
        const list = asking.vs, said = asking.name; setAsking(null);
        void out(list, said, removeRecordings).finally(() => { if (mine.current) { mine.current = false; signOutHeld = false; } });
      }}
    />
  ) : null;
  return { ask, sheet };
}

/** A draft as a file to keep: its first words as the name. */
const draftFile = (d: Draft) => ({ name: `${(d.words || d.what).replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 60) || "Draft"}.md`, bytes: new TextEncoder().encode(d.text).buffer as ArrayBuffer, type: "text/markdown" });

function SignOutAsk({ vs, name, drafts, recordings, onClose, signOut }: { vs: VaultRecord[]; name: string; drafts: Draft[]; recordings: KeptRecording[]; onClose: () => void; signOut: (removeRecordings?: boolean) => void }) {
  const items = vs.flatMap((v) => unsentFor(v.key));
  const [said, setSaid] = useState("");
  const dialogRef = useRef<HTMLElement>(null);
  useModalFocus(dialogRef, onClose);
  const asFiles = async () => {
    try {
      for (const i of items) { const f = fileOf(i); await saveFileOut(f.name, f.bytes, f.type); }
      for (const d of drafts) { const f = draftFile(d); await saveFileOut(f.name, f.bytes, f.type); }
    } catch (e) { setSaid(e instanceof Error ? e.message : "They couldn't be saved."); return; }
    signOut(false);
  };
  const n = items.length + drafts.length;
  const rCount = recordings.length;
  return (
    <div className="sheet-scrim sheet-over-frames" role="presentation">
      <section ref={dialogRef} tabIndex={-1} className="sheet" role="dialog" aria-modal="true" aria-label={`Sign out of ${name}`}>
        {n > 0 ? (
          <>
            <h2>{count(n, "thing hasn't", "things haven't")} reached {name} yet</h2>
            <ul className="outbox-list">
              {items.map((i) => <li key={i.id}><strong>{nameOf(i)}</strong><span className="quiet"> · waiting to send</span></li>)}
              {drafts.map((d) => <li key={d.at}><strong>{d.what}</strong><span className="quiet">{d.words ? ` · “${d.words}”` : ""} · not saved</span></li>)}
            </ul>
            <p>Signing out removes {n === 1 ? "it" : "them"} from this device.</p>
          </>
        ) : (
          <h2>Sign out of {name}</h2>
        )}
        {rCount > 0 && (
          <p>{rCount === 1 ? "1 long recording stays" : `${rCount} long recordings stay`} on this device unless you remove {rCount === 1 ? "it" : "them"} too.</p>
        )}
        {said && <p className="error" role="alert">{said}</p>}
        <div className="grant-actions outbox-signout">
          {items.length > 0 && <button type="button" className="primary" onClick={() => { for (const v of vs) void outboxSender().sendNow(v.key); onClose(); }}>Send now</button>}
          {n > 0 && <button type="button" className="quiet-button" onClick={() => void asFiles()}>Save as files, then sign out</button>}
          <button type="button" className={n === 0 ? "primary" : "quiet-button"} onClick={() => signOut(false)}>{n > 0 ? "Sign out anyway" : "Sign out"}</button>
          {rCount > 0 && <button type="button" className="quiet-button" onClick={() => signOut(true)}>Sign out and remove recordings</button>}
          <button type="button" className="quiet-button" onClick={onClose}>Cancel</button>
        </div>
      </section>
    </div>
  );
}
