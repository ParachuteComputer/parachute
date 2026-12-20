// Pure saved-look parsing, `Parachute/Theme` picking, live-offer detection, and atomic Keep-with-Previous logic
// (Fable §4.3; T-1256 Slice 3). Kept pure (no browser/store imports) so unit and security tests exercise it directly.
import type { Note } from "@openparachute/surface-client";
import { plain, stripExt } from "../applet/contract";
import { DEFAULT_THEME, recordOf, themeFrom, type Theme } from "./theme";
import { sheetSourceOf } from "./sheet";

export const THEME_TAG = "parachute-theme";
export const THEME_PATH = "Parachute/Theme";
/** A tag only older builds wrote on a saved look. Core 0.9 keeps `parachute-*` for its registered types and refuses
 *  a note tagged with any other (422 `reserved_namespace`), so a look is found by its folder and written with no tag; a
 *  look still carrying this one is read as before. */
export const LOOK_TAG = "parachute-look";
/** Where saved looks live: ordinary notes in this folder, found by it (`pathPrefix`), never by a tag. */
export const LOOKS_FOLDER = "Parachute/Looks/";
export const PREVIOUS_LOOK_NAME = "Previous";
export const PREVIOUS_LOOK_PATH = "Parachute/Looks/Previous";
/** The body a theme note gets when it holds no stylesheet (written on its first change, and by Keep of a look without one). */
export const THEME_BODY = "The look of the Parachute app: its look, accent, corners, density and appearance. See docs/THEME.md.";
const PREVIOUS_BODY = "Your previous Parachute look, saved automatically before keeping a new look. See docs/LOOK.md.";

export type SavedLook = {
  id: string;
  name: string;
  path: string;
  /** Exact raw theme object stored on the look note (written back on Keep without stripping unknown keys). */
  raw: Record<string, unknown>;
  theme: Theme;
  /** The note's body as read ("" when it has none, or it was not read): kept whole into `Parachute/Theme` on Keep. */
  body: string;
  /** Its stylesheet's source: the fenced `css` blocks of the body (sheet.ts), "" for none. */
  sheet: string;
  updatedAt: string;
  /** Optional author label (e.g. "Claude") for the live offer banner. */
  by?: string;
  isPrevious: boolean;
};

/** Structural subset of `VaultClient` needed for reading and keeping looks. */
export type LookVaultClient = {
  queryNotes(opts: { tag?: string; pathPrefix?: string; includeMetadata?: boolean; includeContent?: boolean; limit?: number }): Promise<Note[]>;
  /** By id or by path; null (or a 404) when there is none. */
  getNote(idOrPath: string): Promise<Note | null>;
  createNote(input: { path: string; content: string; tags?: string[]; metadata: Record<string, unknown> }): Promise<Note>;
  /** As the vault takes it: `metadata` replaces the note's, `tags` adds and removes. */
  updateNote(id: string, input: { metadata?: Record<string, unknown>; content?: string; tags?: { add?: string[]; remove?: string[] }; if_updated_at?: string }): Promise<Note>;
};

/** True when a note path sits inside `Parachute/Looks/` (case-insensitive, extension-stripped). */
export function isSavedLookPath(path: string | null | undefined): boolean {
  const p = stripExt(path ?? "").toLowerCase();
  return p === "parachute/looks" || p.startsWith("parachute/looks/");
}

/** Pick the single active `Parachute/Theme` note from a query result.
 *  NEVER mistakes a saved look note (`Parachute/Looks/<Name>` or tagged `parachute-look`) for the active theme,
 *  even if it is the only note returned or was accidentally tagged `parachute-theme` (Fable §4.3). */
export function pickThemeNote(rows: Note[]): Note | null {
  const eligible = rows.filter(
    (r) => !isSavedLookPath(r.path) && !(Array.isArray(r.tags) && r.tags.includes(LOOK_TAG)),
  );
  return eligible.length === 1
    ? eligible[0]
    : eligible.find((r) => stripExt(r.path ?? "") === THEME_PATH) ?? null;
}

/** The raw theme record a note holds (`metadata.theme`), as `Parachute/Theme` and a saved look both keep it. */
export function rawThemeFromNote(n: Note | null): Record<string, unknown> | null {
  if (!n || !plain(n.metadata)) return null;
  const theme = (n.metadata as Record<string, unknown>).theme;
  return plain(theme) ? structuredClone(theme) : null;
}

const THEME_RECORD_KEYS = new Set([
  "look", "palette", "scheme", "appearance", "accent", "corners", "density",
  "motion", "daylight", "fonts", "colors", "dark", "materials", "tokens",
]);

/** A look note written with the theme's keys as its own fields (an AI's plain write, or a schema-34 vault's shape):
 *  read for saved looks only, never for `Parachute/Theme`, which is read as it always was. */
function flatThemeOf(n: Note): Record<string, unknown> | null {
  if (!plain(n.metadata)) return null;
  const flat: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(n.metadata as Record<string, unknown>)) {
    if (THEME_RECORD_KEYS.has(k)) flat[k] = structuredClone(v);
  }
  return Object.keys(flat).length ? flat : null;
}

/** Parse a saved look note (`Parachute/Looks/<Name>`; an older build also tagged it `parachute-look`). Returns null for
 *  `Parachute/Theme` or notes that are neither in the folder nor carry that older tag. */
export function savedLookFromNote(n: Note): SavedLook | null {
  const cleanPath = stripExt(n.path ?? "");
  if (cleanPath.toLowerCase() === THEME_PATH.toLowerCase()) return null;
  const inFolder = isSavedLookPath(n.path);
  const hasTag = Array.isArray(n.tags) && n.tags.includes(LOOK_TAG);
  if (!inFolder && !hasTag) return null;

  const raw = rawThemeFromNote(n) ?? flatThemeOf(n) ?? {};
  const theme = themeFrom({ theme: raw });
  const body = typeof n.content === "string" ? n.content : "";

  let name = "";
  if (inFolder && cleanPath.toLowerCase().startsWith("parachute/looks/")) {
    name = cleanPath.slice("parachute/looks/".length).trim();
  }
  const rawTitle = plain(n.metadata) && typeof (n.metadata as Record<string, unknown>).title === "string"
    ? ((n.metadata as Record<string, unknown>).title as string).trim()
    : "";
  if (!name && rawTitle) name = rawTitle;
  if (!name && cleanPath) name = cleanPath.split("/").pop() ?? "";
  if (!name) name = "Untitled look";

  const isPrevious = cleanPath.toLowerCase() === PREVIOUS_LOOK_PATH.toLowerCase()
    || (!inFolder && name.toLowerCase() === PREVIOUS_LOOK_NAME.toLowerCase());

  let by: string | undefined;
  if (plain(n.metadata)) {
    const m = n.metadata as Record<string, unknown>;
    const rawBy = typeof m.by === "string" ? m.by : typeof m.author === "string" ? m.author : "";
    const trimmed = rawBy.trim();
    if (trimmed && trimmed.length <= 40) by = trimmed;
  }

  return {
    id: n.id,
    name: isPrevious ? PREVIOUS_LOOK_NAME : name,
    path: cleanPath || `${LOOKS_FOLDER}${name}`,
    raw,
    theme,
    body,
    sheet: sheetSourceOf(body),
    updatedAt: typeof (n as { updatedAt?: unknown }).updatedAt === "string" ? (n as { updatedAt: string }).updatedAt : "",
    ...(by ? { by } : {}),
    isPrevious,
  };
}

/** Sort saved looks for Settings → Look → Yours: `Previous` first, then newest updatedAt, then name. */
export function sortSavedLooks(looks: readonly SavedLook[]): SavedLook[] {
  return [...looks].sort((a, b) => {
    if (a.isPrevious !== b.isPrevious) return a.isPrevious ? -1 : 1;
    if (a.updatedAt !== b.updatedAt) return b.updatedAt.localeCompare(a.updatedAt);
    return a.name.localeCompare(b.name);
  });
}

/** Whether an incoming look upsert represents a new or changed look from another client/AI that should be offered
 *  on the preview line (`Previous` saved by Keep is never offered as a banner). */
export function detectNewOrChangedLook(seen: ReadonlyMap<string, string>, incoming: SavedLook): boolean {
  if (incoming.isPrevious) return false;
  if (!seen.has(incoming.id)) return true;
  return seen.get(incoming.id) !== incoming.updatedAt;
}

/** The note at `Parachute/Looks/Previous`: by its path, else a note in the folder whose path is it in another case or
 *  with an extension; or null. */
async function previousNote(client: LookVaultClient): Promise<Note | null> {
  try {
    const n = await client.getNote(PREVIOUS_LOOK_PATH);
    if (n) return n;
  } catch (e) {
    if ((e as { status?: number } | null)?.status !== 404) throw e;
  }
  const rows = await client.queryNotes({ pathPrefix: LOOKS_FOLDER, includeMetadata: true, includeContent: true, limit: 50 });
  return rows.find((r) => stripExt(r.path ?? "").toLowerCase() === PREVIOUS_LOOK_PATH.toLowerCase()) ?? null;
}

/** The body a look's stylesheet goes into `Parachute/Theme` or `Previous` with: the note's own body when it holds a
 *  sheet (the words around it are the look's), else the plain sentence, so a look without a sheet leaves none behind. */
const bodyFor = (body: string | undefined, plainBody: string) => (body && sheetSourceOf(body) ? body : plainBody);

/** Save the prior theme record into `Parachute/Looks/Previous` (creating or updating it) so one tap on Previous
 *  restores the exact previous record, its stylesheet too (`priorBody`). Gives back a way to put the old Previous back,
 *  should the theme's write fail. */
export async function savePreviousLookOnClient(client: LookVaultClient, priorRaw: Record<string, unknown>, priorBody?: string): Promise<() => Promise<void>> {
  const existing = await previousNote(client);
  const theme = structuredClone(priorRaw);
  const content = bodyFor(priorBody, PREVIOUS_BODY);
  if (existing) {
    const oldMeta = plain(existing.metadata) ? existing.metadata as Record<string, unknown> : {};
    const oldContent = typeof existing.content === "string" ? existing.content : undefined;
    const updatedAt = (existing as { updatedAt?: string }).updatedAt;
    const saved = await client.updateNote(existing.id, {
      metadata: { ...oldMeta, theme },
      ...(oldContent !== content ? { content } : {}),
      ...(updatedAt ? { if_updated_at: updatedAt } : {}),
    });
    const savedAt = (saved as { updatedAt?: string } | null)?.updatedAt;
    return async () => {
      await client.updateNote(existing.id, { metadata: oldMeta, ...(oldContent !== undefined && oldContent !== content ? { content: oldContent } : {}), ...(savedAt ? { if_updated_at: savedAt } : {}) });
    };
  }
  await client.createNote({
    // no tag: the folder is what makes it a look (a `parachute-look` tag is refused by Core 0.9)
    path: PREVIOUS_LOOK_PATH,
    content,
    metadata: { theme },
  });
  // a new Previous holds the theme still in use: nothing to undo
  return async () => {};
}

/** Keep a previewed look: first back up the exact current `Parachute/Theme` record (and body) into
 *  `Parachute/Looks/Previous`, then write `nextRaw` into `Parachute/Theme`, and `nextBody` as its body: the look's own
 *  when it holds a stylesheet, else the plain sentence (a look is kept whole: no sheet of the one before stays). */
export async function keepLookOnClient(
  client: LookVaultClient,
  nextRaw: Record<string, unknown>,
  fallbackPrior?: Record<string, unknown>,
  nextBody?: string,
): Promise<{ previous: Record<string, unknown>; kept: Record<string, unknown> }> {
  const rows = await client.queryNotes({ tag: THEME_TAG, includeMetadata: true, includeContent: true, limit: 20 });
  const eligible = rows.filter(
    (r) => !isSavedLookPath(r.path) && !(Array.isArray(r.tags) && r.tags.includes(LOOK_TAG)),
  );
  const current = pickThemeNote(rows);
  if (!current && eligible.length > 1) {
    throw new Error(`Your main vault has ${eligible.length} theme notes; keep one, at ${THEME_PATH}.`);
  }

  const priorRaw = rawThemeFromNote(current) ?? structuredClone(fallbackPrior ?? recordOf(DEFAULT_THEME));
  const priorBody = typeof current?.content === "string" ? current.content : undefined;
  const undoPrevious = await savePreviousLookOnClient(client, priorRaw, priorBody);

  const kept = structuredClone(nextRaw);
  const content = bodyFor(nextBody, THEME_BODY);
  try {
    if (current) {
      const updatedAt = (current as { updatedAt?: string }).updatedAt;
      await client.updateNote(current.id, {
        metadata: { ...(plain(current.metadata) ? current.metadata : {}), theme: kept },
        // the body changes only when the sheet does: a theme note's own words stay when neither has one
        ...(sheetSourceOf(priorBody) !== sheetSourceOf(content) ? { content } : {}),
        ...(updatedAt ? { if_updated_at: updatedAt } : {}),
      });
    } else {
      await client.createNote({
        path: THEME_PATH,
        content,
        tags: [THEME_TAG],
        metadata: { theme: kept },
      });
    }
  } catch (e) {
    // the theme did not change: the Previous it replaced comes back (best effort; the vault keeps every version)
    await undoPrevious().catch(() => {});
    throw e;
  }
  return { previous: priorRaw, kept };
}
