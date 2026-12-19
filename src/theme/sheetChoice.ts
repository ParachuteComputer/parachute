// Whether the theme's stylesheet runs on this device (Fable §3.4, T-1256 Slice 4). The same shape as the frame's choice
// (src/shell/frameChoice.ts), smaller. Pure: the store (store.ts) gathers what is known and keeps what is decided.
//
// A stylesheet runs on a device only when the person kept it there, or is previewing it there by their own tap. A note
// changed by anyone else (an AI's write, another device) never runs by itself:
//   - the note has no sheet                  the note's look, live, as before stylesheets
//   - the note's sheet is the one kept here  the note's look, live (its dials may change: "make the accent sage")
//   - it was turned off here                 the note's look, with no sheet, and nothing asked
//   - it is another, and one was kept here   the whole look kept here (dials, materials and sheet: a sheet is written
//                                            for its ground), and the line above the bar asks
//   - it is another, and none was kept here  the note's look with no sheet, and the line asks
// A sheet the check refuses (sheet.ts) can't run: nothing asks about it, and Settings says why.
// A kept sheet showing when the app stopped (it never went to the background, or closed, after its first start) runs no
// more until it is kept again, and the line says so: a sheet that hangs the app can't lock the person out of it. Kept
// again, it is the person's call, and isn't asked about again.
// Daylight and "Built-in look here" send no sheet at all.

/** The whole look kept on this device with its stylesheet: the theme record as it was kept, and the sheet's source. */
export type KeptSheet = { vault: string; hash: string; raw: Record<string, unknown>; source: string };

/** What this device keeps about the theme's stylesheet (localStorage, `SHEET_KEY` in store.ts). */
export type SheetHere = {
  kept?: KeptSheet;
  /** Turned off here ("Off on this device"): this sheet runs no more here, and is not asked about. */
  declined?: { vault: string; hash: string };
  /** A kept sheet in its first session here; found at the next start, it becomes `suspect`. */
  starting?: string;
  /** The app stopped while this sheet showed for the first time: it is asked about again before it runs. */
  suspect?: string;
  /** A sheet that has seen a session through: it is not marked again. */
  proven?: string;
};

export type SheetChoice = {
  /** Whose dials and materials are drawn: the note's, or the whole look kept here. */
  look: "note" | "kept";
  /** Which sheet the frames get: none, the note's, the one kept here, or the preview's. */
  run: null | "note" | "kept" | "preview";
  /** What the line above the bar asks: nothing; the note has a sheet not kept here; a kept sheet stopped the app. */
  ask: null | "changed" | "stopped";
};

export type SheetFacts = {
  /** The home vault's key; none, no sheet. */
  home: string | null;
  /** The hash of the note's sheet (sheet.ts sha256 of its joined source), or null when it has none. */
  noteHash: string | null;
  /** The note's sheet was refused by the check (too big, unbalanced): it can't run, so nothing asks about it. */
  noteRefused?: boolean;
  here: SheetHere;
  /** A preview showing now ("Preview", not "Mine"), with the hash of its sheet or null. */
  preview: { hash: string | null } | null;
  /** "Built-in look here" (or `?look=built-in`). */
  builtIn: boolean;
  /** Daylight drawn now (the theme's dial, the screen's choice, or an e-paper screen). */
  daylight: boolean;
};

const NOTHING: SheetChoice = { look: "note", run: null, ask: null };

/** Decide, from what is known. */
export function chooseSheet(o: SheetFacts): SheetChoice {
  if (!o.home || o.builtIn) return NOTHING;
  const kept = o.here.kept?.vault === o.home ? o.here.kept : undefined;
  const declined = o.here.declined?.vault === o.home ? o.here.declined : undefined;
  let c: SheetChoice;
  if (!o.noteHash) c = NOTHING;
  else if (kept && kept.hash === o.noteHash) c = { look: "note", run: "note", ask: null };
  else if (declined && declined.hash === o.noteHash) c = NOTHING;
  else if (kept) c = { look: "kept", run: "kept", ask: o.noteRefused ? null : "changed" };
  else c = o.noteRefused ? NOTHING : { look: "note", run: null, ask: "changed" };
  // the app stopped while this sheet showed: not again until it is kept again
  const running = c.run === "note" ? o.noteHash : c.run === "kept" ? kept!.hash : null;
  if (running && o.here.suspect === running) c = { look: c.look, run: null, ask: "stopped" };
  // a preview is the person's own tap: its sheet, or none, whatever is kept
  if (o.preview) c = { ...c, run: o.preview.hash ? "preview" : null };
  if (o.daylight) c = { ...c, run: null };
  return c;
}

/** The device's state after the person keeps a look with this sheet here (a Keep, from the line or Settings). Kept
 *  again after the line said it stopped the app, it is the person's call: they saw it drawn again, and it isn't asked
 *  about again (so a quit that tells the page nothing, as a computer's window may, can't ask at every start). */
export const keptHere = (here: SheetHere, kept: KeptSheet): SheetHere => ({
  ...here,
  kept,
  declined: undefined,
  suspect: here.suspect === kept.hash ? undefined : here.suspect,
  proven: here.suspect === kept.hash ? kept.hash : here.proven,
  starting: undefined,
});

/** The device's state after the person turns the note's sheet off here. */
export const declinedHere = (here: SheetHere, vault: string, hash: string): SheetHere => ({
  ...here,
  kept: here.kept?.vault === vault && here.kept.hash === hash ? undefined : here.kept,
  declined: { vault, hash },
  starting: here.starting === hash ? undefined : here.starting,
});

/** At a start: a sheet still marked as starting showed when the app stopped. */
export const atStart = (here: SheetHere): SheetHere =>
  here.starting ? { ...here, starting: undefined, suspect: here.starting } : here;

/** A kept sheet runs now: marked while its first session shows (once proven, never again). Unchanged if nothing to mark. */
export const runningNow = (here: SheetHere, hash: string): SheetHere =>
  here.proven === hash || here.starting === hash ? here : { ...here, starting: hash };

/** No frame shows the sheet any more (left, read again, hidden behind another screen): the mark goes, unproven; the next
 *  frame that shows it marks it again. */
export const unmarked = (here: SheetHere): SheetHere =>
  here.starting ? { ...here, starting: undefined } : here;

/** The session went to the background, or closed, with the sheet showing: it has seen a session through. */
export const sessionEnded = (here: SheetHere): SheetHere =>
  here.starting ? { ...here, starting: undefined, proven: here.starting } : here;
