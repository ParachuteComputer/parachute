// The faces the app carries: Fraunces (the display serif: a place's name, Home's greeting, the one big line of a screen),
// Literata (a book serif, for reading: notes, the journal, a record's body) and Instrument Sans (a quiet grotesk, for the
// app's own words: labels, buttons, the bar). All three SIL OFL 1.1, the licence
// shipped with the app (public/licenses/), the same files as the docs site, Latin-1 with common punctuation (LATIN below): a
// letter outside it (ł, č, Greek, Cyrillic) is drawn in the next font of the stack, as before.
//
// The shell loads these statically via `fonts.css` (imported by `src/main.tsx`, served from `'self'`), and loads each
// other bundled Look's faces via dynamic CSS `import("./fonts/<look>.css")`. The `FONTS_CSS` and `fonts/<look>.ts`
// exports remain as `data:` URLs for sealed frames (the frame, its Bar, each applet's screen), whose content policy
// allows fonts only as `data:` (srcdoc.ts FRAME_CSP). Nothing leaves the app's own origin.
//
// The theme names them first in its stacks (theme.ts DEFAULT_THEME); a theme that names other fonts gets those. Before a
// face is ready, the text is drawn in a local font sized to it ("… fallback", for the same letters only), so nothing
// moves when it arrives.
import literata from "./fonts/literata-opsz.woff2?inline";
import literataItalic from "./fonts/literata-italic.woff2?inline";
import instrumentSans from "./fonts/instrument-sans.woff2?inline";
import fraunces from "./fonts/fraunces.woff2?inline";
import type { PaletteName } from "./derive";
import { LATIN, face } from "./fonts/face";
import { CARRIED_FAMILIES, RANGES, faceFamilyOf, faceStyleOf, faceWeightOf, isCarriedFamily, type MaterialFace } from "./materials";

export { CARRIED_FAMILIES, isCarriedFamily };

const NOTICE = "/* Literata: Copyright 2017 The Literata Project Authors. Instrument Sans: Copyright 2022 The Instrument Sans Project Authors. Fraunces: Copyright 2020 The Fraunces Project Authors. SIL Open Font License 1.1 (licenses/). */";
/** Each family the app carries: its files (as data: URLs, about 310 KB together; a Look's own add up to about 290 KB
 *  more, see `fontsFor`) and the
 *  local font sized to it (the docs site's numbers), for the moment before it is ready; on a device with none of those
 *  local fonts that face is simply skipped (its status "error"), and the next name in the stack is used. */
const FAMILIES = [
  { family: "Literata", files: face("Literata", literata, "200 900", "normal") + face("Literata", literataItalic, "200 900", "italic"),
    fallback: `@font-face{font-family:"Literata fallback";src:local("Georgia"),local("Noto Serif"),local("Liberation Serif"),local("DejaVu Serif");size-adjust:103%;ascent-override:92%;descent-override:25%;unicode-range:${LATIN};}` },
  { family: "Instrument Sans", files: face("Instrument Sans", instrumentSans, "400 700", "normal"),
    fallback: `@font-face{font-family:"Instrument Sans fallback";src:local("Arial"),local("Helvetica"),local("Liberation Sans");size-adjust:97%;ascent-override:96%;descent-override:25%;unicode-range:${LATIN};}` },
  { family: "Fraunces", files: face("Fraunces", fraunces, "100 900", "normal"),
    fallback: `@font-face{font-family:"Fraunces fallback";src:local("Georgia"),local("Noto Serif"),local("Liberation Serif"),local("DejaVu Serif");size-adjust:104%;ascent-override:94%;descent-override:25%;unicode-range:${LATIN};}` },
] as const;

/** The faces as `data:` URL CSS, for sealed frames (`FrameHost.tsx` and `fontsFor` in `kit/frameCss.ts`). The shell
 *  imports the same faces statically via `fonts.css` in `src/main.tsx`. */
export const FONTS_CSS = NOTICE + FAMILIES.map((f) => f.files).join("") + FAMILIES.map((f) => f.fallback).join("");

/** Does this CSS (a look's tokens) name the family in a font stack, as `"Literata"`, `'Literata'` or `Literata`? Its
 *  "… fallback" face is not it. */
export const namesFamily = (css: string, family: string) =>
  new RegExp(String.raw`(?:^|[\s,:])(["']?)${family.replace(/ /g, String.raw`\s+`)}\1\s*(?=[,;}!]|$)`, "i").test(css);

/** The faces a frame carries: the files of each family the look's tokens name, carried ones and its Look's own (a carried
 *  family a Look names only behind its own is carried too: up to about 600 KB of base64 a frame under Broadsheet), only
 *  with `files` (an embed draws in the sized local fonts: each frame on a page would carry them all otherwise), and every
 *  sized local font (a few hundred bytes, no files: a look changed to the app's carried faces while the frame runs draws
 *  in them until it opens again; a Look's own faces come to it as a `fonts` event). A look that names none of the
 *  families (system fonts) carries none of their files. */
export function fontsFor(tokensCss: string, { files = true }: { files?: boolean } = {}): string {
  const named = files ? FAMILIES.filter((f) => namesFamily(tokensCss, f.family)) : [];
  return (named.length ? NOTICE + named.map((f) => f.files).join("") : "") + (files ? lookFacesFor(tokensCss) : "") + FAMILIES.map((f) => f.fallback).join("");
}

/** The faces of the loaded Look chunks whose families these tokens name (without tokens: every one loaded), each
 *  family once (Source Serif 4 is Ink's and Gallery's). A chunk not loaded yet adds nothing: its Look's stacks draw in
 *  the next font until it is. */
export function lookFacesFor(tokensCss?: string): string {
  const byFamily = new Map<string, string>();
  for (const c of loadedChunks.values())
    for (const s of c.slots) if (s.css && !byFamily.has(s.family) && (tokensCss === undefined || namesFamily(tokensCss, s.family))) byFamily.set(s.family, s.css);
  return [...byFamily.values()].join("");
}

// ── Per-Look lazy font chunks (Fable §4.1) ──

export type LookFontSlot = {
  family: string;
  role: "serif" | "sans" | "mono" | "display";
  license: string;
  status: "bundled";
  /** The family's `@font-face` rules (data: URLs), its notice first; none for a carried core face (`FONTS_CSS`). */
  css?: string;
};

export type LookFontChunk = {
  look: PaletteName;
  slots: readonly LookFontSlot[];
  css: string;
};

const loadedChunks = new Map<PaletteName, LookFontChunk>();
const pendingChunks = new Map<PaletteName, Promise<LookFontChunk>>();

/** Dynamically load a single Look's font chunk on demand (never loads chunks for Looks that are not drawn or previewed). */
export async function loadLookFonts(look: PaletteName): Promise<LookFontChunk> {
  const hit = loadedChunks.get(look);
  if (hit) return hit;
  const inflight = pendingChunks.get(look);
  if (inflight) return inflight;
  const load = (async (): Promise<LookFontChunk> => {
    let mod: { chunk: LookFontChunk };
    try {
      switch (look) {
        case "ink": [mod] = await Promise.all([import("./fonts/ink"), import("./fonts/ink.css")]); break;
        case "studio": [mod] = await Promise.all([import("./fonts/studio"), import("./fonts/studio.css")]); break;
        case "gallery": [mod] = await Promise.all([import("./fonts/gallery"), import("./fonts/gallery.css")]); break;
        case "broadsheet": [mod] = await Promise.all([import("./fonts/broadsheet"), import("./fonts/broadsheet.css")]); break;
        case "paper":
        default: mod = await import("./fonts/paper"); break;
      }
    } finally {
      // a failed load is asked again next time, not kept as a failure
      pendingChunks.delete(look);
    }
    loadedChunks.set(look, mod.chunk);
    return mod.chunk;
  })();
  pendingChunks.set(look, load);
  return load;
}

/** Which Looks have had their font chunks loaded in this session. */
export const loadedLookFonts = (): PaletteName[] => [...loadedChunks.keys()];

/** The CSS already loaded for a Look (empty until `loadLookFonts(look)` resolves, and always for Paper: its faces are
 *  the carried ones). */
export const lookFontsCss = (look: PaletteName): string => loadedChunks.get(look)?.css ?? "";

/** Test-only helper to reset the loaded Look font chunk cache. */
export function _resetLookFontsForTest() {
  loadedChunks.clear();
  pendingChunks.clear();
}

// ── Attached WOFF2 faces (`materials.faces`, Fable §3.2) ──

/** WOFF2 file magic bytes: ASCII `wOF2` (0x77 0x4F 0x46 0x32), minimum header 44 bytes, max 400 KB. */
export const FACE_MAX_BYTES = RANGES.faceBytesMax;
export function isValidWoff2(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 44
    && bytes.byteLength <= FACE_MAX_BYTES
    && bytes[0] === 0x77 && bytes[1] === 0x4f && bytes[2] === 0x46 && bytes[3] === 0x32;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") return Buffer.from(bytes).toString("base64");
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

/** Build a safe `@font-face` rule for a user-attached WOFF2 face as a `data:` URL.
 *  Returns null if the family is invalid or spoofs any carried app face / CSS generic, or if the bytes are not a valid
 *  WOFF2 within the 400 KB cap. */
export function faceCssRule(raw: MaterialFace, bytes: Uint8Array): string | null {
  const family = faceFamilyOf(raw.family);
  if (!family || !isValidWoff2(bytes)) return null;
  const weight = raw.weight !== undefined ? faceWeightOf(raw.weight) : "100 900";
  const style = raw.style !== undefined ? faceStyleOf(raw.style) : "normal";
  if (!weight || !style) return null;
  const data = `data:font/woff2;base64,${bytesToBase64(bytes)}`;
  return `@font-face{font-family:"${family}";src:url(${data}) format("woff2");font-weight:${weight};font-style:${style};font-display:swap;}`;
}
