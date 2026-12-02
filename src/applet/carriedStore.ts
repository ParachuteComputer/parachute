// Fewer Allows on Parachute Cloud, on this device (carried.ts is the rule; docs/design/PERMISSIONS.md "Fewer Allows on
// Cloud"): the carried Allow read from and written to the person's home vault, who wrote what (GET /api/writers), and
// what this device knows of the version it allowed (its raw source's hash, and that a card allowed it), which the quiet
// change needs and the grant store doesn't keep.
import { hostedNow, servedBy } from "../vault/hosted";
import { clientFor, versionsOf } from "../vault/client";
import { originOf, type VaultRecord } from "../vault/store";
import { userOf } from "../services/signals";
import { homeVault } from "../shell/frameSource";
import { isMine } from "../vault/whose";
import { stripExt } from "./contract";
import { CARRIED_DAYS, CARRIED_TAG, carriedPath, trustedRow, carriedOf, carriedBody, appsShape, type Carried, type CarriedSubject, type Row, type Trusted, type Writer } from "./carried";

const inShell = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
/** Whether a vault is on Parachute Cloud, as this page knows it: the page is served by Cloud itself (vault/hosted.ts says
 *  `door: "cloud"`), outside the app on a phone or computer, and the vault's hub is the one serving it. The app in the
 *  shell can't tell (hosted.ts reads nothing there): there, as on a box, nothing here applies. */
export function onCloud(rec: Pick<VaultRecord, "issuer"> | null | undefined): boolean {
  const h = hostedNow();
  return !!rec && !!h?.cloud && !inShell() && servedBy(originOf(rec.issuer));
}

export const carriedSubject = (rec: Pick<VaultRecord, "issuer" | "vault">, record: string, applet: string): CarriedSubject => ({ hub: originOf(rec.issuer), vault: rec.vault, record, applet });
/** The account a sign-in is for (its token's subject). */
export const accountOf = (rec: VaultRecord): string | null => userOf(rec.accessToken);

const WAIT_MS = 5000;
const within = <T,>(p: Promise<T>, fallback: T): Promise<T> => Promise.race([p.catch(() => fallback), new Promise<T>((r) => setTimeout(() => r(fallback), WAIT_MS))]);
type Requesting = { request<T>(path: string, init?: RequestInit): Promise<T> };

/** The applet's kept versions (vault/client.ts `versionsOf`), given up after a while as the other reads are. */
export const versionsWithin = (rec: VaultRecord, id: string) => within(versionsOf(rec, id), null);

/** Who wrote in a vault (GET /api/writers), asked of the hub itself; null where it doesn't say (404 on a released core,
 *  an error, a slow answer): then nothing here applies. */
export function writersOf(rec: VaultRecord): Promise<Writer[] | null> {
  return within((clientFor(rec) as unknown as Requesting).request<{ writers?: unknown }>("/api/writers").then((r) => {
    if (!r || !Array.isArray(r.writers)) return null;
    return r.writers.flatMap((w) => {
      const o = (w && typeof w === "object" ? w : {}) as Record<string, unknown>;
      return typeof o.via === "string" ? [{ via: o.via, name: typeof o.name === "string" ? o.name : null, kind: typeof o.kind === "string" ? o.kind : null }] : [];
    });
  }), null);
}

type HomeRow = Row & { id: string; updatedAt?: string | null };
/** The rows at a carried Allow's path in the home vault, asked of the hub itself (never a copy kept on this device: a
 *  record taken back must count at once). null: it couldn't be read. */
async function rowsAt(home: VaultRecord, s: CarriedSubject): Promise<HomeRow[] | null> {
  const path = carriedPath(s);
  // (a prefix: another record's path may begin with this one's; only this exact path, with or without an extension)
  return within(clientFor(home).queryNotes({ pathPrefix: path, includeMetadata: true, includeContent: true, limit: 10 } as never).then((rows) => (rows as unknown as HomeRow[]).filter((r) => stripExt(r.path ?? "") === path)), null);
}

/** The carried Allow for an applet, judged on who wrote it (carried.ts `trustedRow`). */
export async function readCarried(s: CarriedSubject): Promise<Trusted> {
  const home = homeVault();
  if (!home || !isMine(home) || !onCloud(home)) return { ok: false, why: "not on Parachute Cloud" };
  const [rows, writers] = await Promise.all([rowsAt(home, s), writersOf(home)]);
  return trustedRow(rows, { cloud: true, subject: s, account: accountOf(home), writers });
}

/** The most versions a record holds back (carried.ts `carriedOf` reads no more): the newest. */
const HELD_MAX = 50;
export const lastHeld = (xs: readonly string[]): string[] => [...new Set(xs)].slice(-HELD_MAX);
/** One write at a time per applet: a Revoke then an Allow in a row land in that order, never racing each other. */
const writing = new Map<string, Promise<boolean>>();

/** Keep a carried Allow in the home vault, whole: whatever the record held before (someone else may have written it)
 *  is replaced, never merged in. Resolves to whether it was written. `keepHeld` (an Allow on a card): the versions the
 *  person stopped elsewhere stay held, but the one allowed now. */
export function keepCarried(given: Carried, o: { keepHeld?: boolean } = {}): Promise<boolean> {
  const key = carriedPath(given.subject);
  const next = (writing.get(key) ?? Promise.resolve(true)).catch(() => false).then(() => writeCarried(given, o));
  writing.set(key, next);
  void next.finally(() => { if (writing.get(key) === next) writing.delete(key); });
  return next;
}
async function writeCarried(given: Carried, o: { keepHeld?: boolean }): Promise<boolean> {
  // (read back as any other: a carried Allow that went through the hub's page waited in this app's storage)
  let c = carriedOf(given ? { ...given, ...(given.held ? { held: lastHeld(given.held) } : {}) } : given);
  const home = homeVault();
  if (!c || !home || !isMine(home) || !onCloud(home)) return false;
  if (o.keepHeld && c.allowed) {
    const t = await readCarried(c.subject);
    const code = c.code;
    const held = lastHeld([...(t.ok && t.carried.allowed ? t.carried.held ?? [] : []), ...(c.held ?? [])]).filter((h) => h !== code);
    c = carriedOf({ ...c, held: held.length ? held : undefined });
    if (!c) return false;
  }
  try {
    const client = clientFor(home);
    const path = carriedPath(c.subject);
    const rows = (await rowsAt(home, c.subject)) ?? [];
    const was = rows[0];
    const body = carriedBody(c);
    // a record that holds more than the app writes (another tag, another field, a second row at the path: someone else's
    // doing) is deleted and made again, so it reads as the app's
    const clean = was && rows.length === 1 && appsShape(was);
    const rawRev = (was as { body_rev?: unknown } | undefined)?.body_rev;
    const wasRev = typeof rawRev === "string" && rawRev ? rawRev : "";
    if (was && clean) await client.updateNote(was.id, { content: body, metadata: { allowed: c }, ...(was.updatedAt ? { if_updated_at: was.updatedAt } : {}), ...(wasRev ? { if_body_rev: wasRev } : {}) } as never);
    else {
      for (const r of rows) await client.deleteNote(r.id);
      await client.createNote({ path, content: body, tags: [CARRIED_TAG], metadata: { allowed: c } } as never);
    }
    return true;
  } catch { return false; }
}

/** A carried Allow of this exact version, as this device's card just said it. */
export function carriedNow(o: { subject: CarriedSubject; code: string; src: string; asks: string; face: string[]; others: string[]; runs: "sealed" | "approved-code"; now?: number; expires?: string; held?: string[] }): Carried {
  const at = o.now ?? Date.now();
  return { v: 1, subject: o.subject, allowed: true, code: o.code, src: o.src, asks: o.asks, face: [...o.face], others: [...o.others], runs: o.runs, from: "card",
    at: new Date(at).toISOString(), expires: o.expires ?? new Date(at + CARRIED_DAYS * 86_400_000).toISOString(), ...(o.held?.length ? { held: o.held } : {}) };
}

/** Taken back on this device (Revoke, here or in Settings): the other devices stop opening it from the record. */
export async function withdrawCarried(rec: Pick<VaultRecord, "issuer" | "vault">, record: string, applet: string | null): Promise<void> {
  // stopped here at once, whatever the home vault says yet (or if its write fails): nothing carried opens it again here
  // until an Allow on its card
  markWithdrawn(carriedSubject(rec, record, applet ?? ""), true);
  if (!applet || !onCloud(homeVault())) return;
  const at = new Date().toISOString();
  await keepCarried({ v: 1, subject: carriedSubject(rec, record, applet), allowed: false, code: "", src: "", asks: "", face: [], others: [], runs: "sealed", from: "card", at, expires: at });
}

// ── what this device knows of the version it allowed ──
const KNOWN_KEY = "parachute.applets.allowedSource.v1";
type Known = { code: string; src: string; from: "card" };
const store = () => (typeof localStorage === "undefined" ? null : localStorage);
const readKnown = (): Record<string, Known> => { try { const v = JSON.parse(store()?.getItem(KNOWN_KEY) ?? "{}") as unknown; return v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, Known> : {}; } catch { return {}; } };
/** The raw source's hash of the code this device allowed for a grant subject (grants.ts `subjectOf`), and that a card
 *  allowed it; null when it isn't known for this code. */
export function knownSource(subject: string, code: string): Known | null {
  const k = readKnown()[subject];
  return k && k.code === code && typeof k.src === "string" && k.from === "card" ? k : null;
}
export function keepSource(subject: string, k: Known | null): void {
  const m = { ...readKnown() };
  if (k) m[subject] = k; else delete m[subject];
  try { store()?.setItem(KNOWN_KEY, JSON.stringify(m)); } catch { /* this session */ }
}

// ── versions the person stopped here (Stop it), held at once, whatever the home vault's write does ──
const HELD_KEY = "parachute.applets.held.v1";
const readHeld = (): Record<string, string[]> => { try { const v = JSON.parse(store()?.getItem(HELD_KEY) ?? "{}") as unknown; return v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, string[]> : {}; } catch { return {}; } };
/** The code this device's person stopped for a grant subject. */
export const heldHere = (subject: string): string[] => { const h = readHeld()[subject]; return Array.isArray(h) ? h.filter((x) => typeof x === "string") : []; };
export function holdHere(subject: string, code: string): void {
  const m = readHeld();
  m[subject] = [...new Set([...heldHere(subject), code])].slice(-50);
  try { store()?.setItem(HELD_KEY, JSON.stringify(m)); } catch { /* this session */ }
}
/** Allowed on a card after all: no longer held here. */
export function releaseHere(subject: string, _code: string): void {
  const m = readHeld();
  if (!m[subject]) return;
  // an Allow on a card ends the Stop: later changes may be quiet again
  delete m[subject];
  try { store()?.setItem(HELD_KEY, JSON.stringify(m)); } catch { /* this session */ }
}

// ── applets the person revoked here: a carried Allow made before the Revoke never opens them here again ──
const WITHDRAWN_KEY = "parachute.applets.withdrawn.v1";
const readWithdrawn = (): Record<string, string> => { try { const v = JSON.parse(store()?.getItem(WITHDRAWN_KEY) ?? "{}") as unknown; return v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, string> : {}; } catch { return {}; } };
/** When this device revoked the applet (by its carried path, which names no applet id: a Revoke may not know it), or
 *  null. A carried Allow counts here again only when made after it (an Allow on another device's card, later). */
export const withdrawnAt = (s: CarriedSubject): string | null => { const v = readWithdrawn()[carriedPath(s)]; return typeof v === "string" && !isNaN(Date.parse(v)) ? v : null; };
export function markWithdrawn(s: CarriedSubject, on: boolean): void {
  const m = readWithdrawn();
  if (on) m[carriedPath(s)] = new Date().toISOString(); else delete m[carriedPath(s)];
  try { store()?.setItem(WITHDRAWN_KEY, JSON.stringify(m)); } catch { /* this session */ }
}
