// The applet screen's side of fewer Allows on Parachute Cloud (carried.ts is the rule, carriedStore.ts the reads and
// writes; docs/design/PERMISSIONS.md "Fewer Allows on Cloud"). Before the card shows on a Cloud page that checks no
// signed approvals, it reads the carried Allow in the home vault: the same version allowed on another device opens here,
// with one quiet line. Anything else: the card, as before (changed code waits for review: applet/approvedStore.ts). A
// carried Allow taken back (or a version stopped) on another device stops it here too.
import { useEffect, useRef, useState } from "react";
import type { VaultRecord } from "../vault/store";
import { homeVault } from "../shell/frameSource";
import { isMine, whoseOf } from "../vault/whose";
import { forgetSaved } from "../shell/saved";
import { revokeAppletKept } from "../vault/kept/lifecycle";
import type { GrantStore } from "./grants";
import { carriesHere, type AskedNow, type CarriedSubject, type Trusted } from "./carried";
import { carriedSubject, heldHere, onCloud, readCarried, withdrawnAt } from "./carriedStore";

export type CarriedLine = { kind: "carried" };

/** This exact version, allowed on another device, as the carried record `t` says: not when revoked here since (only an
 *  Allow made after it, on a card here or on another device, opens it here again), nor a version stopped here. */
export function carriedHere(t: Trusted, cs: CarriedSubject, subject: string, now: AskedNow, at: number): ReturnType<typeof carriesHere> {
  const revoked = withdrawnAt(cs);
  if (revoked && !(t.ok && t.carried.allowed && Date.parse(t.carried.at) > Date.parse(revoked))) return { ok: false, why: "revoked here" };
  if (heldHere(subject).includes(now.code)) return { ok: false, why: "you stopped this version" };
  return carriesHere(t, now, at);
}
/** Whether a carried Allow opens this version here (the screen asks before it holds a release over a newer version:
 *  applet/approvedStore.ts). Only on Cloud, for the person's own vault, on a device that checks no signed approvals. */
export async function carriedFor(rec: VaultRecord, noteId: string, applet: string, subject: string, now: AskedNow): Promise<boolean> {
  const home = homeVault();
  if (!onCloud(rec) || !home || !isMine(home) || !onCloud(home) || whoseOf(rec) !== "mine") return false;
  const cs = carriedSubject(rec, noteId, applet);
  return carriedHere(await readCarried(cs), cs, subject, now, Date.now()).ok;
}
type Runs = "sealed" | "approved-code";

export function useCarried(o: {
  grants: GrantStore; rec: VaultRecord | null | undefined;
  /** null until the applet is read, and for one of Parachute's own */
  at: { noteId: string; applet: string; asks: string } | null;
  subject: string | null; keys: { scope: string; html: string } | null; status: "none" | "ok" | "updated";
  /** how applets run here; null while the self-test hasn't said (applets don't run then, and nothing is decided) */
  runs: Runs | null;
  /** what this card would say (face.ts `askedOf`) */
  asked: { face: string[]; others: string[] } | null;
  /** what the device's signed approvals said: only `null` (it checks none) lets any of this apply */
  signed: unknown; brought: boolean; hubCovers: boolean; recheck: number;
  /** told when it stopped the applet here (taken back elsewhere, or Stop it) */
  stopped: () => void;
}): { reading: boolean; line: CarriedLine | null; dismiss: () => void } {
  const { grants, rec, at, subject, keys, status, asked } = o;
  const runs = o.runs ?? "sealed";
  const home = homeVault();
  const eligible = !!o.runs && !!rec && !!at && !!subject && !!keys && !!asked && o.signed === null && onCloud(rec) && !!home && isMine(home) && onCloud(home) && whoseOf(rec) === "mine";
  const key = eligible ? `${subject}|${keys!.html}|${at!.asks}|${status}|${runs}|${o.hubCovers}|${o.recheck}` : null;
  const [done, setDone] = useState<string | null>(null);
  const [line, setLine] = useState<{ for: string; line: CarriedLine } | null>(null);
  const live = useRef(o);
  live.current = o;
  useEffect(() => {
    if (!key || !rec || !at || !subject || !keys || !asked) return;
    let on = true;
    const now = Date.now();
    void (async () => {
      const cs = carriedSubject(rec, at.noteId, at.applet);
      const running = status === "ok";
      const t = await readCarried(cs);
      if (!on) return;
      const finish = (l: CarriedLine | null) => { if (!on) return; if (l) setLine({ for: subject, line: l }); setDone(key); };
      // taken back on another device, or this version stopped there, after it was allowed here: it stops here too
      const r = grants.record(subject);
      if (t.ok && r && Date.parse(r.grantedAt) < Date.parse(t.carried.at) && (!t.carried.allowed || (t.carried.held?.includes(keys.html) && r.code === keys.html))) {
        grants.revoke(subject);
        if (!t.carried.allowed) { forgetSaved(subject); void revokeAppletKept(subject).catch(() => {}); }
        live.current.stopped();
        return finish(null);
      }
      if (running) return finish(null);
      const b = carriedHere(t, cs, subject, { code: keys.html, asks: at.asks, face: asked.face, others: asked.others, runs }, now);
      if (!b.ok || !o.hubCovers) return finish(null);
      grants.grant(subject, keys.scope, keys.html, runs, () => new Date(b.carried.expires), { face: asked.face, others: asked.others });
      return finish({ kind: "carried" });
    })().catch(() => { if (on) setDone(key); });
    return () => { on = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return { reading: !!key && done !== key, line: line && line.for === subject ? line.line : null, dismiss: () => setLine(null) };
}
