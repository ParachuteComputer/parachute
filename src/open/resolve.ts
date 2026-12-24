// Open with: decided at the note's route, and by the shell at a tap in an applet when it leads to Vault (shell/frameDeps.ts
// `vaultAtTap`, from what this device read before; anything else it leaves to the note's route). Pure.
//
//   status(applet)    "ok"       allowed, not expired, code unchanged, and the self-test passed on this device
//                     "updated"  allowed, and its code changed since
//                     "none"     never allowed, expired, revoked, or it now asks for something else
//                     "off"      the self-test has not passed on this device
//                     The vault view is always "ok".
//   candidates(note)  applets in the note's vault with an `opens` entry whose type is one of the note's tags (or
//                     beneath one), or one its types are beneath, closest first, and whose folder holds the note; never for a code note (HTML, TSX, JSX, CSS, JS, TS: notes.ts isCodeNote) or an applet's own note, and
//                     never by a type that is one of the vault's role tags; then the vault view, always.
//   resolve           1. a default for one of the note's claimed types names the vault view → the vault view;
//                        names an "ok" candidate → open it; two of its types' defaults name different places → ask
//                     2. exactly one "ok" applet claims it → open it; of several, the one whose type is closest to the
//                        note's own (a contact in the applet for contacts, before the one for people)
//                     3. several as close do → ask
//                     4. none does → the vault view, with one line when an applet claims it ("updated" first, else "none");
//                        "off" gives no line.
import { claimAt, hasType, withoutRoles, type Opens } from "../applet/opens";
/** A choice: an applet's note id, or VAULT for the plain vault view. */
export type Choice = string;
export const VAULT = "vault";
import { isCodeNote } from "../vault/notes";

export type Status = "ok" | "updated" | "none" | "off";
export type NoteLike = { id: string; path?: string | null; tags?: readonly string[] | null; extension?: string | null; type_parents?: Record<string, string[]> | null };
/** What open-with needs of an applet: its note, what it opens, and how it is named. */
export type AppletLike = { noteId: string; opens: Opens[]; manifest: { id: string; name: string; glyph: string } };
/** `up`: how far above the note's own types the claimed one is (0 for one of its own); `above`: what the claimed
 *  one is itself beneath (opens.ts claimAt). */
export type Candidate = { entry: AppletLike; claim: Opens; status: Status; up: number; above: string[] };
export type Decision =
  | { kind: "applet"; candidate: Candidate; by: "default" | "only" }
  | { kind: "ask"; candidates: Candidate[] }
  | { kind: "vault"; line: { candidate: Candidate; status: "none" | "updated"; others: Candidate[] } | null; by?: "default" };


export function candidates<T extends AppletLike>(note: NoteLike, applets: readonly T[], statusOf: (e: T) => Status, roleTags: readonly string[] = []): Candidate[] {
  if (isCodeNote(note)) return [];
  const out: Candidate[] = [];
  for (const entry of applets) {
    if (entry.noteId === note.id) continue;
    const at = claimAt(withoutRoles(entry.opens, roleTags), note);
    if (at) out.push({ entry, ...at, status: statusOf(entry) });
  }
  return out.sort((a, b) => a.up - b.up);
}

/** The ones whose claimed type is closest to the note's own. */
const closest = (cs: readonly Candidate[]) => cs.filter((c) => c.up === Math.min(...cs.map((x) => x.up)));

/** Is `a`'s claimed type beneath `b`'s (a contact, a person): its choice goes before `b`'s. Of two beneath each other, the
 *  one closer to the note. */
const before = (a: Candidate, b: Candidate) => hasType(a.above, b.claim.type) && (!hasType(b.above, a.claim.type) || a.up < b.up);

/** The types a choice made with "Always" is kept for: the picked applet's, and any beneath it that the note is
 *  claimed by (whose own choice would win over it), never another type the note also has; the vault view's, all of them. */
export const typesChosen = (cands: readonly Candidate[], picked: Candidate | null): string[] =>
  [...new Set(cands.filter((c) => !picked || c === picked || before(c, picked)).map((c) => c.claim.type))];

export function resolve(cands: readonly Candidate[], defaults: Record<string, Choice>): Decision {
  // 1. a default for a type this note is claimed by. Two of its types whose defaults name different places: ask, so
  //    neither type's choice wins by the order the applets happen to be in
  //    (a choice for a type goes before one for a type it is beneath, however close each is to the note)
  const holds = (d: string | undefined) => d === VAULT || (!!d && cands.some((x) => x.entry.noteId === d && x.status === "ok"));
  const held = cands.filter((c) => holds(defaults[c.claim.type]));
  const chosen = new Set(held.filter((c) => !held.some((x) => before(x, c))).map((c) => defaults[c.claim.type]));
  if (chosen.size > 1) return { kind: "ask", candidates: [...cands] };
  const [d] = chosen;
  if (d === VAULT) return { kind: "vault", line: null, by: "default" };
  if (d) return { kind: "applet", candidate: cands.find((x) => x.entry.noteId === d)!, by: "default" };
  const ok = closest(cands.filter((c) => c.status === "ok"));
  if (ok.length === 1) return { kind: "applet", candidate: ok[0], by: "only" };
  if (ok.length > 1) return { kind: "ask", candidates: [...cands] };
  // an applet the person allowed before (now changed) says so first; else one never allowed
  const waiting = cands.find((c) => c.status === "updated") ?? cands.find((c) => c.status === "none");
  // the others that could open it too: with several, the line leads to the sheet, so the person picks which to allow
  const others = waiting ? cands.filter((c) => c !== waiting && (c.status === "none" || c.status === "updated")) : [];
  return { kind: "vault", line: waiting ? { candidate: waiting, status: waiting.status as "none" | "updated", others } : null };
}
