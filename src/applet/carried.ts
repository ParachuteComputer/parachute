// Fewer Allows on Parachute Cloud (T-476 pick 5, docs/design/PERMISSIONS.md "Fewer Allows on Cloud"). Two rules, both
// pure, both answered "no" (the card) for anything they can't confirm:
//
// (b) `trustCarried`: an applet allowed on one of the person's devices opens on another with no card of its own, from a
//     plain record the app keeps in the person's home vault (`Parachute/Allowed/<host>/<vault>/<record id>`, tagged
//     `parachute-allowed`), only when the last write of that record was the person's own Parachute web app: the hub
//     stamps who wrote it from the signed token (`lastUpdatedVia`, `lastUpdatedBy`), and on Parachute Cloud only
//     Parachute's own web app writes as kind `person` (GET /api/writers). An AI, a key minted on the account page, an
//     applet (never through the shell: modules/vault.ts and vaults.ts refuse Parachute/) or someone else can't make one.
// (c) `quietChange`: when the applet's code changed since it was allowed and the change asks for nothing new, reaches only
//     the vault it lives in, and every write of its code since the allowed version was made for the person's own
//     account by an AI they connected by OAuth (`key:<client UUID>`, kind `app`), it runs with a quiet line instead of
//     the card. Only where applets run sealed: where they run as approved code (a browser, the hosted web app) new code
//     could send what it reads out of the page, so every change asks on the card there.
//
// Neither applies off Cloud (a box stamps kind `person` for any key the person minted), where the device checks signed
// approvals (approvals.ts: those already carry), or for one of Parachute's own.
import type { Grant } from "./grant";
import type { AppWord } from "./app";
import type { Imported } from "./resolveImports";
import { stripExt } from "./contract";

export const CARRIED_TAG = "parachute-allowed";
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
  /** `card`: the version allowed was allowed by the person on a card (or carried from one, or a quiet change on top of
   *  one). Anything the app ever allows without a card (a copy it makes itself, say) is not, and never feeds (c). */
  from: "card";
  at: string; expires: string;
  /** code the person stopped after a quiet change ("Stop it"): it asks with the card on every device */
  held?: string[];
};

const hostOf = (hub: string) => { try { return new URL(hub).host; } catch { return hub; } };
export const carriedPath = (s: CarriedSubject) => `${CARRIED_FOLDER}${hostOf(s.hub)}/${s.vault}/${s.record}`;
const sameSubject = (a: CarriedSubject, b: CarriedSubject) => a.hub === b.hub && a.vault === b.vault && a.record === b.record && a.applet === b.applet;

/** One writer as the vault's GET /api/writers names it. */
export type Writer = { via: string; name: string | null; kind: string | null };
/** A Cloud OAuth app's key: `key:<its client id>`, a UUID. A key minted on the account page is `key:<a name>`. */
export const OAUTH_VIA = /^key:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
export type Row = { content?: string | null; path?: string | null; tags?: readonly string[] | null; metadata?: Record<string, unknown> | null; lastUpdatedBy?: string | null; lastUpdatedVia?: string | null };

/** Whether a row holds exactly what the app writes there: its one tag and its one field. */
export const appsShape = (r: Row): boolean => (r.tags ?? []).length === 1 && r.tags![0] === CARRIED_TAG && Object.keys(r.metadata ?? {}).join() === "allowed";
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

/** Words an applet may ask of the app and still change quietly: nothing that reads across vaults or reaches the web.
 *  A word not named here (a new one) means the card. */
const QUIET_WORDS: readonly AppWord[] = ["pins", "open", "save", "attach", "storage", "copy"];
/** Whether what an applet asks reaches only the vault it lives in (an allowlist): no server, no Techne, no pick across
 *  vaults, no embeds or imports, no count sent anywhere, only quiet app words, and the vault is the person's own and
 *  not brought in from someone else's. */
/** The grant's fields a quiet change may carry, each with what it may hold. Any other field the grant has (the
 *  microphone, a section of Settings, Techne, servers, a pick, embeds from elsewhere, anything added later) means the
 *  card; an empty one (no element, false, undefined) asks nothing. */
const QUIET_FIELDS: Record<string, (v: unknown) => boolean> = {
  applet: () => true, vault: () => true, allow: () => true, opens: () => true,
  app: (v) => Array.isArray(v) && v.every((w) => (QUIET_WORDS as readonly unknown[]).includes(w)),
  signals: (v) => Array.isArray(v) && (v as Grant["signals"] & unknown[]).every((s) => s.from.kind === "vault" && !s.from.others && !s.via),
};
const asksNothing = (v: unknown) => v === undefined || v === null || v === false || (Array.isArray(v) && v.length === 0);
export function ownVaultOnly(g: Grant, o: { imports: readonly Imported[]; embeds: number; mine: boolean; brought: boolean }): boolean {
  if (!o.mine || o.brought || o.imports.length || o.embeds) return false;
  return Object.entries(g).every(([k, v]) => asksNothing(v) || (QUIET_FIELDS[k]?.(v) ?? false));
}

/** One kept version as /versions lists it (changedBy.ts `Version`). */
export type Version = { content_hash: string | null; actor: string | null; via: string | null; superseded_at: string };
/** The writer of every write that changed the code since the allowed source `from` (newest first), or null when the
 *  kept versions don't reach back to it (history off, pruned, past the page read, a hash not given). */
export function codeWritesSince(nowSrc: string, versions: readonly Version[] | null, from: string): { via: string | null; by: string | null; at: string }[] | null {
  if (!versions) return null;
  if (nowSrc === from) return [];
  const out: { via: string | null; by: string | null; at: string }[] = [];
  let after = nowSrc;
  for (const v of versions) {
    if (v.content_hash === null) return null;
    if (v.content_hash !== after) out.push({ via: v.via, by: v.actor, at: v.superseded_at });
    if (v.content_hash === from) return out;
    after = v.content_hash;
  }
  return null;
}

/** What the change is against: what this device allowed (its grant) or the trusted carried record. */
export type Was = { code: string; src: string | null; from: "card" | null; scopeSame: boolean; held: readonly string[] };
/** (c): whether the changed code runs at once with a quiet line. `nothingNew`: face.ts `changeOf` (the same asks, the
 *  card kept, no line new, no import from someone else's vault new, the device's mode where it was); `kind`: its kind
 *  (only "code": not a year run out, not other asks). */
export type QuietIn = {
  /** how applets run on this device now (the self-test's gate). Only `sealed` (no WebRTC, no way out but the shell)
   *  may change quietly: in `approved-code` a changed applet could send what it reads anywhere, so it asks on the card */
  runs: "sealed" | "approved-code";
  cloud: boolean; was: Was | null; code: string; src: string;
  change: { kind: string; nothingNew: boolean };
  reach: boolean; versions: readonly Version[] | null; writers: readonly Writer[] | null; account: string | null;
  /** the applet's note as the hub says it is now: who made it and who wrote it last, each held to the same test as
   *  every code write (a note deleted and made again under its id by someone else is theirs) */
  live: { createdBy: string | null; createdVia: string | null; updatedBy: string | null; updatedVia: string | null };
};
export type Quiet = { quiet: true; name: string | null; at: string } | { quiet: false; why: string };
export function quietChange(i: QuietIn): Quiet {
  if (!i.cloud) return { quiet: false, why: "not on Parachute Cloud" };
  if (i.runs !== "sealed") return { quiet: false, why: "applets aren't sealed here" };
  const w = i.was;
  if (!w) return { quiet: false, why: "never allowed" };
  if (w.from !== "card") return { quiet: false, why: "the version allowed wasn't allowed on a card" };
  if (!w.src) return { quiet: false, why: "what was allowed isn't known by its source" };
  if (w.code === i.code) return { quiet: false, why: "the same code" };
  // after a Stop, every later change asks with the card until the person allows one on a card again
  if (w.held.length) return { quiet: false, why: "you stopped a change since you last allowed it" };
  if (i.change.kind !== "code" || !i.change.nothingNew || !w.scopeSame) return { quiet: false, why: "it asks for something new" };
  if (!i.reach) return { quiet: false, why: "it reaches more than its own vault" };
  if (!i.writers || !i.account) return { quiet: false, why: "the vault doesn't say who wrote what" };
  const writes = codeWritesSince(i.src, i.versions, w.src);
  if (!writes || !writes.length) return { quiet: false, why: "its history doesn't reach the version allowed" };
  let name: string | null = null;
  const live = [{ via: i.live.updatedVia, by: i.live.updatedBy }, { via: i.live.createdVia, by: i.live.createdBy }];
  for (const x of [...writes, ...live]) {
    if (!x.via || !OAUTH_VIA.test(x.via)) return { quiet: false, why: "a change not made by an AI you connected" };
    if (x.by !== i.account) return { quiet: false, why: "a change made for someone else" };
    const k = i.writers.find((y) => y.via === x.via);
    if (!k || k.kind !== "app") return { quiet: false, why: "a change not made by an AI you connected" };
    name ??= k.name;
  }
  return { quiet: true, name: plainName(name), at: writes[0].at };
}

/** Control, zero-width, line-separator and direction characters: nothing a name should hide or turn. */
const UNSHOWN = new RegExp("[\\u0000-\\u001f\\u007f-\\u009f\\u200b-\\u200f\\u2028-\\u202e\\u2060-\\u2069\\ufeff]", "g");
/** A writer's name from the hub (the app's self-registered client name): shown as plain words only, cut short. */
export function plainName(n: string | null | undefined): string | null {
  if (typeof n !== "string") return null;
  const s = n.replace(UNSHOWN, "").replace(/\s+/g, " ").trim();
  if (!s) return null;
  const cut = [...s];
  return cut.length > 40 ? `${cut.slice(0, 39).join("")}…` : s;
}
