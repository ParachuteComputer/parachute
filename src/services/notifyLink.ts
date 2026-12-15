// The one launch object (T-668 1.5, plan §6.5): `{room?, event?, record?, thread?, at?}`, what an applet hears as its
// launch (`onLaunch`), whether it came from a notification's tap, a typed link or another applet's `app.open`. Rooms
// keeps `room` and `event`; a door's push fills `thread` and `at` (where in the thread); a vault's notification fills
// `record` (and may say `at`). One validator, `launchWord`, for every way in: a launch is untrusted input.
//
// The link a notification opens (src-tauri gen/android MessageNotices.kt): parachute://notify?subject=<the applet's
// address in the app>&room=<room id>&event=<event id>, or for a door's push &thread=<thread>&at=<where in it>. The
// applet's screen hands the slots to the applet as its launch, and the applet opens there. Pure; only the app's own
// applet addresses pass.

/** An applet's address in the app, read back exactly as written (as applet/modules/app.ts `appHref`, kept here so the
 *  link handler at the root imports nothing of the applet runtime). */
function appletHref(href: string): boolean {
  if (!/^\/v\/[^/?#\\]+\/a\/[^/?#\\]+$/.test(href) || /[\u0000-\u0020\u007f]/.test(href)) return false;
  try { return new URL(href, "http://app.invalid").pathname === href; } catch { return false; }
}

const ROOM = /^[A-Za-z0-9_-]{1,64}$/;
const EVENT = /^[0-9a-f]{64}$/;

/** The app path for a notification's link, or null when it isn't one. */
export function notifyPath(raw: string): string | null {
  const m = typeof raw === "string" && raw.length <= 2000 ? raw.match(/^parachute:\/\/notify\/?\?([^#]*)$/i) : null;
  if (!m) return null;
  const q = new URLSearchParams(m[1]);
  const subject = q.get("subject") ?? "", room = q.get("room") ?? "", event = q.get("event") ?? "";
  if (!appletHref(subject)) return "/";
  const at = new URLSearchParams();
  if (ROOM.test(room)) at.set("room", room);
  if (EVENT.test(event)) at.set("event", event);
  // a door's push (payload v2): the thread it is in, and where in it (`at`); a vault's notification: its record. Plain
  // words the applet reads. (A build of 1.3 wrote a door's place as `record`: still read as what it says.)
  for (const slot of ["thread", "at", "record"] as const) { const v = q.get(slot); if (v !== null && launchWord(slot, v)) at.set(slot, v); }
  const query = at.toString();
  return query ? `${subject}?${query}` : subject;
}

/** A vault and a record in it, for an applet that reaches every vault (`app: [vaults]`): Vault opens there. */
export function vaultLaunchOf(params: URLSearchParams): { vault: string; record?: string; show?: "changes" | "sharing" | "tables" | "new" | "rules" } | null {
  const vault = params.get("vault"), record = params.get("record");
  if (!vault || vault.length > 200 || /[\u0000-\u001f]/.test(vault)) return null;
  // `show=changes`: the vault's Changes (Home's line, T-476); `show=sharing`: its Sharing (back from the hub's yes to
  // manage who reaches it); `show=rules`: a record's "Use as working rules" review panel (back from managing sign-in)
  const show = params.get("show");
  // `show=tables`: its types and tables, one step from its notes (a new vault's "Bring in what you have", Parachute
  // Cloud's import step); `show=new`: a new note there, ready to type in (Cloud's "Write a note": signInFlow startAdded)
  return { vault, ...(record && ROOM.test(record) ? { record } : {}), ...(show === "changes" || show === "sharing" || show === "tables" || show === "new" || show === "rules" ? { show } : {}) };
}

/** Where an applet is opened (its launch, `onLaunch`): a room and a message in it, the words a notification's tap
 *  carries; a record, a thread and a place in it (`at`), which another applet's `app.open({href, launch})` may name
 *  too. Each is plain text the applet reads as untrusted: it grants nothing. */
export const LAUNCH_SLOTS = ["room", "event", "record", "thread", "at"] as const;
export type Launch = Partial<Record<(typeof LAUNCH_SLOTS)[number], string>>;
/** The longest a record, a thread or a place in it may be. */
export const LAUNCH_MAX = 200;
/** Each slot's shape: a room as a notification names it, a message by its id (only with a room), and a record, a
 *  thread or a place (`at`) as plain text: 1 to LAUNCH_MAX characters, no control or invisible format character (a bidi override, a
 *  zero-width one), no line or paragraph separator, nothing half of a character. */
export function launchWord(slot: (typeof LAUNCH_SLOTS)[number], v: unknown): v is string {
  if (typeof v !== "string") return false;
  if (slot === "room") return ROOM.test(v);
  if (slot === "event") return EVENT.test(v);
  return v.length > 0 && v.length <= LAUNCH_MAX && !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(v);
}

/** What an applet is told it was opened for, from its address's query: the slots well formed (a message only in a
 *  room). A vault's address (`vault=`, vaultLaunchOf) is not this. */
export function launchOf(params: URLSearchParams): Launch | null {
  if (params.has("vault")) return null;
  const out: Launch = {};
  for (const slot of LAUNCH_SLOTS) {
    const v = params.get(slot);
    if (v !== null && launchWord(slot, v)) out[slot] = v;
  }
  if (!out.room) delete out.event;
  return Object.keys(out).length ? out : null;
}
