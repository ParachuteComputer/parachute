// Words begun on this device for a vault and not yet saved there (T-700 PR 0D): what signing out asks about before it
// goes (shell/Outbox.tsx useSignOutGuard), beside what waits in the outbox, and what it clears when it does go, so no
// private draft is left for the next person on this device. Three places keep them:
// - the editor (views/NoteEdit.tsx): `parachute.editor-draft.v1:<vault>:<note | new | new:<folder>>` in localStorage, and
//   `parachute.draft.v1:<vault>:<note | new>` in sessionStorage while a sign-in step is away at the hub;
// - Capture (applets/capture.tsx): its `draft` in its own saved store for that vault;
// - Vault (applets/vault.tsx), which runs in one vault and opens notes of any: `draft:<vault>:new` and
//   `draft:<vault>:<note>` in its saved store in *whichever* vault it ran in, with `open:`, `view:` and `puts:` of it.
import { listVaults } from "./store";
import { subjectOf } from "../applet/grants";
import { deviceSaved } from "../shell/saved";
import { firstWords } from "./notes";

export const EDITOR_DRAFT_PREFIX = "parachute.editor-draft.v1:";
export const RETURN_DRAFT_PREFIX = "parachute.draft.v1:";

/** One unsaved draft, as the person would know it: what it is ("A new note", "A change to a note", "Capture") and its
 *  first words. `text` is the whole of it, to save as a file. */
export type Draft = { what: string; words: string; text: string };

const textOf = (v: unknown): string => typeof v === "string" ? v : v && typeof v === "object" && typeof (v as { text?: unknown }).text === "string" ? (v as { text: string }).text : "";
const draftOf = (what: string, text: string): Draft | null => text.trim() ? { what, words: firstWords(text) || "", text } : null;

/** Keys in a Storage that begin with `prefix`. */
function keysIn(storage: Storage | undefined, prefix: string): string[] {
  const out: string[] = [];
  try { if (storage) for (let i = 0; i < storage.length; i++) { const k = storage.key(i); if (k?.startsWith(prefix)) out.push(k); } } catch { /* no storage */ }
  return out;
}
const local = () => (typeof localStorage === "undefined" ? undefined : localStorage);
const session = () => (typeof sessionStorage === "undefined" ? undefined : sessionStorage);

/** A Vault-applet key about vault `key`, in the saved store of any vault it ran in. */
const vaultsOwn = (key: string) => (k: string) => k.startsWith(`draft:${key}:`) || k.startsWith(`view:${key}:`) || k === `open:${key}` || k === `puts:${key}`;

/** Every unsaved draft of vault `key` on this device. A place that can't be read is passed over (never a refusal to
 *  sign out: what can be read is still named). */
export async function draftsFor(key: string): Promise<Draft[]> {
  const found: Draft[] = [];
  for (const k of keysIn(local(), `${EDITOR_DRAFT_PREFIX}${key}:`)) {
    let text = "";
    try { text = textOf(JSON.parse(local()!.getItem(k) ?? "null")); } catch { /* not a draft */ }
    const d = draftOf(k.slice(`${EDITOR_DRAFT_PREFIX}${key}:`.length).startsWith("new") ? "A new note" : "A change to a note", text);
    if (d) found.push(d);
  }
  const saved = deviceSaved();
  const capture = await saved.read(subjectOf(key, "parachute:capture")).catch(() => ({}) as Record<string, unknown>);
  const c = draftOf("Capture", textOf(capture.draft));
  if (c) found.push(c);
  for (const v of listVaults()) {
    const all = await saved.read(subjectOf(v.key, "parachute:vault")).catch(() => ({}) as Record<string, unknown>);
    for (const [k, value] of Object.entries(all)) {
      if (!k.startsWith(`draft:${key}:`)) continue;
      const d = draftOf(k === `draft:${key}:new` ? "A new note" : "A change to a note", textOf(value));
      if (d) found.push(d);
    }
  }
  return found;
}

/** Signing out of vault `key`: every draft of it on this device goes, wherever it was kept (the editor's, Capture's
 *  with the rest of its store: signOut.ts; and what Vault, run in any other vault, kept of this one). Resolves when the
 *  saved stores are written. */
export async function forgetDrafts(key: string): Promise<void> {
  for (const k of keysIn(local(), `${EDITOR_DRAFT_PREFIX}${key}:`)) { try { local()!.removeItem(k); } catch { /* no storage */ } }
  for (const k of keysIn(session(), `${RETURN_DRAFT_PREFIX}${key}:`)) { try { session()!.removeItem(k); } catch { /* no storage */ } }
  const saved = deviceSaved();
  await Promise.all(listVaults().filter((v) => v.key !== key).map(async (v) => {
    const s = subjectOf(v.key, "parachute:vault");
    const all = await saved.read(s);
    const at = all.at as { vault?: unknown } | null | undefined;
    const drop: Record<string, null> = Object.fromEntries(Object.keys(all).filter(vaultsOwn(key)).map((k) => [k, null]));
    if (at && typeof at === "object" && at.vault === key) drop.at = null;
    if (Object.keys(drop).length) await saved.put(s, drop);
  }).map((p) => p.catch(() => {})));
}
