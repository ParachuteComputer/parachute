// Native toasts on the desktop while the app runs (T-668 1.5, plan §6.4): a vault notification that arrives on the live
// feed (services/inbox.ts) for this person raises one through the desktop's notification service (Linux:
// org.freedesktop.Notifications over D-Bus, src-tauri/src/toast.rs), and it is closed when `read_at` lands from any
// device. Rust shapes what it says from this device's `detail` (none, sender, preview); a click brings the window
// forward and hands back the toast's id, and the shell opens the notification's target from what it holds (never from
// anything the toast carried).
//
// Quiet when: this device's notifications are off, the source or vault is muted, it is `low` (the inbox only), or the
// target is already on screen with the window in front (the person is looking at it).
import { isDetail, type Detail } from "./senders";
import { book, isMutedHere, openHrefOf, type InboxEvent, type Notice } from "./inbox";
import { inShell } from "../vault/oauth";

/** This device's own choice for what the app shows while it runs (not Android's, which Rust keeps: push_setup). */
export type DeviceNotify = { on: boolean; detail: Detail };
const KEY = "parachute.notify.device.v1";
const DEFAULT: DeviceNotify = { on: true, detail: "sender" };
const listeners = new Set<() => void>();
let cached: DeviceNotify | null = null;

export function deviceNotify(): DeviceNotify {
  if (cached) return cached;
  let x: Partial<DeviceNotify> = {};
  try { x = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? "{}") as Partial<DeviceNotify>; } catch { /* the default */ }
  cached = { on: typeof x.on === "boolean" ? x.on : DEFAULT.on, detail: isDetail(x.detail) ? x.detail : DEFAULT.detail };
  return cached;
}
export function setDeviceNotify(change: Partial<DeviceNotify>) {
  cached = { ...deviceNotify(), ...change };
  try { globalThis.localStorage?.setItem(KEY, JSON.stringify(cached)); } catch { /* this session only */ }
  listeners.forEach((f) => f());
}
export const onDeviceNotify = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

/** The toast's id at Rust: short and opaque (never words), one per notification. */
export async function toastId(key: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`parachute-toast|${key}`)));
  return btoa(String.fromCharCode(...d.slice(0, 12))).replace(/\+/g, "-").replace(/\//g, "_");
}

/** Is the target already in front: the window has focus and shows its address? */
export function inFront(n: Notice, where: { href: string; focused: boolean; visible: boolean }): boolean {
  const href = openHrefOf(n);
  if (!href || !where.focused || !where.visible) return false;
  return where.href === href;
}

/** Should this device raise a toast for it? Pure. */
export function shouldToast(n: Notice, d: DeviceNotify, muted: boolean, front: boolean): boolean {
  return d.on && !muted && !front && n.priority !== "low" && !n.readAt;
}

type Invoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
const tauri: Invoke = async (cmd, args) => (await import("@tauri-apps/api/core")).invoke(cmd, args);

/** Is there a desktop notification service to show toasts on (Rust: Linux with a session bus)? Asked once. */
let available: Promise<boolean> | null = null;
export function toastsAvailable(invoke: Invoke = tauri): Promise<boolean> {
  if (!inShell()) return Promise.resolve(false);
  // an ask that failed (an older shell without the command) is asked again next time
  return (available ??= invoke<boolean>("toast_available").then((x) => x === true, () => { available = null; return false; }));
}

/** What a Send test on this device came to (the same three words a sender's test says). */
export type LocalTest = { status: "sent" | "refused" | "unreachable"; reason?: string };
/** Send test on the desktop: a toast raised here, now, as this device's detail shapes it. */
export async function testToast(invoke: Invoke = tauri): Promise<LocalTest> {
  if (!(await toastsAvailable(invoke))) return { status: "unreachable", reason: "nothing on this device shows notifications" };
  if (!deviceNotify().on) return { status: "refused", reason: "notifications are off on this device" };
  return invoke<{ shown: boolean; reason?: string }>("toast_show", {
    toast: { id: "test", source: "Parachute", vault: "test", title: "A test from this device", body: "If you can read this, notifications reach you here.", detail: deviceNotify().detail },
  }).then((r) => (r?.shown ? { status: "sent" as const } : { status: "refused" as const, ...(r?.reason ? { reason: r.reason } : {}) }),
    (e: unknown) => ({ status: "unreachable" as const, reason: String(e instanceof Error ? e.message : e) }));
}

/** Follow the inbox and raise and close toasts (App.tsx, the desktop app only). `open`: go to an address in the app.
 *  Answers how to stop. */
export function startToasts(open: (href: string | null, n: Notice) => void, invoke: Invoke = tauri): () => void {
  let stopped = false;
  const ids = new Map<string, string>(); // toast id → notice key
  // in order per notice: a read that lands moments after its notice closes the toast the notice raised.
  // One chain per notice, so a toast_show or toast_close that never answers holds up only that notice.
  const chains = new Map<string, Promise<void>>();
  const step = async (e: InboxEvent): Promise<void> => {
    if (stopped || !(await toastsAvailable(invoke))) return;
    if (e.kind === "gone") {
      const id = await toastId(e.key);
      ids.delete(id);
      await invoke("toast_close", { id }).catch(() => {});
      return;
    }
    const n = e.notice;
    const front = inFront(n, { href: `${location.pathname}${location.search}`, focused: document.hasFocus(), visible: document.visibilityState === "visible" });
    if (!shouldToast(n, deviceNotify(), isMutedHere(n), front)) return;
    const id = await toastId(n.key);
    ids.set(id, n.key);
    await invoke("toast_show", { toast: { id, source: n.source, vault: n.vault, title: n.title, body: n.body, detail: deviceNotify().detail } }).catch(() => {});
  };
  const off = book.onEvent((e: InboxEvent) => {
    const key = e.kind === "gone" ? e.key : e.notice.key;
    const next = (chains.get(key) ?? Promise.resolve()).then(() => step(e)).catch(() => {});
    chains.set(key, next);
    void next.then(() => { if (chains.get(key) === next) chains.delete(key); });
  });
  // a click on one: Rust brought the window forward and says which
  let unlisten: (() => void) | null = null;
  void import("@tauri-apps/api/event").then(({ listen }) => listen<{ id?: unknown }>("toast-open", (ev) => {
    const id = typeof ev.payload?.id === "string" ? ev.payload.id : null;
    const key = id ? ids.get(id) : undefined;
    const n = key ? book.get(key) : undefined;
    if (n) open(openHrefOf(n), n);
  })).then((u) => { if (stopped) u(); else unlisten = u; }, () => {});
  return () => { stopped = true; off(); unlisten?.(); };
}
