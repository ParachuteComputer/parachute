// A sent recording is one file on its record (docs/design/RECORDER.md "One file"). Its parts went up as it was heard,
// so the hub could write each part's words while it went on; once every part's words are in, the parts come off the
// record and only the one file stays. The words land a little after Send (the last part's, mostly), so this waits on
// the record's own changes (the vault's live query, nothing asked again on a timer) and is kept on this device until
// it is done: an app closed meanwhile finishes it the next time it opens.
import type { VaultClient } from "@openparachute/surface-client";
import { clientFor } from "../../vault/client";
import { findVault } from "../../vault/store";
import { tidyRecording, type TidyIo } from "./send";
import { registerVaultForgetter } from "../../vault/forget";

const KEY = "parachute.recordings.tidy.v1";
export type Tidy = { vault: string; note: string; parts: string[]; whole: string };

const read = (): Tidy[] => {
  try { const x = JSON.parse(localStorage.getItem(KEY) ?? "[]"); return Array.isArray(x) ? x.filter((t): t is Tidy => !!t && typeof t.vault === "string" && typeof t.note === "string" && typeof t.whole === "string" && Array.isArray(t.parts)) : []; } catch { return []; }
};
const write = (all: Tidy[]) => { try { if (all.length) localStorage.setItem(KEY, JSON.stringify(all)); else localStorage.removeItem(KEY); } catch { /* kept in this page only */ } };
const same = (a: Tidy, b: Tidy) => a.vault === b.vault && a.note === b.note && a.whole === b.whole;
const running = new Map<string, Promise<void>>();

/** The record's side of a tidy, through this vault's client. */
export function tidyIo(c: VaultClient, note: string): TidyIo {
  return {
    settled: (marks) => new Promise<string>((resolve, reject) => {
      const done = (content: string | undefined) => !marks.some((m) => (content ?? "").includes(m));
      void c.getNote(note).then((n) => {
        if (!n) { reject(Object.assign(new Error("the record is gone"), { status: 404 })); return; }
        if (done(n.content)) { resolve(n.content ?? ""); return; }
        // (an answer that comes inside subscribe itself is let go of once subscribe has returned)
        let off: (() => void) | null = null, over = false;
        const end = () => { over = true; off?.(); };
        const seen = (x: { id?: string; content?: string } | undefined) => { if (!over && x?.id === note && done(x.content)) { end(); resolve(x.content ?? ""); } };
        try {
          off = c.subscribe({ path: n.path, includeContent: true }, { onSnapshot: (ns) => seen(ns.find((x) => x.id === note)), onUpsert: seen,
            onRemove: (id) => { if (!over && id === note) { end(); reject(Object.assign(new Error("the record is gone"), { status: 404 })); } } });
          if (over) off();
        } catch (e) { reject(e); }
      }, reject);
    }),
    list: async () => (await c.listAttachments(note)).flatMap((a) => (a && typeof a.id === "string" && typeof a.path === "string" ? [{ id: a.id, path: a.path }] : [])),
    detach: (id) => c.deleteAttachment(note, id),
  };
}

/** Takes the parts off the record once their words are in; kept on this device until it is done. */
export function tidyAfter(t: Tidy, io: TidyIo): Promise<void> {
  const k = `${t.vault}|${t.note}|${t.whole}`;
  const going = running.get(k);
  if (going) return going;
  if (!read().some((x) => same(x, t))) write([...read(), t]);
  const p = tidyRecording(io, { parts: t.parts, whole: t.whole, wholeOn: true }).then(
    () => { write(read().filter((x) => !same(x, t))); },
    // the record gone: nothing to tidy. Anything else (offline, no live query here): the next open tries again
    (e: unknown) => { if ((e as { status?: number } | null)?.status === 404) write(read().filter((x) => !same(x, t))); },
  ).finally(() => running.delete(k));
  running.set(k, p);
  return p;
}

let resumed = false;
/** Finishes what an earlier run of the app left (once a page). */
export function resumeTidies() {
  if (resumed) return;
  resumed = true;
  for (const t of read()) {
    const rec = findVault(t.vault);
    if (rec) void tidyAfter(t, tidyIo(clientFor(rec), t.note));
  }
}

registerVaultForgetter("recorder-tidy", (scope) => {
  if (typeof localStorage === "undefined" || localStorage.getItem(KEY) === null) return;
  const next = read().filter((t) => t.vault !== scope.vaultKey);
  if (next.length) localStorage.setItem(KEY, JSON.stringify(next));
  else localStorage.removeItem(KEY);
});
