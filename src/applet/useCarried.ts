// The applet screen's side of fewer Allows on Parachute Cloud (carried.ts is the rule, carriedStore.ts the reads and
// writes; docs/design/PERMISSIONS.md "Fewer Allows on Cloud"). Before the card shows on a Cloud page that checks no
// signed approvals, it reads the carried Allow in the home vault, who wrote in the vaults, and the applet's kept versions:
// (b) the same version allowed on another device opens here, with one quiet line; (c) a change by the person's own AI
// that asks for nothing new runs at once, with a quiet line and "Stop it". Anything else: the card, as before. A carried
// Allow taken back (or a version stopped) on another device stops it here too.
import { useEffect, useRef, useState } from "react";
import type { VaultRecord } from "../vault/store";
import { homeVault } from "../shell/frameSource";
import { isMine, whoseOf } from "../vault/whose";
import { forgetSaved } from "../shell/saved";
import { changeOf } from "./face";
import { grantExpiry, type Grant } from "./grant";
import type { GrantStore } from "./grants";
import type { Imported } from "./resolveImports";
import { carriesHere, ownVaultOnly, quietChange, type Carried, type QuietIn, type Was } from "./carried";
import { accountOf, lastHeld, carriedNow, carriedSubject, keepCarried, heldHere, holdHere, keepSource, knownSource, onCloud, readCarried, versionsWithin, withdrawnAt, writersOf } from "./carriedStore";

export type CarriedLine = { kind: "carried" } | { kind: "quiet"; name: string | null; at: string; stop: () => void };
type Runs = "sealed" | "approved-code";

export function useCarried(o: {
  grants: GrantStore; rec: VaultRecord | null | undefined;
  /** null until the applet is read, and for one of Parachute's own */
  at: { noteId: string; applet: string; embeds: number; imports: readonly Imported[]; src: string; asks: string; grant: Grant; live: QuietIn["live"] } | null;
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
      const [t, writers, versions] = await Promise.all([readCarried(cs), running ? null : writersOf(rec), running ? null : versionsWithin(rec, at.noteId)]);
      if (!on) return;
      const finish = (l: CarriedLine | null) => { if (!on) return; if (l) setLine({ for: subject, line: l }); setDone(key); };
      // taken back on another device, or this version stopped there, after it was allowed here: it stops here too
      const r = grants.record(subject);
      if (t.ok && r && Date.parse(r.grantedAt) < Date.parse(t.carried.at) && (!t.carried.allowed || (t.carried.held?.includes(keys.html) && r.code === keys.html))) {
        grants.revoke(subject); keepSource(subject, null);
        if (!t.carried.allowed) forgetSaved(subject);
        live.current.stopped();
        return finish(null);
      }
      if (running) return finish(null);
      const now_ = { code: keys.html, asks: at.asks, face: asked.face, others: asked.others, runs };
      // (b) this exact version, allowed on another device
      // revoked here: only an Allow made after it (on a card here, or on another device) opens it here again
      const revoked = withdrawnAt(cs);
      if (revoked && !(t.ok && t.carried.allowed && Date.parse(t.carried.at) > Date.parse(revoked))) return finish(null);
      const b = heldHere(subject).includes(keys.html) ? { ok: false as const } : carriesHere(t, now_, now);
      const carry = () => {
        if (!b.ok || !o.hubCovers) return finish(null);
        grants.grant(subject, keys.scope, keys.html, runs, () => new Date(b.carried.expires), { face: asked.face, others: asked.others });
        keepSource(subject, { code: keys.html, src: at.src, from: "card" });
        return finish({ kind: "carried" });
      };
      // (c) changed since it was allowed here (or since the carried Allow), by the person's own AI, asking nothing new
      const local = status === "updated" ? r : null;
      const c: Carried | null = t.ok && t.carried.allowed && Date.parse(t.carried.expires) > now ? t.carried : null;
      const held = lastHeld([...(c?.held ?? []), ...heldHere(subject)]);
      let was: Was | null = null, change: { kind: string; nothingNew: boolean } = { kind: "first", nothingNew: false }, expires: string | null = null;
      if (local) {
        const k = knownSource(subject, local.code);
        was = { code: local.code, src: k?.src ?? null, from: k?.from ?? null, scopeSame: local.scope === keys.scope, held };
        change = changeOf(local, { scope: keys.scope, code: keys.html, status, runs, ...asked });
        expires = local.expires;
      } else if (c) {
        was = { code: c.code, src: c.src, from: c.from, scopeSame: c.asks === at.asks, held };
        change = changeOf({ scope: c.asks, code: c.code, grantedUnder: c.runs, asked: { face: c.face, others: c.others } }, { scope: at.asks, code: keys.html, status: "updated", runs, ...asked });
        expires = c.expires;
      }
      const reach = ownVaultOnly(at.grant, { imports: at.imports, embeds: at.embeds, mine: true, brought: o.brought });
      const q = quietChange({ runs, cloud: true, was, code: keys.html, src: at.src, change, reach, versions, writers, account: accountOf(rec), live: at.live });
      // a change this device can name (allowed here, then changed by the person's AI) says so, even when another device
      // already took it; else the version allowed elsewhere, else the card
      if (!q.quiet || !o.hubCovers || !was || (!local && b.ok)) return carry();
      const until = expires ?? grantExpiry(new Date(now)).toISOString();
      const before = { local, known: local ? knownSource(subject, local.code) : null, was };
      grants.grant(subject, keys.scope, keys.html, runs, () => new Date(until), { face: asked.face, others: asked.others });
      keepSource(subject, { code: keys.html, src: at.src, from: "card" });
      void keepCarried(carriedNow({ subject: cs, code: keys.html, src: at.src, asks: at.asks, face: asked.face, others: asked.others, runs, expires: until, held }));
      const stop = () => {
        // the card again, on this device and the others: what was allowed before, and this version held back
        holdHere(subject, keys.html);
        if (before.local) { const l = before.local; grants.grant(subject, l.scope, l.code, l.grantedUnder, () => new Date(l.expires ?? until), l.asked ?? undefined); keepSource(subject, before.known); }
        else { grants.revoke(subject); keepSource(subject, null); }
        // (what was allowed before, as its card said it then)
        const said = before.local?.asked ?? (c ? { face: c.face, others: c.others } : asked);
        void keepCarried(carriedNow({ subject: cs, code: before.was.code, src: before.was.src ?? "", asks: !before.local && c ? c.asks : at.asks, face: said.face, others: said.others,
          runs: before.local?.grantedUnder ?? c?.runs ?? runs, expires: until, held: lastHeld([...held, keys.html]) }));
        setLine(null);
        live.current.stopped();
      };
      return finish({ kind: "quiet", name: q.name, at: q.at, stop });
    })().catch(() => { if (on) setDone(key); });
    return () => { on = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return { reading: !!key && done !== key, line: line && line.for === subject ? line.line : null, dismiss: () => setLine(null) };
}
