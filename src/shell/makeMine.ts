// Make it mine, and Go back (applet/mine.ts; docs/design/PARACHUTE-SOURCE.md "Make it mine"). Each is one tap on the
// shell's own sheet (views/MineSheet.tsx), never a frame's or an applet's: the copy is written into the person's home
// vault by the app, and nothing is signed or allowed (the copy runs with no card while it is Parachute's own code).
//   Make it mine   writes the copy (`Parachute/Applets/Vault`, or the next path free) with `copied_from`, then puts it where
//                  Parachute's was on the open bundle's bar, and makes it the home applet when Parachute's was the home.
//   Go back        puts Parachute's on the bar again where the copy was. The copy stays, unpinned, in Applets.
import { VaultClient } from "@openparachute/surface-client";
import { BUNDLED, officialId, officialNow, officialPath, SIMPLE_HOME, type OfficialName } from "../applet/parachuteSource";
import { copyFilesOf, copyNoteOf, freePath, MINE_NAMES } from "../applet/mine";
import { appletsNow, refreshApplets } from "../applet/useApplets";
import { stripExt } from "../applet/contract";
import { APPLETS_FOLDER } from "../applet/tiers";
import { clientFor } from "../vault/client";
import { endManageFor, manageHeld } from "../vault/manage";
import { markWritten } from "../vault/readCache";
import { recordsFetch } from "../vault/records";
import { askManage } from "../vault/signInFlow";
import { vaultUrlOf, type VaultRecord } from "../vault/store";
import { isMine } from "../vault/whose";
import { homeFace, isAppPlace, type BarEntry } from "./bundles";
import { find, NEW_PERSON_WRITES, newPersonView, openBundleNow, placeFor, swapOnBar, type Place } from "./homeSettings";
import { homeVault } from "./frameSource";
import { chooseStart, forgetStart } from "./start";

/** Identifier for the temporary managing sign-in requested by Make it mine (never usable by any applet). */
export const MAKE_MINE_MANAGE = "shell:make-mine";

/** Thrown when the hub wants the home's admin (`applet_needs_admin`) to write the copy. `given`: a permission was held
 *  and the hub still asked (approved on its page without admin ticked), so the sheet says to tick it. */
export class MakeMineNeedsAdminError extends Error {
  readonly vault: string;
  readonly given: boolean;
  constructor(vault: string, given = false) {
    super(`Making this applet yours needs temporary admin permission on ${vault}.`);
    this.name = "MakeMineNeedsAdminError";
    this.vault = vault;
    this.given = given;
  }
}

/** Does this vault error say an applet takes admin (`applet_needs_admin`, core #317)? The client carries the hub's
 *  error_type, and names it in its message too. */
export function isAppletNeedsAdmin(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  if ((err as { errorType?: unknown }).errorType === "applet_needs_admin") return true;
  return err instanceof Error && /\bapplet_needs_admin\b/.test(err.message);
}

/** Is the admin asked for on the sheet held for the home now (MineSheet says the next tap finishes)? */
export function hasMakeMineManage(): boolean {
  const home = homeVault();
  return !!home && !!manageHeld(home, MAKE_MINE_MANAGE);
}

/** End the admin asked for on the sheet (the sheet went without using it). One admin is held per vault (manage.ts
 *  holdManage), so asking for this one ends one Sharing held for the home. */
export function endMakeMineManage(): void {
  endManageFor(MAKE_MINE_MANAGE);
}

/** Start the hub's managing sign-in (`vault:<home>:admin`) so Make it mine can write the copy and land right back on MineSheet. */
export async function startMakeMineManage(which: OfficialName, currentHref = window.location.href): Promise<string> {
  const home = homeVault();
  if (!home || !isMine(home)) throw new Error("Make it mine copies into your main vault, and this device has none of yours yet.");
  const u = new URL(currentHref, window.location.origin);
  const back = /^\/v\/[^/]+\/a\/[^/]+$/.test(u.pathname)
    ? (() => { u.searchParams.set("mine", "1"); return `${u.pathname}${u.search}`; })()
    : `${officialPath(home.key, which)}?mine=1`;
  return askManage(home, back, MAKE_MINE_MANAGE);
}

/** One-shot client using a held temporary managing token (never refreshes or overwrites the vault's everyday token). */
const adminClientFor = (rec: VaultRecord, accessToken: string) =>
  new VaultClient({ vaultUrl: vaultUrlOf(rec), accessToken, fetchImpl: recordsFetch() });

/** Does this bar entry stand for Parachute's own `name`: its place on the bar (`shipped`), the home screen when the
 *  home is it (Vault), Connect's own, or a pin of it. */
export function standsFor(e: BarEntry, name: OfficialName, homeIsVault: boolean): boolean {
  if (!isAppPlace(e)) return e.applet === officialId(name);
  if ("shipped" in e) return e.shipped === name;
  if (e.screen === "home") return homeIsVault && name === SIMPLE_HOME;
  // (Connect an AI is a screen of the app's own, never an applet to copy)
  return false;
}

/** The copy's note, made: where it is. Then the bar: the copy where Parachute's was. A bar someone else offers (theirs
 *  to change) keeps what it has; the copy is still in Applets. */
export async function makeMine(name: OfficialName): Promise<{ vault: string; noteId: string; onBar: boolean }> {
  // the admin asked for on the sheet lasts this one tap, whatever comes of it
  try { return await copyAndPlace(name); } finally { endManageFor(MAKE_MINE_MANAGE); }
}

async function copyAndPlace(name: OfficialName): Promise<{ vault: string; noteId: string; onBar: boolean }> {
  if (!MINE_NAMES.includes(name)) throw new Error("That one can't be made your own.");
  if (newPersonView()) throw new Error(NEW_PERSON_WRITES);
  const home = homeVault();
  if (!home || !isMine(home)) throw new Error("Make it mine copies into your main vault, and this device has none of yours yet.");
  const c = clientFor(home);
  // a copy already there that is still Parachute's code (a tap before, whose bar change didn't land): that one, not another
  // (as the hub has them now: one kept from before may have been deleted since)
  await refreshApplets(home, true).catch(() => false);
  const read = appletsNow(home.key);
  const had = read?.state === "ok" ? read.found.entries.find((e) => e.copiedFrom?.applet === name && e.shipped) : undefined;
  let made: { id: string; path: string };
  if (had) made = { id: had.noteId, path: had.path };
  else {
    const o = await officialNow(name);
    // the record's own path under Parachute/Applets/, or the next one free (an older copy, or a note of the person's, may be there)
    const baseName = stripExt(BUNDLED[name].record.path).replace(/^(?:Parachute\/)?Applets\//i, "");
    const taken = new Set((await c.queryNotes({ pathPrefix: APPLETS_FOLDER, limit: 500 })).map((n) => (n as { path?: string }).path ?? ""));
    const note = copyNoteOf(o, freePath(`${APPLETS_FOLDER}${baseName}`, taken), new Date());
    // its own files first (a folder applet), so the copy never runs without them; a write that fails takes back the
    // files already written, so the next tap finds the path free again
    const wrote: string[] = [];
    // on a hub where an applet takes admin (core #317), the admin the sheet asked for writes it (startMakeMineManage)
    const held = manageHeld(home, MAKE_MINE_MANAGE);
    const writer = held ? adminClientFor(home, held.access) : c;
    try {
      for (const f of copyFilesOf(o, note.path)) wrote.push((await writer.createNote(f as Parameters<typeof c.createNote>[0])).id);
      made = { id: (await writer.createNote(note as Parameters<typeof c.createNote>[0])).id, path: note.path };
    } catch (e) {
      for (const id of wrote) await writer.deleteNote(id).catch(() => c.deleteNote(id)).catch(() => {});
      // the hub asks for admin: the sheet's step. With a permission held, one the hub no longer takes (401) is asked
      // again; one it took that still isn't admin (approved with admin unticked) is asked again, saying to tick it
      if (isAppletNeedsAdmin(e)) throw new MakeMineNeedsAdminError(home.vault, !!held);
      if (held && (e as { status?: unknown } | null)?.status === 401) throw new MakeMineNeedsAdminError(home.vault);
      throw e;
    } finally {
      if (held) markWritten(home.key);
    }
    await refreshApplets(home).catch(() => false);
  }
  const copy = placeFor(home, stripExt(made.path));
  const bundle = openBundleNow();
  const homeIsVault = homeFace(bundle).vault;
  let onBar = false, wasHome = false;
  if (!bundle.live) {
    try {
      onBar = await swapOnBar((e) => { const hit = standsFor(e, name, homeIsVault); if (hit && isAppPlace(e) && "screen" in e) wasHome = true; return hit; }, copy,
        (was) => (wasHome || (was && was.applet === officialId(name)) ? copy : undefined));
    } catch (e) {
      // the copy is made; only the bar wasn't changed (a tap again uses this copy)
      throw new Error(`Your copy is in Applets, but your bar couldn't be changed: ${e instanceof Error ? e.message.replace(/\.$/, "") : "it wasn't saved"}. Try again to put it there.`);
    }
  }
  if (wasHome) chooseStart(home.key, made.id);
  return { vault: home.key, noteId: made.id, onBar };
}

/** Go back: Parachute's own where the copy is on the bar (the home again, when the copy was the home). The copy stays. */
export async function goBack(name: OfficialName, copy: { vault: string; noteId: string }): Promise<void> {
  if (newPersonView()) throw new Error(NEW_PERSON_WRITES);
  const home = homeVault();
  if (!home) throw new Error("There's no main vault yet.");
  const bundle = openBundleNow();
  if (bundle.live) throw new Error(`${bundle.name} is offered by someone else: its bar is theirs.`);
  const homeIsVault = homeFace(bundle).vault && name === SIMPLE_HOME;
  const names = (p: Place | null) => { const f = p ? find(p) : null; return !!f && f.vault === copy.vault && f.noteId === copy.noteId; };
  let wasHome = false;
  const original: BarEntry = homeIsVault ? { screen: "home" } : placeFor(home, officialId(name));
  // (a copy that was unpinned: Parachute's goes back on the bar all the same, first where it was the home)
  await swapOnBar((e) => !isAppPlace(e) && names(e), original, (was) => {
    if (!names(was)) return undefined;
    wasHome = true;
    return homeIsVault ? null : placeFor(home, officialId(name));
  }, homeIsVault ? "first" : "last");
  if (wasHome) forgetStart();
}
