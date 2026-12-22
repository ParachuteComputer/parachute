// Words begun on this device for a vault and not yet saved there (T-700 PR 0D): what signing out asks about before it
// goes (shell/Outbox.tsx useSignOutGuard), beside what waits in the outbox, and what it clears when it does go, so no
// private draft is left for the next person on this device. Three places keep them:
// - the editor (views/NoteEdit.tsx): `parachute.editor-draft.v1:<vault>:<note | new | new:<folder>>` in localStorage (a new note's
//   vault is the one it goes into; begun on another vault's New, that one's key follows a \u0000), and
//   `parachute.draft.v1:<vault>:<note | new>` in sessionStorage while a sign-in step is away at the hub;
// - Capture (applets/capture.tsx): its `draft` in its own saved store for that vault;
// - Vault (applets/vault.tsx), which runs in one vault and opens notes of any: `draft:<vault>:new` and
//   `draft:<vault>:<note>` in its saved store in *whichever* vault it ran in, with `open:`, `view:` and `puts:` of it.
import { listVaults } from "./store";
import { subjectOf } from "../applet/grants";
import { deviceSaved } from "../shell/saved";
import { firstWords } from "./notes";
import { registerVaultForgetter } from "./forget";

export const EDITOR_DRAFT_PREFIX = "parachute.editor-draft.v1:";
export const RETURN_DRAFT_PREFIX = "parachute.draft.v1:";
/** Start now's words (views/StartNow.tsx), kept as the editor's are, at `<editor prefix><vault>:about-me`. */
export const ABOUT_ME = "about-me";

/** Where the editor keeps a new note's words: with the vault it goes `into`, so signing out of that vault asks about
 *  them and clears them. `from`: the vault whose New they were begun on (its New finds them again). */
export const newDraftKey = (into: string, folder: string, from: string) =>
  `${EDITOR_DRAFT_PREFIX}${into}:new${folder ? `:${folder}` : ""}${from === into ? "" : `${folder ? "" : ":"}\u0000${from}`}`;
/** Where the words begun on `from`'s New may be, most likely first: its own, those headed for another vault here, and
 *  those headed for it from a vault since signed out. */
export function newDraftKeys(folder: string, from: string): string[] {
  const held = listVaults().map((v) => v.key);
  const strays = newDraftKey(from, folder, "");
  return [newDraftKey(from, folder, from), ...held.filter((v) => v !== from).map((v) => newDraftKey(v, folder, from)),
    ...keysIn(local(), EDITOR_DRAFT_PREFIX, from).filter((k) => k.startsWith(strays) && !held.includes(k.slice(strays.length)))];
}

/** One unsaved draft, as the person would know it: what it is ("A new note", "A change to a note", "Capture") and its
 *  first words. `text` is the whole of it, to save as a file; `at`, where it is kept (one draft, one `at`). */
export type Draft = { what: string; words: string; text: string; at: string };

const textOf = (v: unknown): string => typeof v === "string" ? v : v && typeof v === "object" && typeof (v as { text?: unknown }).text === "string" ? (v as { text: string }).text : "";
const draftOf = (at: string, what: string, text: string): Draft | null => text.trim() ? { what, words: firstWords(text) || "", text, at } : null;

/** Does storage key `k` begin with `before + key + ":"` for this vault, and not for another whose key only begins with
 *  this one's? (A key is `name@host`, and a host may carry a port: `notes@hub.example` and `notes@hub.example:8443`.) */
const isOf = (k: string, before: string, key: string, others: readonly string[] = listVaults().map((v) => v.key)) =>
  k.startsWith(`${before}${key}:`) && !others.some((o) => o !== key && o.startsWith(`${key}:`) && k.startsWith(`${before}${o}:`));

/** Keys in a Storage of vault `key`, after `before`. */
function keysIn(storage: Storage | undefined, before: string, key: string): string[] {
  const out: string[] = [];
  try { if (storage) for (let i = 0; i < storage.length; i++) { const k = storage.key(i); if (k && isOf(k, before, key)) out.push(k); } } catch { /* no storage */ }
  return out;
}
const local = () => (typeof localStorage === "undefined" ? undefined : localStorage);
const session = () => (typeof sessionStorage === "undefined" ? undefined : sessionStorage);

/** A Vault-applet key about vault `key`, in the saved store of any vault it ran in. */
const vaultsOwn = (key: string) => (k: string) => isOf(k, "draft:", key) || isOf(k, "view:", key) || k === `open:${key}` || k === `puts:${key}`;
/** "A new note" for `draft:<vault>:new` (Vault) and the editor's `new` or `new:<folder>`; else a change to one. */
const whatOf = (rest: string) => (rest === ABOUT_ME ? "About me, from another AI" : rest === "new" || rest.startsWith("new:") ? "A new note" : "A change to a note");

/** Every unsaved draft that signing out of vault `key` would remove from this device: its own, wherever kept, and
 *  those Vault, running in it, kept of other vaults (its saved store goes with it: signOut.ts). A place that can't be
 *  read is passed over (never a refusal to sign out: what can be read is still named). `known`: leaves out what Vault
 *  here kept of a vault no longer signed in on this device. Signing out clears those everywhere (forgetDrafts), so only
 *  an older build left any; nothing here can open them to save or discard, and Leave, which refuses while a draft is
 *  there, would otherwise never go. */
export async function draftsFor(key: string, { known = false }: { known?: boolean } = {}): Promise<Draft[]> {
  const found: Draft[] = [];
  const editor = `${EDITOR_DRAFT_PREFIX}${key}:`;
  for (const k of keysIn(local(), EDITOR_DRAFT_PREFIX, key)) {
    let text = "";
    try { text = textOf(JSON.parse(local()!.getItem(k) ?? "null")); } catch { /* not a draft */ }
    const d = draftOf(k, whatOf(k.slice(editor.length)), text);
    if (d) found.push(d);
  }
  const saved = deviceSaved();
  const capture = await saved.read(subjectOf(key, "parachute:capture")).catch(() => ({}) as Record<string, unknown>);
  const c = draftOf(`${subjectOf(key, "parachute:capture")} draft`, "Capture", textOf(capture.draft));
  if (c) found.push(c);
  const vaults = listVaults();
  for (const v of vaults) {
    const all = await saved.read(subjectOf(v.key, "parachute:vault")).catch(() => ({}) as Record<string, unknown>);
    for (const [k, value] of Object.entries(all)) {
      if (v.key === key && k.startsWith("draft:")) {
        // Vault in this vault: each of its drafts, of any vault (another's said by name)
        const of = vaults.find((o) => isOf(k, "draft:", o.key, vaults.map((x) => x.key)));
        if (known && !of) continue;
        const what = of ? whatOf(k.slice(`draft:${of.key}:`.length)) : "A note";
        const d = draftOf(`${subjectOf(v.key, "parachute:vault")} ${k}`, of && of.key !== key ? `${what} in ${of.vault}` : what, textOf(value));
        if (d) found.push(d);
      } else if (v.key !== key && isOf(k, "draft:", key)) {
        const d = draftOf(`${subjectOf(v.key, "parachute:vault")} ${k}`, whatOf(k.slice(`draft:${key}:`.length)), textOf(value));
        if (d) found.push(d);
      }
    }
  }
  return found;
}

/** Signing out of vault `key`: every draft of it on this device goes, wherever it was kept (the editor's, Capture's
 *  with the rest of its store: signOut.ts; and what Vault, run in any other vault, kept of this one). Resolves when the
 *  saved stores are written. */
export async function forgetDrafts(key: string): Promise<void> {
  for (const k of keysIn(local(), EDITOR_DRAFT_PREFIX, key)) local()!.removeItem(k);
  for (const k of keysIn(session(), RETURN_DRAFT_PREFIX, key)) session()!.removeItem(k);
  const saved = deviceSaved();
  await Promise.all(listVaults().filter((v) => v.key !== key).map(async (v) => {
    const s = subjectOf(v.key, "parachute:vault");
    const all = await saved.read(s);
    const at = all.at as { vault?: unknown } | null | undefined;
    const drop: Record<string, null> = Object.fromEntries(Object.keys(all).filter(vaultsOwn(key)).map((k) => [k, null]));
    if (at && typeof at === "object" && at.vault === key) drop.at = null;
    if (Object.keys(drop).length) await saved.put(s, drop);
  }));
}

registerVaultForgetter("drafts", (scope) => forgetDrafts(scope.vaultKey));

/** Leaving `vault` refused while drafts kept with it aren't saved, in the person's words. `words`: each draft's first
 *  words too, for the shell's own screens only; an applet asking to leave is told how many and of what, never what
 *  they say. */
export function leaveRefusal(vault: string, ds: readonly Draft[], words = false): string {
  const one = ds.length === 1;
  const list = ds.map((d) => (words && d.words ? `${d.what.toLowerCase()} (“${d.words}”)` : d.what.toLowerCase())).join("; ");
  return `${one ? "A note kept with" : `${ds.length} notes kept with`} ${vault} ${one ? "isn't" : "aren't"} saved yet: ${list}. Save or discard ${one ? "it" : "them"}, then leave.`;
}
