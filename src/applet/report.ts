// Device reports (T-721): what an applet did when it last ran on a device, kept as one record per applet in its own
// vault, `Parachute/Reports/<applet id>`, so the AI that wrote it can read whether it worked on a real screen. The
// frame says it (kits/frameKit.ts `applet-report`): it stopped (`phase`: compile, render, runtime, call), or it drew a
// moment after it started with nothing wrong. The shell checks every part of it (the frame is the applet's own code,
// so the message is untrusted), adds the code hash it loaded, and writes it, best effort:
//   - only in a vault of the person's own that this device may change and no one else shares (neither shared with them
//     nor by them, as its door says): never someone else's,
//     never one this device only reads, never for Parachute's own applets (they have no record to report beside);
//   - never while offline or while the vault can't be reached, and never through the outbox: a report that doesn't
//     land is dropped, with no line, no toast and no retry;
//   - at most one write per applet per REPORT_EVERY_MS for the same code and the same outcome, and never the same report
//     twice in a session (a render loop can't fill the vault). New code, or another outcome (it drew, then a tap made it
//     stop), always reports: that is what the AI is waiting to see.
// Nothing of the person's notes goes in it: the applet's own first error line and stack (cut short), the frame's size,
// its code hash, the time, the device's kind, and once it drew, how its screen is laid out, in numbers and yes/no
// (`layouts`, one per kind of screen, each with the code it was measured on: it scrolls sideways, its content's height, surfaces deep, a
// focal part on its first screen).
import { clientFor } from "../vault/client";
import { covers, levelIn } from "../vault/parachute";
import { isMine } from "../vault/whose";
import { sharedOn } from "../vault/newVaults";
import { unreachable } from "../vault/readCache";
import { readWords } from "../vault/words";
import { stripExt } from "./contract";
import type { VaultRecord } from "../vault/store";
import { deviceName } from "./approvalStore";

export const REPORTS_FOLDER = "Parachute/Reports/";
export const REPORT_TAG = "applet-report";
/** The message the frame posts (beside the contract's calls, which carry an id). */
export const REPORT_MESSAGE = "applet-report";
/** One write per applet at most this often for the same code. */
export const REPORT_EVERY_MS = 30_000;
export const MESSAGE_MAX = 300;
export const STACK_MAX = 1024;
export const PHASES = ["compile", "render", "runtime", "call"] as const;
export type Phase = (typeof PHASES)[number];
/** How the screen it drew is laid out: numbers and yes/no only (frameKit.ts `layoutNow`). */
export type Layout = { sideways: boolean; height: number; depth: number; focal: boolean };
export type FrameReport = { status: "ok" | "error"; phase: Phase | null; message: string | null; stack: string | null; viewport: { w: number; h: number };
  /** once it drew; null when it stopped, or from a frame before T-1256 */ layout?: Layout | null };
export type ReportTarget = { rec: VaultRecord; slug: string; codeHash: string;
  /** the applet's record id: two records with one manifest id (a copy) share the note, and it says which one ran */ record: string };

export const reportPath = (slug: string) => `${REPORTS_FOLDER}${slug}`;

const cut = (x: unknown, max: number): string | null => {
  if (typeof x !== "string") return null;
  // eslint-disable-next-line no-control-regex
  const s = x.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim();
  if (!s) return null;
  const c = [...s];
  return c.length > max ? `${c.slice(0, max - 1).join("")}…` : s;
};
const size = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? Math.max(0, Math.min(100_000, Math.round(x))) : 0);
/** The layout facts, read as untrusted: each of its kind, or none at all. */
function parseLayout(x: unknown): Layout | null {
  if (!x || typeof x !== "object") return null;
  const l = x as { sideways?: unknown; height?: unknown; depth?: unknown; focal?: unknown };
  if (typeof l.sideways !== "boolean" || typeof l.focal !== "boolean" || typeof l.height !== "number" || typeof l.depth !== "number") return null;
  return { sideways: l.sideways, height: size(l.height), depth: Math.min(20, size(l.depth)), focal: l.focal };
}

/** What the frame posted, read as untrusted: a report, or null. Every string cut to its size; nothing else kept. */
export function parseFrameReport(data: unknown): FrameReport | null {
  if (!data || typeof data !== "object") return null;
  const d = data as { uni?: unknown; type?: unknown; report?: unknown };
  if (d.uni !== 1 || d.type !== REPORT_MESSAGE || !d.report || typeof d.report !== "object") return null;
  const r = d.report as { status?: unknown; phase?: unknown; message?: unknown; stack?: unknown; viewport?: { w?: unknown; h?: unknown } };
  if (r.status !== "ok" && r.status !== "error") return null;
  const v = r.viewport && typeof r.viewport === "object" ? r.viewport : {};
  if (r.status === "ok") return { status: "ok", phase: null, message: null, stack: null, viewport: { w: size(v.w), h: size(v.h) }, layout: parseLayout((r as { layout?: unknown }).layout) };
  const phase = (PHASES as readonly unknown[]).includes(r.phase) ? r.phase as Phase : "runtime";
  return { status: "error", phase, message: cut(r.message, MESSAGE_MAX) ?? "It stopped without saying why.", stack: cut(r.stack, STACK_MAX), viewport: { w: size(v.w), h: size(v.h) } };
}

/** Whether this device writes reports into this vault: the person's own, one it may change, not shared, and reachable. */
export function reportsInto(rec: VaultRecord, online: boolean = typeof navigator === "undefined" || navigator.onLine !== false): boolean {
  return online && isMine(rec) && covers(levelIn(rec.scope, rec.vault), "write") && !sharedOn(rec.issuer).some((s) => s.name === rec.vault) && !unreachable(rec.key);
}

/** At most this many kinds of screen keep a layout in one report. */
export const LAYOUTS_MAX = 8;
/** The kind of screen a run was on: the device's kind and the frame's width, in three steps ("Android, narrow"). */
export const screenKind = (device: string, w: number) => `${device}, ${w < 640 ? "narrow" : w < 1024 ? "middle" : "wide"}`;
/** One kind of screen's layout as a report keeps it, with the code it was measured on: a flat object in a list, as a
 *  field may hold one. */
export type ScreenLayout = Layout & { screen: string; code: string };
/** The layouts a report holds, one per kind of screen (the newest of each), oldest first, at most LAYOUTS_MAX: read
 *  as untrusted, since they come back from the vault. */
function layoutsIn(x: unknown): ScreenLayout[] {
  if (!Array.isArray(x)) return [];
  const out: ScreenLayout[] = [];
  for (const v of x.slice(-LAYOUTS_MAX * 4).reverse()) {
    if (out.length >= LAYOUTS_MAX) break;
    const l = parseLayout(v), { screen, code } = (v ?? {}) as { screen?: unknown; code?: unknown };
    if (l && typeof screen === "string" && screen.length <= 80 && !out.some((o) => o.screen === screen))
      out.push({ screen, code: typeof code === "string" ? code.slice(0, 200) : "", ...l });
  }
  return out.reverse();
}

/** The fields and body a report is written with. `earlier`: the note's fields as they were, so each kind of screen
 *  keeps its layout (a phone that scrolls sideways is not hidden by a computer that doesn't, and two devices never take
 *  turns). Each says the code it was measured on; the body marks one from other code. */
export function reportRecord(t: Pick<ReportTarget, "slug" | "codeHash" | "record">, r: FrameReport, at: Date, device: string, earlier?: Record<string, unknown>): { fields: Record<string, unknown>; body: string } {
  const prior = layoutsIn(earlier?.layouts);
  // this screen's layout last (the newest); past LAYOUTS_MAX the oldest kind of screen goes
  const here = screenKind(device, r.viewport.w);
  const layouts: ScreenLayout[] = r.layout ? [...prior.filter((l) => l.screen !== here).slice(-(LAYOUTS_MAX - 1)), { screen: here, code: t.codeHash, ...r.layout }] : prior;
  const fields = { applet: t.slug, record: t.record, status: r.status, phase: r.phase, message: r.message, stack: r.stack, code_hash: t.codeHash, viewport: r.viewport, layouts, reported_at: at.toISOString(), device };
  const said = (l: ScreenLayout) => {
    const h = r.layout && l.screen === here ? r.viewport.h : 0;
    const screens = h ? Math.round((l.height / h) * 10) / 10 : 0;
    return `- Layout (${l.screen}${l.code === t.codeHash ? "" : ", other code"}): ${l.sideways ? "it scrolls sideways (it shouldn't)" : "no sideways scroll"}; ${l.height}px tall${screens ? ` (${screens} screens)` : ""}; ${l.depth === 0 ? "no surfaces" : `${l.depth} surface${l.depth === 1 ? "" : "s"} deep${l.depth > 2 ? " (two at most reads best)" : ""}`}; ${l.focal ? "a focal part on its first screen" : "no focal part on its first screen (a Lead, a Section, a StatGrid or a Figure)"}`;
  };
  const laidOut = layouts.map(said);
  const head = r.status === "ok" ? `It ran on ${device}: it drew, and nothing went wrong.` : `It stopped on ${device} (${r.phase}): ${r.message}`;
  const body = [`# ${t.slug}`, "", head, "", `- Code: \`${t.codeHash}\``, `- Screen: ${r.viewport.w}×${r.viewport.h}`, ...laidOut, `- At: ${fields.reported_at}`,
    ...(r.stack ? ["", "```", r.stack.replace(/```/g, "'''"), "```"] : []),
    "", "Written by Parachute after the applet ran. Write the fix to the applet; the next run on a device updates this note."].join("\n");
  return { fields, body };
}

type Row = { id: string; path?: string; updatedAt?: string; metadata?: Record<string, unknown> };
/** Does the record already say this (the same code, the same outcome, the same words)? Then it isn't written again: an
 *  applet opened every day that keeps working writes nothing after its first run. */
export const saysAlready = (had: Record<string, unknown> | undefined, now: Record<string, unknown>) =>
  !!had && (["applet", "record", "status", "phase", "message", "code_hash"] as const).every((k) => (had[k] ?? null) === (now[k] ?? null))
  // a kind of screen whose layout is new, or changed in what matters, is news (`now` holds the note's others as they were)
  && layoutsSay(had.layouts) === layoutsSay(now.layouts);
const layoutsSay = (x: unknown) => layoutsIn(x).map((l) => `${l.screen}=${l.code}/${layoutSays(l)}`).sort().join("|");
/** What of a layout is news: it scrolls sideways, how deep, a focal part (its height changes with every screen). */
function layoutSays(l: unknown): string {
  if (!l || typeof l !== "object") return "";
  const x = l as Partial<Layout>;
  return `${x.sideways === true}/${typeof x.depth === "number" ? x.depth : ""}/${x.focal === true}`;
}
/** Write the report: the one record at its path, changed in place, or made. Straight to the hub, never the outbox.
 *  Resolves to whether it wrote. */
export async function writeReport(rec: VaultRecord, slug: string, make: (earlier: Record<string, unknown> | undefined) => { fields: Record<string, unknown>; body: string }): Promise<boolean> {
  // a vault of theirs they share with others: its door says so (vault/words.ts); asked only when there is something to write
  if ((await readWords(rec))?.shared) return false;
  const c = clientFor(rec);
  const path = reportPath(slug);
  // (by its path: other applets' ids may begin with this one's, so enough rows to find it among them)
  const rows = await c.queryNotes({ pathPrefix: path, includeMetadata: true, limit: 50 }) as Row[];
  const was = rows.find((r) => stripExt(r.path ?? "") === path);
  const rr = make(was?.metadata);
  if (was && saysAlready(was.metadata, rr.fields)) return false;
  if (was) await c.updateNote(was.id, { content: rr.body, metadata: rr.fields, ...(was.updatedAt ? { if_updated_at: was.updatedAt } : {}) } as Parameters<typeof c.updateNote>[1]);
  else await c.createNote({ path, content: rr.body, tags: [REPORT_TAG], metadata: rr.fields } as Parameters<typeof c.createNote>[0]);
  return true;
}

/** The guard in front of the writer: which reports are written, and how often. `write` is never awaited by the caller,
 *  and its failure is swallowed here. */
export function createReporter(o: { write: (t: ReportTarget, r: FrameReport, at: Date) => Promise<unknown>; may: (rec: VaultRecord) => boolean; now?: () => number }) {
  const now = o.now ?? Date.now;
  // per applet record: the last report written, and when each outcome was last written for its code
  const last = new Map<string, { sig: string; code: string; at: Partial<Record<FrameReport["status"], number>> }>();
  return {
    /** "written" once the write was started; else why not. */
    report(t: ReportTarget, r: FrameReport): "written" | "not-here" | "same" | "too-soon" {
      if (!t.slug || !o.may(t.rec)) return "not-here";
      const key = `${t.rec.key}\u0000${t.slug}\u0000${t.record}`;
      const sig = [t.codeHash, r.status, r.phase ?? "", r.message ?? "", layoutSays(r.layout)].join("\u0000");
      const was = last.get(key), at = now();
      if (was?.sig === sig) return "same";
      const when = was && was.code === t.codeHash ? was.at : {};
      if (at - (when[r.status] ?? -Infinity) < REPORT_EVERY_MS) return "too-soon";
      last.set(key, { sig, code: t.codeHash, at: { ...when, [r.status]: at } });
      void o.write(t, r, new Date(at)).catch(() => { /* best effort: dropped */ });
      return "written";
    },
  };
}

/** This device's reporter: the applet screen hands it what each frame said. */
export const deviceReporter = createReporter({ may: (rec) => reportsInto(rec), write: (t, r, at) => writeReport(t.rec, t.slug, (earlier) => reportRecord(t, r, at, deviceName(), earlier)) });
