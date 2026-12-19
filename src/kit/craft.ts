// Craft notes (docs/WRITE-AN-APPLET.md "What to leave out", docs/DESIGN-RULES.md "Composition"): what of the leave-out
// list can be seen in an applet's code. Advice, never a failure: `scripts/check-applet.ts --craft` prints these and
// exits as it would without them. Pure: code in, notes out. It reads JSX tags, so a part drawn through a variable
// (`const C = Card`) or built with createElement is not seen; that is the price of staying simple.
import { withoutComments } from "./conformance.ts";

export type CraftNote = { rule: "primary" | "card-in-card" | "empty-action" | "focal"; line: number; what: string; try: string };

/** A screen of more than this many parts wants a focal one. */
export const MANY_PARTS = 6;
/** What makes a screen's focal point. */
const FOCAL = new Set(["Lead", "Section", "StatGrid", "Figure"]);

type Tag = { name: string; at: number; end: number; close: boolean; self: boolean; attrs: string };

/** The JSX tags of capitalised names in `code`, in order, with where each starts and its attributes. A `>` inside
 *  `{…}` (an arrow, a comparison) does not end a tag. */
function tags(code: string): Tag[] {
  const out: Tag[] = [];
  // a closing tag anywhere; an opening one not right after a name or a call, which is a generic (`useState<Row>`)
  const open = /(?:<(\/)|(?<![\w$.\])])<)([A-Z][A-Za-z0-9]*)(?=[\s/>])/g;
  for (let m = open.exec(code); m; m = open.exec(code)) {
    let j = m.index + m[0].length, depth = 0, quote = "";
    for (; j < code.length; j++) {
      const c = code[j];
      if (quote) { if (c === "\\") j++; else if (c === quote) quote = ""; continue; }
      if (c === '"' || c === "'" || c === "`") quote = c;
      else if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0) break;
    }
    const attrs = code.slice(m.index + m[0].length, j);
    out.push({ name: m[2], at: m.index, end: j, close: m[1] === "/", self: attrs.trimEnd().endsWith("/"), attrs });
    open.lastIndex = j;
  }
  return out;
}

const lineAt = (code: string, at: number) => code.slice(0, at).split("\n").length;
/** The names this code imports from "parachute" (as written here, aliases included). */
function kitNames(code: string): Set<string> {
  const names = new Set<string>();
  for (const m of code.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']parachute["']/g))
    for (const part of m[1].split(",")) { const as = part.trim().split(/\s+as\s+/).pop(); if (as) names.add(as); }
  return names;
}

/** What of "What to leave out" this applet's code shows. `html` reads an HTML applet, where only the primary is seen. */
export function craft(src: string, kind: "tsx" | "jsx" | "html" = "tsx"): CraftNote[] {
  const code = withoutComments(src);
  const notes: CraftNote[] = [];
  const primaries = kind === "html"
    ? [...code.matchAll(/class(?:Name)?=["'][^"']*\bpa-primary\b/g)].map((m) => m.index ?? 0)
    : [...code.matchAll(/\bkind\s*=\s*(?:"primary"|'primary'|\{\s*["']primary["']\s*\})/g)].map((m) => m.index ?? 0);
  if (primaries.length > 1) notes.push({ rule: "primary", line: lineAt(code, primaries[1]), what: `${primaries.length} primary buttons`, try: "one primary for the next thing to do; the rest plain or quiet (unless each is on a screen of its own)" });
  if (kind === "html") return notes;

  const all = tags(code);
  let cards = 0;
  for (const t of all) {
    if (t.name !== "Card") continue;
    if (t.close) { cards = Math.max(0, cards - 1); continue; }
    if (cards > 0) notes.push({ rule: "card-in-card", line: lineAt(code, t.at), what: "a Card inside a Card", try: "a Section (a title over a group) inside the Card, or the inner block without a box" });
    if (!t.self) cards++;
  }
  for (const t of all) {
    if (t.name === "Empty" && !t.close && !/(^|\s)action\s*=/.test(t.attrs))
      notes.push({ rule: "empty-action", line: lineAt(code, t.at), what: "an Empty with no action", try: "say what will be here (title) and give the action that starts it (action)" });
  }
  const kit = kitNames(code);
  const parts = all.filter((t) => !t.close && kit.has(t.name) && t.name !== "Page");
  if (parts.length > MANY_PARTS && !parts.some((t) => FOCAL.has(t.name)))
    notes.push({ rule: "focal", line: lineAt(code, parts[0].at), what: `${parts.length} parts and no focal one`, try: "a Lead (the one thing this screen is about), Sections to group it, a StatGrid or a Figure" });
  return notes;
}
