// Pure saved-look parsing, `Parachute/Theme` picking, live-offer detection, and atomic Keep-with-Previous logic
// (Fable §4.3; T-1256 Slice 3). Kept pure (no browser/store imports) so unit and security tests exercise it directly.
import type { Note } from "@openparachute/surface-client";
import { plain, stripExt } from "../applet/contract";
import { DEFAULT_THEME, recordOf, themeFrom, type Theme } from "./theme";

export const THEME_TAG = "parachute-theme";
export const THEME_PATH = "Parachute/Theme";
export const LOOK_TAG = "parachute-look";
export const LOOKS_FOLDER = "Parachute/Looks/";
export const PREVIOUS_LOOK_NAME = "Previous";
export const PREVIOUS_LOOK_PATH = "Parachute/Looks/Previous";

const THEME_RECORD_KEYS = new Set([
  "look", "palette", "scheme", "appearance", "accent", "corners", "density",
  "motion", "daylight", "fonts", "colors", "dark", "materials", "tokens",
]);

export type SavedLook = {
  id: string;
  name: string;
  path: string;
  /** Exact raw theme object stored on the look note (written back on Keep without stripping unknown keys). */
  raw: Record<string, unknown>;
  theme: Theme;
  updatedAt: string;
  /** Optional author label (e.g. "Claude") for the live offer banner. */
  by?: string;
  isPrevious: boolean;
};

/** Structural subset of `VaultClient` needed for reading and keeping looks. */
export type LookVaultClient = {
  queryNotes(opts: { tag: string; includeMetadata?: boolean; limit?: number }): Promise<Note[]>;
  createNote(input: { path: string; content: string; tags: string[]; metadata: Record<string, unknown> }): Promise<Note>;
  updateNote(id: string, input: { metadata?: Record<string, unknown>; content?: string; tags?: string[]; if_updated_at?: string }): Promise<Note>;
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

/** Extract the raw theme record from a note's metadata (`metadata.theme` on legacy vaults, or flat theme keys). */
export function rawThemeFromNote(n: Note | null): Record<string, unknown> | null {
  if (!n || !plain(n.metadata)) return null;
  const meta = n.metadata as Record<string, unknown>;
  if (plain(meta.theme)) return structuredClone(meta.theme);
  const flat: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (THEME_RECORD_KEYS.has(k)) flat[k] = structuredClone(v);
  }
  return Object.keys(flat).length ? flat : null;
}

/** Parse a saved look note (`Parachute/Looks/<Name>`, tagged `parachute-look`). Returns null for `Parachute/Theme`
 *  or notes that carry neither the look path nor the `parachute-look` tag. */
export function savedLookFromNote(n: Note): SavedLook | null {
  const cleanPath = stripExt(n.path ?? "");
  if (cleanPath.toLowerCase() === THEME_PATH.toLowerCase()) return null;
  const inFolder = isSavedLookPath(n.path);
  const hasTag = Array.isArray(n.tags) && n.tags.includes(LOOK_TAG);
  if (!inFolder && !hasTag) return null;

  const raw = rawThemeFromNote(n) ?? {};
  const theme = themeFrom({ theme: raw });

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

/** Save the prior theme record into `Parachute/Looks/Previous` (creating or updating it) so one tap on Previous
 *  restores the exact previous record. */
export async function savePreviousLookOnClient(client: LookVaultClient, priorRaw: Record<string, unknown>): Promise<void> {
  const rows = await client.queryNotes({ tag: LOOK_TAG, includeMetadata: true, limit: 50 });
  const existing = rows.find((r) => stripExt(r.path ?? "").toLowerCase() === PREVIOUS_LOOK_PATH.toLowerCase()) ?? null;
  const theme = structuredClone(priorRaw);
  if (existing) {
    const updatedAt = (existing as { updatedAt?: string }).updatedAt;
    await client.updateNote(existing.id, {
      metadata: { ...(plain(existing.metadata) ? existing.metadata : {}), theme },
      ...(updatedAt ? { if_updated_at: updatedAt } : {}),
    });
  } else {
    await client.createNote({
      path: PREVIOUS_LOOK_PATH,
      content: "Your previous Parachute look, saved automatically before keeping a new look. See docs/LOOK.md.",
      tags: [LOOK_TAG],
      metadata: { theme },
    });
  }
}

/** Keep a previewed look: first back up the exact current `Parachute/Theme` record into `Parachute/Looks/Previous`,
 *  then write `nextRaw` into `Parachute/Theme`. */
export async function keepLookOnClient(
  client: LookVaultClient,
  nextRaw: Record<string, unknown>,
  fallbackPrior?: Record<string, unknown>,
): Promise<{ previous: Record<string, unknown>; kept: Record<string, unknown> }> {
  const rows = await client.queryNotes({ tag: THEME_TAG, includeMetadata: true, limit: 20 });
  const eligible = rows.filter(
    (r) => !isSavedLookPath(r.path) && !(Array.isArray(r.tags) && r.tags.includes(LOOK_TAG)),
  );
  const current = pickThemeNote(rows);
  if (!current && eligible.length > 1) {
    throw new Error(`Your main vault has ${eligible.length} theme notes; keep one, at ${THEME_PATH}.`);
  }

  const priorRaw = rawThemeFromNote(current) ?? structuredClone(fallbackPrior ?? recordOf(DEFAULT_THEME));
  await savePreviousLookOnClient(client, priorRaw);

  const kept = structuredClone(nextRaw);
  if (current) {
    const updatedAt = (current as { updatedAt?: string }).updatedAt;
    await client.updateNote(current.id, {
      metadata: { ...(plain(current.metadata) ? current.metadata : {}), theme: kept },
      ...(updatedAt ? { if_updated_at: updatedAt } : {}),
    });
  } else {
    await client.createNote({
      path: THEME_PATH,
      content: "The look of the Parachute app: its look, accent, corners, density and appearance. See docs/THEME.md.",
      tags: [THEME_TAG],
      metadata: { theme: kept },
    });
  }
  return { previous: priorRaw, kept };
}
