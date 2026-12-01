// A new applet shows up by itself (T-476 sims, FINDINGS 6: on Cloud the app opens in the simple bundle, and an applet
// the person's AI had just made hid under Vault › Applets; one person took 11 taps). An applet the person's own AI made
// is on the bar by itself, marked New, in every bundle, until the person pins it or says Not now (shell/homeSettings.ts
// answerNew: the settings note, so every device agrees). Opening it doesn't answer it; there is no time limit.
//
// "Made by the person's own AI": the record was first written by a named key (`createdVia: key:<name>`) that is not
// this device's Parachute (changes.ts isSelf), for the person's own account (`createdBy`, where the app knows it), in a
// vault of the person's own. The vault's list of writers (`GET <vault>/api/writers`, core after 0.9.0-pre.2) says what
// each key is: one of kind `person` is the person's own Parachute app on another device, not an AI. A hub without the
// list (404) is read by the rule alone. Never one the app ships (Parachute's own, a copy of one, the app's own folders).
import { useCallback, useSyncExternalStore } from "react";
import { madeByOwnAi, maybeOwnAi, type Writer, type Writers } from "./ownAi";
export { madeByOwnAi, type Writer, type Writers };
import { officialCopyOf } from "../applet/parachuteSource";
import { appletsNow, subscribeApplets } from "../applet/useApplets";
import { clientFor } from "../vault/client";
import { onFresh } from "../vault/readCache";
import { listVaults, type VaultRecord } from "../vault/store";
import { isMine } from "../vault/whose";
import { userOf } from "../services/signals";
import { answerNew, barNow, newPersonView, pinApplet, placeFor, settingsNow, subscribeSettings, vaultFor, type Found, type Place } from "./homeSettings";

/** The most New places the bar shows at once, the newest first. */
export const MAX_NEW = 3;

/** The app's own folders: an applet there is the app's, never an AI's new one. */
const appsOwn = (path: string) => /^\.?parachute\//i.test(path);

// ── the writers of each vault, read once a session (a hub without the list says so once) ──

/** `hidden`: the hub has the list but won't give it to this sign-in (403): a writer can't be told apart, so none shows
 *  as New there. `failed`: no answer (the network): asked again after RETRY_MS. */
type WritersRead = { state: "reading" } | { state: "read"; writers: Writers } | { state: "hidden" } | { state: "failed"; at: number };
const RETRY_MS = 60_000;
const writersRead = new Map<string, WritersRead>();
const listeners = new Set<() => void>();
let rev = 0;
const bump = () => { rev++; listeners.forEach((f) => f()); };
type Requesting = { request<T>(path: string, init?: RequestInit): Promise<T> };

/** What the hub's list answered: each writer by its `via`, with its name and kind (anything else is left out). */
export function writersFrom(body: unknown): Map<string, Writer> {
  const out = new Map<string, Writer>();
  const list = body && typeof body === "object" && Array.isArray((body as { writers?: unknown }).writers) ? (body as { writers: unknown[] }).writers : [];
  for (const w of list.slice(0, 500)) {
    if (!w || typeof w !== "object") continue;
    const { via, name, kind } = w as Record<string, unknown>;
    if (typeof via !== "string" || !via) continue;
    out.set(via, { name: typeof name === "string" && name.length <= 80 && !/[\u0000-\u001f]/.test(name) ? name : null,
      kind: kind === "app" || kind === "agent" || kind === "person" || kind === "service" ? kind : null });
  }
  return out;
}

const askWriters = (rec: VaultRecord) => (clientFor(rec) as unknown as Requesting).request<unknown>("/api/writers", { cache: "no-store" });

function readWriters(rec: VaultRecord): Writers | undefined {
  const was = writersRead.get(rec.key);
  if (was?.state === "read") return was.writers;
  if (was && (was.state !== "failed" || Date.now() - was.at < RETRY_MS)) return undefined;
  writersRead.set(rec.key, { state: "reading" });
  void askWriters(rec).then(
    (body) => { writersRead.set(rec.key, { state: "read", writers: writersFrom(body) }); bump(); },
    (e: unknown) => {
      // no such list on this hub (core 0.8, 0.9.0-pre.2): the rule alone, for this session
      const status = (e as { status?: number })?.status, said = String((e as Error)?.message ?? e);
      if (status === 404 || status === 405 || /\b40[45]\b|not.?found/i.test(said)) { writersRead.set(rec.key, { state: "read", writers: null }); bump(); }
      else if (status === 403 || /\b403\b/.test(said)) { writersRead.set(rec.key, { state: "hidden" }); bump(); }
      // anything else (the network): asked again in a minute, not on every draw
      else writersRead.set(rec.key, { state: "failed", at: Date.now() });
    });
  return undefined;
}

/** A New place on the bar: the applet, where it is, and who made it (the writer's name the hub gives, when it does). */
export type NewPlace = Found & { place: Place; who: string | null; at: string | null };

/** The applets the person's AI made that they haven't answered, the newest first (at most MAX_NEW). While a vault's
 *  writers are being read, its applets wait: a writer that turns out to be a person's is never shown as New first. */
export function newPlaces(list: readonly VaultRecord[] = listVaults()): NewPlace[] {
  // what a new person sees has nothing of the person's own made by their AI on the bar (and nothing to answer)
  if (newPersonView()) return [];
  const answered = settingsNow().notNew ?? [];
  const pinned = barNow().pins;
  const out: NewPlace[] = [];
  for (const rec of list) {
    if (!isMine(rec)) continue;
    const read = appletsNow(rec.key);
    if (read?.state !== "ok") continue;
    const self = rec.clientId ?? null, account = userOf(rec.accessToken);
    const candidates = read.found.entries.filter((e) => !officialCopyOf(e.manifest.id) && !appsOwn(e.path) && maybeOwnAi(e.made, self, account)
      && !pinned.some((p) => p.vault === rec.key && p.noteId === e.noteId)
      // an answer names the vault as the device that gave it did: the same vault here, however many of that name
      && !answered.some((a) => a.applet === e.noteId && vaultFor(a, list)?.key === rec.key));
    if (!candidates.length) continue;
    const writers = readWriters(rec);
    if (writers === undefined) continue;
    for (const e of candidates) {
      if (!madeByOwnAi(e.made, self, account, writers)) continue;
      out.push({ vault: rec.key, noteId: e.noteId, name: e.manifest.name, glyph: e.manifest.glyph, href: `/v/${encodeURIComponent(rec.key)}/a/${encodeURIComponent(e.noteId)}`,
        place: placeFor(rec, e.noteId, list), who: (e.made?.via && writers?.get(e.made.via)?.name) || null, at: e.made?.at ?? null });
    }
  }
  return out.sort((a, b) => (b.at ?? "").localeCompare(a.at ?? "")).slice(0, MAX_NEW);
}

/** Pin it: the bar keeps it, and pinning answers it (homeSettings.ts pinApplet), so unpinning later doesn't bring New
 *  back. */
export const pinNew = (vault: string, noteId: string) => pinApplet(vault, noteId, true);
/** Not now: off the bar, on every device; it stays in Vault › Applets and the list. */
export const notNow = (vault: string, noteId: string) => answerNew(vault, noteId);

/** Who made it, in a line: "Claude made this", or "Your AI made this". */
export const madeLine = (p: Pick<NewPlace, "who">) => `${p.who ?? "Your AI"} made this`;

/** Told when the New places may have changed: the settings, a vault's applets, or a vault's writers read. */
export function subscribeNewPlaces(f: () => void): () => void {
  listeners.add(f);
  const offs = [subscribeSettings(f), subscribeApplets(f)];
  return () => { listeners.delete(f); offs.forEach((o) => o()); };
}
let shown: { key: string; places: NewPlace[] } = { key: "", places: [] };
/** The New places, read again when the settings, the applets or a vault's writers change. */
export function useNewPlaces(): NewPlace[] {
  return useSyncExternalStore(subscribeNewPlaces, () => {
    const places = newPlaces();
    const key = `${rev}|${places.map((p) => `${p.vault} ${p.noteId} ${p.name} ${p.glyph} ${p.who ?? ""}`).join("|")}`;
    if (key !== shown.key) shown = { key, places };
    return shown.places;
  });
}

// ── Connect, at the top of Vault (T-476, 11-30): Connect left the bar; one line at the top of Vault says to connect an
// AI until one has written in the home vault (its writers, read above, name one that is no person's and not Parachute),
// or the person hides the line on this device. A hub without the list of writers can't say: the line shows until hidden.

const AI_LINE_KEY = "parachute.vault.connect-line.v1";
const lineHiddenFor = (vault: string) => { try { return (JSON.parse(localStorage.getItem(AI_LINE_KEY) ?? "[]") as unknown[]).includes(vault); } catch { return false; } };
/** Hide the Connect line in this vault's Vault, on this device. */
export function hideConnectLine(vault: string) {
  try { const was = JSON.parse(localStorage.getItem(AI_LINE_KEY) ?? "[]") as unknown; localStorage.setItem(AI_LINE_KEY, JSON.stringify([...(Array.isArray(was) ? was : []), vault].slice(-20))); } catch { /* this session */ }
  bump();
}
/** Has an AI written in this vault, as its writers say: true, false, or undefined while they are read (or can't be). */
export function aiWrote(writers: Writers | undefined): boolean | undefined {
  if (writers === undefined) return undefined;
  if (writers === null) return false;
  return [...writers.values()].some((w) => (w.kind === "app" || w.kind === "agent") && !/^parachute\b/i.test(w.name ?? ""));
}
/** Ask again whether an AI has written here, when the line shows (the person's own vault, not hidden) and the writers
 *  as read say none has (and the hub lists them): what was read stands meanwhile, so the line doesn't blink. */
const rereading = new Set<string>();
function writersAgain(rec: VaultRecord) {
  if (!isMine(rec) || lineHiddenFor(rec.key)) return;
  const was = writersRead.get(rec.key);
  if (was?.state !== "read" || !was.writers || aiWrote(was.writers) !== false || rereading.has(rec.key)) return;
  rereading.add(rec.key);
  void askWriters(rec).then((body) => { writersRead.set(rec.key, { state: "read", writers: writersFrom(body) }); bump(); }, () => { /* what was read stands */ })
    .finally(() => rereading.delete(rec.key));
}
/** While the line shows, it is asked again at the two moments an AI may have just written (T-476 walk: it stayed after
 *  the AI wrote, until a reload): the person coming back to the app (from their AI, where they connected it), and a
 *  read of the vault whose answer changed (notes arriving). Never on a timer. */
function watchForAi(rec: VaultRecord | null, f: () => void): () => void {
  const off = subscribeNewPlaces(f);
  if (!rec || typeof document === "undefined") return off;
  const back = () => { if (document.visibilityState !== "hidden") writersAgain(rec); };
  document.addEventListener("visibilitychange", back);
  addEventListener("focus", back);
  const offFresh = onFresh((vault) => { if (vault === rec.key) writersAgain(rec); });
  return () => { off(); offFresh(); document.removeEventListener("visibilitychange", back); removeEventListener("focus", back); };
}
/** Whether the Connect line shows at the top of Vault in this vault: never while its writers are being read. */
export function useConnectLine(rec: VaultRecord | null): boolean {
  const subscribe = useCallback((f: () => void) => watchForAi(rec, f), [rec?.key]); // eslint-disable-line react-hooks/exhaustive-deps
  return useSyncExternalStore(subscribe, () => {
    if (!rec || !isMine(rec) || lineHiddenFor(rec.key)) return false;
    return aiWrote(readWriters(rec)) === false;
  });
}
