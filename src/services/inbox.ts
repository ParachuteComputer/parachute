// The shell's inbox (T-668 1.5; plan §3, §6.4, §6.5): this person's `parachute/notification` records, across every vault
// this device holds, watched live (one subscription per vault, no polling). The bar's bell counts what is unread and
// due; its sheet lists them (InboxSheet.tsx); a tap opens the target and sets `read_at`. On the desktop app a new one
// raises a native toast while the app runs (src-tauri/src/toast.rs), closed when `read_at` lands from any device. The
// desktop never registers with a hub for these: the live feed is the whole of it while it runs (§6.4).
//
// What a record says is untrusted: its title and body are the writer's words, shown as plain text under the frame line,
// which is the shell's own (`<source> · <vault>`, from the signed write stamp, never a field the writer sets), so no
// sender can pass for another or for Parachute (§3.3). The source label is the hub's rule (core push-deliver.ts
// `sourceLabel`), so a mute names the source the hub matches.
//
// Core's type (packages/vault/core/src/builtin-types.ts): fields title, target, priority, group, deliver_at, expires_at,
// read_at and for (written by the engine from the caller's sign-in: the person it is for). Only `read_at` may change
// after create, and only the person it is for sets it.
import { useSyncExternalStore } from "react";
import { clientFor, withCurrentToken } from "../vault/client";
import { findVault, listVaults, originOf, subscribeVaults, vaultUrlOf, type VaultRecord } from "../vault/store";
import { userOf } from "./signals";
import { isMine } from "../vault/whose";
import { noteHref } from "../vault/notes";

export const NOTIFICATION_TYPE = "parachute/notification";
export const PRIORITIES = ["low", "normal", "high"] as const;
export type Priority = (typeof PRIORITIES)[number];

/** One notification as the shell holds it. `key` is `<vault key> <record id>`. */
export type Notice = {
  key: string; vaultKey: string; vault: string; id: string;
  /** The frame's source: who wrote it, from the write stamp (`sourceLabel`). */
  source: string;
  title: string; body: string; target: string | null; priority: Priority; group: string | null;
  createdAt: string; deliverAt: string; readAt: string | null;
};

const enc = new TextEncoder();
/** The longest prefix of `s` that fits `max` UTF-8 bytes, cut between characters (core push-crypto.ts `cutUtf8`). */
export function cutUtf8(s: string, max: number): string {
  if (enc.encode(s).length <= max) return s;
  let out = "", used = 0;
  for (const ch of s) { const n = enc.encode(ch).length; if (used + n > max) break; out += ch; used += n; }
  return out;
}

/** Who a notification is from, as the hub names it in a push and matches a mute (core push-deliver.ts `sourceLabel`):
 *  a key's own name; "An app" when the stamp names no key; a key calling itself Parachute (or "You", or "An app") is
 *  `an app calling itself "…"`. One plain line, whatever the stamp holds. (The hub also says "You" for the person's own app's key, which needs its key table; the
 *  app shows that key's name.) */
export function sourceLabel(via: string | null | undefined): string {
  const v = typeof via === "string" ? via.trim() : "";
  if (!v.startsWith("key:") || v.length <= 4) return "An app";
  // (a hub's key names are plain letters already, so this changes none it matches a mute by)
  const name = plainLine(v.slice(4), Infinity);
  if (!name) return "An app";
  const label = cutUtf8(name, 80);
  const squashed = label.normalize("NFKC").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (squashed.startsWith("parachute") || squashed === "you" || squashed === "anapp") return `an app calling itself "${cutUtf8(name, 70)}"`;
  return label;
}

/** Plain words for one line: no control or invisible format character (a bidi override, a zero-width one), runs of
 *  space as one, at most `max` characters, cut between characters. */
export function plainLine(s: unknown, max: number): string {
  if (typeof s !== "string") return "";
  const flat = s.replace(/[\p{Cf}\p{Cs}]/gu, "").replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ").trim();
  const chars = Array.from(flat);
  return chars.length <= max ? flat : `${chars.slice(0, max - 1).join("")}…`;
}

const plain = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const strs = (x: unknown): string[] => (Array.isArray(x) ? x.filter((t): t is string => typeof t === "string") : []);
const date = (x: unknown): string | null => (typeof x === "string" && !Number.isNaN(Date.parse(x)) ? new Date(Date.parse(x)).toISOString() : null);

/** A row of a vault (a REST or live answer, note or record words) as a notification for `me`, or null: not of the type,
 *  not for this person (others in a shared vault may read theirs), or without a title. */
export function noticeOf(row: unknown, v: { key: string; vault: string }, me: string | null): Notice | null {
  if (!plain(row) || typeof row.id !== "string" || !me) return null;
  if (![...strs(row.types), ...strs(row.tags)].includes(NOTIFICATION_TYPE)) return null;
  const f = plain(row.fields) ? row.fields : plain(row.metadata) ? row.metadata : {};
  if (f.for !== me) return null;
  const title = plainLine(f.title, 80);
  if (!title) return null;
  // the stamp's via (the key that wrote it); the engine also files it under Notifications/<for>/<via>/
  const via = typeof row.createdVia === "string" ? row.createdVia : typeof row.path === "string" ? row.path.split("/")[2] ?? null : null;
  const createdAt = date(row.createdAt) ?? new Date(0).toISOString();
  const target = typeof f.target === "string" && f.target.trim() ? f.target.trim().slice(0, 500) : null;
  return {
    key: `${v.key} ${row.id}`, vaultKey: v.key, vault: v.vault, id: row.id, source: sourceLabel(via), title,
    body: plainLine(row.content, 200), target,
    priority: (PRIORITIES as readonly unknown[]).includes(f.priority) ? (f.priority as Priority) : "normal",
    group: typeof f.group === "string" && f.group ? plainLine(f.group, 64) : null,
    createdAt, deliverAt: date(f.deliver_at) ?? createdAt, readAt: date(f.read_at),
  };
}

/** The frame line, the shell's own: who it is from and in which vault. */
export const frameLine = (n: Pick<Notice, "source" | "vault">) => `${n.source} · ${n.vault}`;

export type InboxEvent = { kind: "new"; notice: Notice } | { kind: "gone"; key: string };

/**
 * What the shell holds of each vault's notifications, and what changed: `new` for one that arrives (or comes due)
 * while the feed runs, unread and not `low`; `gone` when one that was told is read (on any device) or removed. A
 * vault's first answer (and a reconnect's) is the inbox as it is: listed, never told. Pure; `now` for tests.
 */
export class InboxBook {
  private vaults = new Map<string, Map<string, Notice>>();
  private ready = new Set<string>();
  private told = new Set<string>();
  private listeners = new Set<() => void>();
  private events = new Set<(e: InboxEvent) => void>();
  private dueChecked: number;
  version = 0;

  constructor(private now: () => number = Date.now) { this.dueChecked = now(); }

  subscribe(f: () => void): () => void { this.listeners.add(f); return () => { this.listeners.delete(f); }; }
  onEvent(f: (e: InboxEvent) => void): () => void { this.events.add(f); return () => { this.events.delete(f); }; }
  private emit(e: InboxEvent) { for (const f of [...this.events]) { try { f(e); } catch { /* the listener's trouble is its own */ } } }
  private changed() { this.version++; for (const f of [...this.listeners]) f(); }
  private due = (n: Notice, at = this.now()) => !n.readAt && Date.parse(n.deliverAt) <= at;
  private tell(n: Notice) {
    if (this.told.has(n.key) || n.priority === "low" || !this.due(n)) return;
    this.told.add(n.key);
    this.emit({ kind: "new", notice: n });
  }
  private goneIf(prev: Notice | undefined, next: Notice | undefined) {
    if (!prev || (next && !next.readAt)) return;
    if (this.told.delete(prev.key) || !prev.readAt) this.emit({ kind: "gone", key: prev.key });
  }

  /** A vault's whole list (its first answer, or after a reconnect). */
  snapshot(vaultKey: string, notices: readonly Notice[]) {
    const before = this.vaults.get(vaultKey) ?? new Map<string, Notice>();
    const now = new Map(notices.map((n) => [n.id, n]));
    for (const [id, prev] of before) this.goneIf(prev, now.get(id));
    // a reconnect's answer may carry one that came while the line was down: listed, and seen as told
    for (const n of notices) if (!before.has(n.id) && this.due(n)) this.told.add(n.key);
    this.vaults.set(vaultKey, now);
    this.ready.add(vaultKey);
    this.changed();
  }
  upsert(vaultKey: string, n: Notice) {
    const m = this.vaults.get(vaultKey) ?? new Map<string, Notice>();
    const prev = m.get(n.id);
    m.set(n.id, n);
    this.vaults.set(vaultKey, m);
    this.goneIf(prev, n);
    if (!prev && this.ready.has(vaultKey)) this.tell(n);
    this.changed();
  }
  remove(vaultKey: string, id: string) {
    const m = this.vaults.get(vaultKey), prev = m?.get(id);
    if (!m || !prev) return;
    m.delete(id);
    if (this.told.delete(prev.key) || !prev.readAt) this.emit({ kind: "gone", key: prev.key });
    this.changed();
  }
  /** A vault no longer held (signed out, removed): its notifications go. */
  drop(vaultKey: string) {
    const m = this.vaults.get(vaultKey);
    if (!m) return;
    for (const n of m.values()) this.remove(vaultKey, n.id);
    this.vaults.delete(vaultKey);
    this.ready.delete(vaultKey);
    this.changed();
  }
  /** Read here, before the vault says so (the write is on its way): it leaves the list at once. */
  readHere(key: string, at: string) {
    const n = this.get(key);
    if (!n || n.readAt) return;
    this.upsert(n.vaultKey, { ...n, readAt: at });
  }
  /** One that came due since the last look (a reminder's `deliver_at`): told now. */
  tick() {
    const at = this.now();
    for (const m of this.vaults.values()) for (const n of m.values()) {
      const d = Date.parse(n.deliverAt);
      if (d > this.dueChecked && d <= at && this.ready.has(n.vaultKey)) this.tell(n);
    }
    this.dueChecked = at;
    this.changed();
  }
  /** When the next one comes due, if any is waiting. */
  nextDue(): number | null {
    const at = this.now();
    let next: number | null = null;
    for (const m of this.vaults.values()) for (const n of m.values()) {
      const d = Date.parse(n.deliverAt);
      if (!n.readAt && d > at && (next === null || d < next)) next = d;
    }
    return next;
  }
  get(key: string): Notice | undefined {
    const [vaultKey, id] = key.split(" ");
    return this.vaults.get(vaultKey)?.get(id);
  }
  /** Unread and due, newest first. */
  unread(): Notice[] {
    const at = this.now();
    return [...this.vaults.values()].flatMap((m) => [...m.values()]).filter((n) => this.due(n, at))
      .sort((a, b) => b.deliverAt.localeCompare(a.deliverAt) || b.id.localeCompare(a.id));
  }
}

// ── the shell's one inbox ──

export const book = new InboxBook();

/** The unread notifications, live (the bell and its sheet). */
export function useInbox(): Notice[] {
  useSyncExternalStore((cb) => book.subscribe(cb), () => book.version);
  return book.unread();
}

/** Each vault's live watch, keyed by its sign-in (another sign-in watches again). */
const watches = new Map<string, { at: string; stop: () => void }>();

function watch(rec: VaultRecord): (() => void) | null {
  const me = userOf(rec.accessToken);
  if (!me) return null;
  const v = { key: rec.key, vault: rec.vault };
  const of = (row: unknown) => noticeOf(row, v, me);
  try {
    return clientFor(rec).subscribe({ tag: NOTIFICATION_TYPE, includeContent: true }, {
      onSnapshot: (rows) => book.snapshot(rec.key, rows.map(of).filter((n): n is Notice => n !== null)),
      onUpsert: (row) => {
        const n = of(row);
        // no longer one of this person's (it can't be: the type and `for` are fixed at create): treated as gone
        if (n) book.upsert(rec.key, n); else if (row && typeof (row as { id?: unknown }).id === "string") book.remove(rec.key, (row as { id: string }).id);
      },
      onRemove: (id) => book.remove(rec.key, id),
    });
  } catch { return null; }
}

/** Watch every vault this device holds; follow the list as vaults come and go. */
function follow() {
  const recs = listVaults().filter((r) => !!r.accessToken);
  const want = new Map(recs.map((r) => [r.key, r]));
  for (const [k, w] of watches) if (!want.has(k)) { w.stop(); watches.delete(k); book.drop(k); }
  for (const [k, r] of want) {
    const at = `${r.issuer} ${r.vault} ${r.url ?? ""} ${userOf(r.accessToken) ?? ""}`;
    const w = watches.get(k);
    if (w?.at === at) continue;
    w?.stop();
    const stop = watch(r);
    if (stop) watches.set(k, { at, stop }); else watches.delete(k);
  }
}

let due: ReturnType<typeof setTimeout> | null = null;
/** One timer, for the next reminder that comes due (`deliver_at`): never a poll. */
function armDue() {
  if (due) { clearTimeout(due); due = null; }
  const next = book.nextDue();
  if (next === null) return;
  due = setTimeout(() => { due = null; book.tick(); armDue(); }, Math.min(Math.max(next - Date.now(), 0) + 50, 2 ** 31 - 1));
}

let running = false;
/** Start once, in the shell (App.tsx). Answers how to stop. */
export function startInbox(): () => void {
  if (running) return () => {};
  running = true;
  follow();
  void learnMutes();
  let lastNext: number | null = null;
  const offs = [subscribeVaults(follow), book.subscribe(() => { const n = book.nextDue(); if (n !== lastNext) { lastNext = n; armDue(); } })];
  return () => {
    running = false;
    offs.forEach((f) => f());
    if (due) clearTimeout(due);
    for (const w of watches.values()) w.stop();
    watches.clear();
  };
}

// ── what a tap does ──

/** Where a tap on one goes: its target record, at the record's own address in the app (an id or a path: the frame's
 *  note view finds either; app.open and a typed link name a record the same way). Null when it names none: the inbox
 *  is where it is read. */
export const openHrefOf = (n: Pick<Notice, "vaultKey" | "target">): string | null => (n.target ? noteHref(n.vaultKey, n.target) : null);

/** Set `read_at` on one: only that field, as the person it is for (the vault refuses anything else in the change). */
export async function markRead(n: Notice, f: typeof fetch = fetch): Promise<boolean> {
  const rec = findVault(n.vaultKey);
  if (!rec) return false;
  const at = new Date().toISOString();
  book.readHere(n.key, at);
  const res = await withCurrentToken(rec.key, f)(`${vaultUrlOf(rec).replace(/\/+$/, "")}/api/notes/${encodeURIComponent(n.id)}`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${findVault(rec.key)?.accessToken ?? rec.accessToken}`, "content-type": "application/json" },
    body: JSON.stringify({ metadata: { read_at: at }, force: true }),
  }).catch(() => null);
  return !!res?.ok;
}

/** Mark every unread one read. How many the vaults took. */
export async function markAllRead(f: typeof fetch = fetch): Promise<number> {
  const all = book.unread();
  const done = await Promise.all(all.map((n) => markRead(n, f)));
  return done.filter(Boolean).length;
}

/** A hub's account routes, with a vault's sign-in there (as services/notify.ts asks). */
export const hubFetch = (rec: VaultRecord, path: string, init?: { method?: string; body?: unknown }, f: typeof fetch = fetch) =>
  withCurrentToken(rec.key, f)(`${originOf(rec.issuer)}${path}`, {
    method: init?.method ?? "GET", cache: "no-store",
    headers: { Authorization: `Bearer ${findVault(rec.key)?.accessToken ?? rec.accessToken}`, ...(init?.body !== undefined ? { "content-type": "application/json" } : {}) },
    ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });

/** What muting came to: done; refused because only Parachute's own app may (the sign-in this device holds there isn't
 *  the app's own: `shell_required`); refused for another reason; or the hub couldn't be reached. */
export type MuteOutcome = { status: "muted" | "unmuted" | "app_only" | "refused" | "unreachable"; reason?: string };

/** `PUT` or `DELETE /account/push/mutes {vault, source}` at the vault's hub ('' source: the whole vault). */
export async function setMute(rec: VaultRecord, vault: string, source: string, on: boolean, f: typeof fetch = fetch): Promise<MuteOutcome> {
  const res = await hubFetch(rec, "/account/push/mutes", { method: on ? "PUT" : "DELETE", body: { vault, source } }, f).catch(() => null);
  if (!res) return { status: "unreachable" };
  if (res.ok) return { status: on ? "muted" : "unmuted" };
  const b = (await res.json().catch(() => null)) as { error?: unknown; message?: unknown } | null;
  if (b?.error === "shell_required") return { status: "app_only" };
  return { status: res.status >= 500 ? "unreachable" : "refused", reason: plainLine(b?.message ?? b?.error, 160) || `(${res.status})` };
}

/** Mute where this one came from: its source, in its vault. Still written and listed; no push, and no toast here. */
export async function muteSource(n: Notice, f: typeof fetch = fetch): Promise<MuteOutcome> {
  const rec = findVault(n.vaultKey);
  if (!rec) return { status: "refused", reason: "This device no longer holds that vault." };
  const out = await setMute(rec, n.vault, n.source, true, f);
  if (out.status === "muted") mutedHere.add(muteKey(rec, n.vault, n.source));
  return out;
}
/** Unmute (Settings): the hub's row goes, and this device's. */
export async function unmute(rec: VaultRecord, m: Mute, f: typeof fetch = fetch): Promise<MuteOutcome> {
  const out = await setMute(rec, m.vault, m.source, false, f);
  if (out.status === "unmuted") mutedHere.delete(muteKey(rec, m.vault, m.source));
  return out;
}

/** What this device knows is muted, per hub, vault and source ('' source: the whole vault): a toast is never raised
 *  for one (a hub's mute stops its pushes; the desktop's toasts come from the live feed, so they obey it here). */
export const mutedHere = new Set<string>();
/** The mutes a hub holds for this person (`GET /account/push/mutes`): each as a row Settings lists. Null when it couldn't
 *  say (an older hub, no answer). */
export type Mute = { vault: string; source: string; created_at?: number };
export async function readMutes(rec: VaultRecord, f: typeof fetch = fetch): Promise<Mute[] | null> {
  const res = await hubFetch(rec, "/account/push/mutes", undefined, f).catch(() => null);
  if (!res?.ok) return null;
  const b = (await res.json().catch(() => null)) as { mutes?: unknown } | null;
  if (!Array.isArray(b?.mutes)) return null;
  return b.mutes.filter((m): m is Mute => plain(m) && typeof m.vault === "string" && typeof m.source === "string")
    .map((m) => ({ vault: m.vault, source: m.source, ...(typeof m.created_at === "number" ? { created_at: m.created_at } : {}) }));
}
/** Learn each hub's mutes (one ask per hub of the person's own vaults), so toasts here obey them. */
export async function learnMutes(f: typeof fetch = fetch): Promise<void> {
  const seen = new Set<string>();
  for (const rec of listVaults().filter((r) => isMine(r) && !!r.accessToken)) {
    const o = originOf(rec.issuer);
    if (seen.has(o)) continue;
    seen.add(o);
    const ms = await readMutes(rec, f);
    if (!ms) continue;
    for (const k of [...mutedHere]) if (k.startsWith(`${o} `)) mutedHere.delete(k);
    for (const m of ms) mutedHere.add(muteKey(rec, m.vault, m.source));
  }
}
export const muteKey = (rec: Pick<VaultRecord, "issuer">, vault: string, source: string) => `${originOf(rec.issuer)} ${vault} ${source}`;
export function isMutedHere(n: Notice): boolean {
  const rec = findVault(n.vaultKey);
  return !!rec && (mutedHere.has(muteKey(rec, n.vault, n.source)) || mutedHere.has(muteKey(rec, n.vault, "")));
}
