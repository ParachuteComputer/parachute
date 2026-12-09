// Fewer Allows on Parachute Cloud (T-476 pick 5, docs/design/PERMISSIONS.md "Fewer Allows on Cloud"). One rule, pure,
// answered "no" (the card) for anything it can't confirm:
//
// `trustCarried`: an applet allowed on one of the person's devices opens on another with no card of its own, from a
//     plain record the app keeps in the person's home vault (`Parachute/Allowed/<host>/<vault>/<record id>`, tagged
//     `parachute-allowed`), only when the last write of that record was the person's own Parachute web app: the hub
//     stamps who wrote it from the signed token (`lastUpdatedVia`, `lastUpdatedBy`), and on Parachute Cloud only
//     Parachute's own web app writes as kind `person` (GET /api/writers). An AI, a key minted on the account page, an
//     applet (never through the shell: modules/vault.ts and vaults.ts refuse Parachute/) or someone else can't make one.
//
// It doesn't apply off Cloud (a box stamps kind `person` for any key the person minted), where the device checks signed
// approvals (approvals.ts: those already carry), or for one of Parachute's own.
//
// Changed code never runs without the card here (T-625 retired the "quiet change" that let a change by the person's AI
// run with only a line): a changed applet keeps running the version allowed, and says a new one is ready to review
// (applet/approvedStore.ts), on Cloud as on every device. A record's `held` (versions stopped under that rule) is still read.
import { stripExt } from "./contract";
import { fromV34 } from "../vault/builtins";

export const CARRIED_TAG = "parachute-allowed";
/** Its built-in type on a schema-34 vault (vault/builtins.ts). */
export const CARRIED_TYPE = "parachute/allowed";
export const CARRIED_FOLDER = "Parachute/Allowed/";
/** How long a carried Allow lasts, as a device's own (grant.ts GRANT_DAYS). */
export const CARRIED_DAYS = 365;

/** What a carried Allow is of: the hub's origin, the vault's name there, the applet's record id and manifest id (as
 *  approvals.ts `Subject`: never a device's own name for a vault). */
export type CarriedSubject = { hub: string; vault: string; record: string; applet: string };
/** What the record holds (`fields.allowed`). Written whole each time, never merged with what was there. */
export type Carried = {
  v: 1; subject: CarriedSubject;
  /** false: taken back (Revoke on some device). Then nothing else counts. */
  allowed: boolean;
  /** the code's hash as the app hashes it (code.ts `codeHash`), its raw source's sha-256 (what /versions hashes), the
   *  asks' hash (approvals.ts `asksHash`), what its card said (face.ts `askedOf`), and how the device ran applets */
  code: string; src: string; asks: string; face: string[]; others: string[]; runs: "sealed" | "approved-code";
  /** `card`: the version allowed was allowed by the person on a card (or carried from one). */
  from: "card";
  at: string; expires: string;
  /** code the person stopped after a quiet change ("Stop it", retired in T-625): it asks with the card on every device */
  held?: string[];
};

const hostOf = (hub: string) => { try { return new URL(hub).host; } catch { return hub; } };
export const carriedPath = (s: CarriedSubject) => `${CARRIED_FOLDER}${hostOf(s.hub)}/${s.vault}/${s.record}`;
const sameSubject = (a: CarriedSubject, b: CarriedSubject) => a.hub === b.hub && a.vault === b.vault && a.record === b.record && a.applet === b.applet;

/** One writer as the vault's GET /api/writers names it. */
export type Writer = { via: string; name: string | null; kind: string | null };

const strs = (x: unknown, max = 200): x is string[] => Array.isArray(x) && x.length <= max && x.every((s) => typeof s === "string" && s.length <= 4000);
const str = (x: unknown, max = 300): x is string => typeof x === "string" && x.length > 0 && x.length <= max;

/** A record's `allowed` field, read strictly: anything it can't read whole is null. */
export function carriedOf(x: unknown): Carried | null {
  if (!x || typeof x !== "object" || Array.isArray(x)) return null;
  const c = x as Record<string, unknown>;
  const s = c.subject as Record<string, unknown> | undefined;
  if (c.v !== 1 || typeof c.allowed !== "boolean" || !s || typeof s !== "object" || ![s.hub, s.vault, s.record, s.applet].every((v) => str(v))) return null;
  if (!str(c.at, 40) || isNaN(Date.parse(c.at)) || !str(c.expires, 40) || isNaN(Date.parse(c.expires))) return null;
  const subject = { hub: s.hub as string, vault: s.vault as string, record: s.record as string, applet: s.applet as string };
  if (!c.allowed) return { v: 1, subject, allowed: false, code: "", src: "", asks: "", face: [], others: [], runs: "sealed", from: "card", at: c.at, expires: c.expires };
  if (![c.code, c.src, c.asks].every((v) => str(v, 200)) || !strs(c.face) || !strs(c.others) || (c.runs !== "sealed" && c.runs !== "approved-code") || c.from !== "card") return null;
  if (c.held !== undefined && !strs(c.held, 50)) return null;
  return { v: 1, subject, allowed: true, code: c.code as string, src: c.src as string, asks: c.asks as string, face: [...c.face as string[]], others: [...c.others as string[]], runs: c.runs,
    from: "card", at: c.at, expires: c.expires, ...(c.held ? { held: [...c.held as string[]] } : {}) };
}

/** The words of a carried Allow's record: a line for the person, and the field itself, so the record's words and its
 *  field are written together by the one who wrote them (carriedOf's order, the same on every device). */
export const carriedBody = (c: Carried): string =>
  `${c.subject.applet}: ${c.allowed ? "allowed" : "taken back"} on one of your devices, for the others to follow on Parachute Cloud (docs/design/PERMISSIONS.md).\n\n\u0060\u0060\u0060json\n${JSON.stringify(c)}\n\u0060\u0060\u0060\n`;
/** A row of the home vault as the hub answered it. */
export type Row = { content?: string | null; path?: string | null; tags?: readonly string[] | null; types?: readonly string[] | null; shape?: unknown; metadata?: Record<string, unknown> | null; lastUpdatedBy?: string | null; lastUpdatedVia?: string | null };

/** Whether a row holds exactly what the app writes there: its one tag and its one field. On a schema-34 vault: exactly
 *  the type `parachute/allowed`, no tag of its own, and no field the type doesn't name (vault/builtins.ts: the row comes
 *  unshaped, so its declared fields are its one `allowed` field and its tags are the type and its old name only). */
export const appsShape = (r: Row): boolean => fromV34(r)
  ? (r.types ?? []).length === 1 && r.types![0] === CARRIED_TYPE && (r.tags ?? []).every((t) => t === CARRIED_TYPE || t === CARRIED_TAG) && Object.keys(r.metadata ?? {}).join() === "allowed"
  : (r.tags ?? []).length === 1 && r.tags![0] === CARRIED_TAG && Object.keys(r.metadata ?? {}).join() === "allowed";
/** Why a carried Allow doesn't count, or the record. Checks only who wrote it and where (not this code). */
export type Trusted = { ok: true; carried: Carried } | { ok: false; why: string };
export function trustedRow(rows: readonly Row[] | null, o: { cloud: boolean; subject: CarriedSubject; account: string | null; writers: readonly Writer[] | null }): Trusted {
  if (!o.cloud) return { ok: false, why: "not on Parachute Cloud" };
  if (!rows) return { ok: false, why: "the main vault couldn't be read" };
  const path = carriedPath(o.subject);
  const here = rows.filter((r) => stripExt(r.path ?? "") === path);
  if (!here.length) return { ok: false, why: "none" };
  if (here.length > 1) return { ok: false, why: "more than one record" };
  const r = here[0];
  // exactly the app's: its one tag and its one field. Another of the app's own writers that finds its notes by a tag or
  // merges fields (settings, pointers) never touches it, so a record dressed as one of theirs can't borrow their stamp
  if (!appsShape(r)) return { ok: false, why: "it holds more than the app writes" };
  if (!o.writers) return { ok: false, why: "the vault doesn't say who wrote what" };
  if (!o.account || !r.lastUpdatedBy || r.lastUpdatedBy !== o.account) return { ok: false, why: "not written for your account" };
  const w = r.lastUpdatedVia ? o.writers.find((x) => x.via === r.lastUpdatedVia) : undefined;
  if (!w || w.kind !== "person") return { ok: false, why: "not written by your own Parachute app" };
  const c = carriedOf(r.metadata?.allowed);
  if (!c) return { ok: false, why: "it can't be read" };
  // its words are the app's, made from the field itself: a write that changed only one of them (fields left as someone
  // else wrote them, words changed by the person's own sign-in) doesn't count
  if ((r.content ?? "").trim() !== carriedBody(c).trim()) return { ok: false, why: "its words aren't the app's for it" };
  if (!sameSubject(c.subject, o.subject)) return { ok: false, why: "it is for another applet" };
  return { ok: true, carried: c };
}

/** What this device would ask now, to compare with a carried Allow. */
export type AskedNow = { code: string; asks: string; face: readonly string[]; others: readonly string[]; runs: "sealed" | "approved-code" };
const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** (b): a trusted record opens this exact applet here when it allows this code and these asks, its card said word for
 *  word what this card would, it was allowed under the warning this device gives (approved-code), and its year holds. */
export function carriesHere(t: Trusted, now: AskedNow, at: number): { ok: true; carried: Carried } | { ok: false; why: string } {
  if (!t.ok) return t;
  const c = t.carried;
  if (!c.allowed) return { ok: false, why: "taken back" };
  if (Date.parse(c.expires) <= at || Date.parse(c.at) > at + 600_000) return { ok: false, why: "its year ran out" };
  if (c.held?.includes(now.code)) return { ok: false, why: "you stopped this version" };
  if (c.code !== now.code) return { ok: false, why: "other code" };
  if (c.asks !== now.asks) return { ok: false, why: "other asks" };
  if (!sameList(c.face, now.face) || !sameList([...c.others].sort(), [...now.others].sort())) return { ok: false, why: "its card said other words" };
  if (now.runs === "approved-code" && c.runs !== "approved-code") return { ok: false, why: "allowed where applets were sealed" };
  return { ok: true, carried: c };
}
