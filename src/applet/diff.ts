// The review card's change (T-721): what an AI said it changed (`change_note`), and the code's line diff against the
// version this device approved. The diff is the one Conflict Compare uses (vault/diff.ts), with its counts.
import { diffLines, type DiffLine } from "../vault/diff";

export type CodeDiff = { lines: DiffLine[]; added: number; removed: number };
/** The lines that differ, with 3 unchanged ones around each change; null when the change is too big to compare here. */
export function codeDiff(before: string, after: string): CodeDiff | null {
  const lines = diffLines(before.replace(/\r\n?/g, "\n"), after.replace(/\r\n?/g, "\n"), 3);
  if (!lines) return null;
  let added = 0, removed = 0;
  for (const l of lines) { if (l.kind === "ins") added++; else if (l.kind === "del") removed++; }
  return { lines, added, removed };
}
/** "+12 / -4 lines". */
export const diffSummary = (d: Pick<CodeDiff, "added" | "removed">) => `+${d.added} / -${d.removed} line${d.added + d.removed === 1 ? "" : "s"}`;

/** How long a change note may be on the card. */
export const CHANGE_NOTE_MAX = 400;
/** The note an AI leaves on an applet it changed (`fields.change_note`, a plain string at the record's top level, out
 *  of every hash, so writing it never makes the card ask for more), as the card shows it: control characters out, runs
 *  of blank space one space, cut at CHANGE_NOTE_MAX. Also read inside `fields.applet`, where an older guide put it
 *  (contract 2 refuses a key it doesn't know there, so such an applet won't open; the card still says what it was told).
 *  Null when there is none. */
export function changeNoteOf(fields: unknown): string | null {
  if (!fields || typeof fields !== "object") return null;
  const f = fields as { change_note?: unknown; applet?: { change_note?: unknown } };
  const raw = typeof f.change_note === "string" ? f.change_note : typeof f.applet?.change_note === "string" ? f.applet.change_note : null;
  if (raw === null) return null;
  // eslint-disable-next-line no-control-regex
  const s = raw.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, " ").replace(/\s+/g, " ").trim();
  if (!s) return null;
  const chars = [...s];
  return chars.length > CHANGE_NOTE_MAX ? `${chars.slice(0, CHANGE_NOTE_MAX - 1).join("").trimEnd()}…` : s;
}
