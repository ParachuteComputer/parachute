// The shell's real answers to the frame (frameBridge.ts `HostDeps`), from what the shell holds.
import { onScreen } from "./appDeps";
import type { Decided, FrameApplet, FrameApplets, FrameViewer } from "../bridge/protocol";
import { OFFICIAL_NAMES, officialCopyOf, officialFace, officialId, officialNow as officialNowOf } from "../applet/parachuteSource";
import { copiedDay, newerThanCopy } from "../applet/mine";
import { appletsNow, refreshApplets } from "../applet/useApplets";
import { gateKnown, gateNow, selfTestRunning, whenGateKnown } from "../applet/selftest/run";
import { statusOf } from "../open/status";
import { readRoleTags } from "../open/roles";
import { clearDefault, defaultsFor, setDefault, VAULT } from "../open/defaults";
import { candidates, resolve } from "../open/resolve";
import { viewerHref } from "../open/paths";
import { carryMark, clearMark, markTap } from "../open/mark";
import { clientFor, keptClientFor, keptReaderFor } from "../vault/client";
import { messageOf, reachedNoOne } from "../vault/hooks";
import { inShell } from "../vault/oauth";
import { confirmLinkOut, confirmWrite, homeVault, type WriteAsk } from "./frameSource";
import { sheetRunsNow } from "../theme/store";
import { fullComponent, refreshComponents } from "../applet/useComponents";
import { addToHome, AddToHomeNeedsAdminError, endAddToHomeManage, hasAddToHomeManage, startAddToHomeManage } from "../applet/addToHome";
import { bringIn, readPointers } from "../applet/pointers";
import { isMine, whoseOf } from "../vault/whose";
import type { FrameComponents, FramePointer } from "../bridge/protocol";
import { originOf, listVaults, hostOf, type VaultRecord } from "../vault/store";
import { dismissVault, mayIn, newVaultsOn, opensAs, startAddVault } from "../vault/newVaults";
import { heldLevel } from "../vault/reach";
import { onCloud } from "../vault/onCloud";
import type { HostDeps } from "./frameBridge";
import { atFirstEntry } from "../ui/history";
import { newPlaces, notNow, pinNew } from "./newApplets";
import { addToGroup, barOwnIds, bundleMissing, bundleNewer, barNow, createGroup, moveGroup, moveGroupMember, openBundleNow, pinApplet, removeFromGroup, renameGroup, resolvedGroupsNow, startApplet, ungroup } from "./homeSettings";
import { offered, offersIn, offersOwn, namesApplet, type Bundle } from "./bundles";
import { chooseStart, forgetStart, START_WAIT_MS } from "./start";
import { parachutesNow } from "./parachutes";
import { goTo } from "../vault/hubPage";
import { attachedPicture, attachmentLists, bareName, checkListedAttachment, displayNameOfPath, FILE_MAX, mediaType, storagePath } from "../applet/files";
import { ContractError, ERROR_CODES, plain } from "../applet/contract";
import { deviceMediaCache } from "../vault/mediaCache";
import { saveFileOut } from "./device";

/** The bar and the home as the frame may see them, and the two changes it may ask for on a tap. A frame's tap can't
 *  tell which of its elements was tapped, so a frame of the person's (from their vault) only writes the settings note:
 *  its choice of a home is never also the person's choice on this device (start.ts), which their own tap on the screen
 *  the next start leads to makes. The built-in frame's "Open on start" is the app's own sheet, so it counts. */
export const homeNow = () => {
  const b = barNow();
  const bundle = openBundleNow(), h = homeVault();
  // the hub a source naming none means: the home's (or, while no home vault is held, the Parachute marked home)
  const homeHub = h ? originOf(h.issuer) : parachutesNow().find((p) => p.home)?.hub;
  // the app chosen here didn't load: made for a newer Parachute (its name), or malformed (null)
  const missing = bundleMissing(), newer = missing ? bundleNewer(missing) : null;
  const groups = resolvedGroupsNow();
  return { start: b.start ? { vault: b.start.vault, noteId: b.start.noteId } : null, bar: b.pins.map((p) => ({ vault: p.vault, noteId: p.noteId })),
    ...(groups.length ? { groups } : {}),
    parachutes: parachutesNow().map((p) => {
      // the person's vaults there this device doesn't read: for the list, the ones the open bundle would list applets
      // from (it ends with them, a tap each: T-476, his Library sat in one unseen); Notes reads every vault, so all
      const fresh = newVaultsOn(p.hub).filter((vault) => bundle.look === "notes" || homeHub === undefined || offersIn(bundle, { hub: originOf(p.hub), vault }, originOf(homeHub)));
      const lines = Object.fromEntries(fresh.flatMap((vault) => { const l = opensAs(p.hub, vault).line; return l ? [[vault, l]] : []; }));
      return { hub: p.hub, host: p.host, name: p.name, home: p.home, signedIn: p.vaults.length > 0, ...(fresh.length ? { fresh, lines } : {}) };
    }), ...(bundle.look === "notes" ? { look: "notes" as const, app: "simple" as const } : {}),
    ...(bundle.live ? { barTheirs: true as const } : {}), ...(() => { const own = barOwnIds(b.entries, bundle); return own.length ? { barOwn: own } : {}; })(), ...(missing ? (newer ? { notice: "bundle-newer" as const, noticeName: newer } : { notice: "bundle-record" as const }) : {}),
    ...(() => { const n = newPlaces(); return n.length ? { newApplets: n.map((x) => ({ vault: x.vault, noteId: x.noteId })) } : {}; })(),
    ...viewerNow(), ...officialNow(), ...(hasAddToHomeManage() ? { addEmbedReady: true as const } : {}) };
};
/** A home's copy of one of Parachute's own (the old Add Capture wrote these), listed beside Parachute's own: said so. */
function copyNote(rec: VaultRecord, manifestId: string): { note: string } | null {
  const home = homeVault(), of = officialCopyOf(manifestId);
  return of && home?.key === rec.key && offersOwn(openBundleNow(), of.name) ? { note: `your copy of Parachute's ${of.shown}` } : null;
}
/** Parachute's own applets, listed in the home (docs/design/PARACHUTE-SOURCE.md): from the app, never read from a vault. */
function officialNow(): { official?: FrameApplet[] } {
  const home = homeVault();
  if (!home || !openBundleNow().parachute) return {};
  const status = "ok" as const;
  const bundle = openBundleNow();
  return { official: OFFICIAL_NAMES.filter((n) => offersOwn(bundle, n)).map((n) => { const f = officialFace(n); return { noteId: officialId(n), path: f.name, vault: home.key, opens: [], status,
    manifest: { id: `parachute-${n}`, name: f.name, glyph: f.glyph, ...(f.note ? { note: f.note } : {}), screens: f.screens } }; }) };
}
/** Vault, Parachute's own (docs/design/PARACHUTE-SOURCE.md): where a record no other applet opens goes (docs/VAULT.md),
 *  whenever applets run here. */
function viewerNow(): { viewer?: FrameViewer } {
  const home = homeVault();
  if (!home) return {};
  // Parachute's own runs before the self-test is known (AppletScreen): always "ok"
  if (offersOwn(openBundleNow(), "vault")) return { viewer: { vault: home.key, noteId: officialId("vault"), status: "ok" } };
  // a bundle that leaves Parachute's own out: a copy of Vault the person keeps in their home, as before (its card asks)
  const a = appletsNow(home.key);
  const e = a?.state === "ok" ? a.found.entries.find((x) => x.manifest.id === "vault-view") : undefined;
  return e ? { viewer: { vault: home.key, noteId: e.noteId, status: statusOf(home.key, gateNow())(e) } } : {};
}
/** Whether a tap in the frame is asked about once more on the shell's own sheet: a frame of the person's own; or any,
 *  the built-in one too, while a stylesheet runs in it (kept or previewed: it could dress a screen to mislead a tap,
 *  Fable §3.3). Read at each call, never once: a sheet comes and goes while the frame runs. */
export const asksFirst = (from: "built-in" | "vault") => from === "vault" || sheetRunsNow();
/** For a frame of the person's own (or one a stylesheet dresses), a write into their vault is asked about once more on the shell's own sheet. */
const confirmed = (from: "built-in" | "vault", q: WriteAsk) => (asksFirst(from) ? confirmWrite(q) : Promise.resolve(true)).then((yes) => { if (!yes) throw new Error("not_allowed"); });
/** The same, once the home vault's applets have been read this session (so Vault, when it is there, is known). */
const homeRead = async () => {
  const home = homeVault();
  // read once if never read this session, or wait for the read already under way: a read that failed isn't asked
  // again here (each frame's reload of the home would ask it again, and each failure would set off another)
  const was = home ? appletsNow(home.key) : undefined;
  // never long: a slow hub or self-test leaves Vault unknown (the plain views, with their line), as a start does
  const read = (async () => { if (home && (!was || was.state === "loading")) await refreshApplets(home).catch(() => false); await whenGateKnown(); })();
  await Promise.race([read, new Promise((r) => setTimeout(r, START_WAIT_MS))]);
  return homeNow();
};
const homeDeps = (from: "built-in" | "vault"): HostDeps["home"] => ({
  get: homeRead,
  bringIn: async (vault, noteId) => { await confirmed(from, { title: "Bring this into your Parachute?", body: "Your frame asks to write a pointer to it in your main vault. Nothing of it runs until you allow it.", act: "Bring it in" }); await bringThingIn(vault, noteId); },
  addEmbed: async (vault, noteId, stepUp) => {
    await confirmed(from, { title: "Add this to your home?", body: "Your frame asks to put this component on your home applet's page. It asks before it runs.", act: "Add to home" });
    try {
      return await addToHome(vault, noteId);
    } catch (e) {
      // only a frame that can step up gets the answer; any other keeps "added" / "already" or an error, as before
      if (e instanceof AddToHomeNeedsAdminError && stepUp) return { needsAdmin: e.vault };
      throw e;
    }
  },
  addEmbedAdmin: async (vault, noteId) => {
    await confirmed(from, { title: "Allow temporary admin for Add to home?", body: "Your frame asks to open your Parachute for temporary admin permission so it can add this component to your home applet.", act: "Continue" });
    await goTo(await startAddToHomeManage(vault, noteId));
  },
  endAddEmbedManage: () => { endAddToHomeManage(); },
  addVault: async (hub, vault) => {
    // only a vault the shell itself found on offer: the sheet below never words what a frame made up
    if (!newVaultsOn(hub).includes(vault)) throw new Error("not_allowed");
    await confirmed(from, { title: `Add ${vault}?`, body: `Your frame asks to add the vault ${vault} from ${hostOf(hub)}. Your Parachute asks you to approve it first, unless you already have.`, act: "Add it" });
    await goTo(await startAddVault(hub, vault));
  },
  dismissVault: (hub, vault) => dismissVault(hub, vault),
  // pinning one the person's AI just made answers it too (shell/newApplets.ts)
  pin: (vault, noteId, on) => (on && newPlaces().some((n) => n.vault === vault && n.noteId === noteId) ? pinNew(vault, noteId) : pinApplet(vault, noteId, on)),
  // only one the bar shows as New: a frame can't write anything else into the settings note
  notNow: async (vault, noteId) => { if (!newPlaces().some((n) => n.vault === vault && n.noteId === noteId)) throw new Error("not_allowed"); await notNow(vault, noteId); },
  start: async (vault, noteId) => {
    // read once: a sheet turned off while the person answers doesn't make an asked change this device's choice
    const asked = asksFirst(from);
    await confirmed(from, noteId === null
      ? { title: "Clear your start applet?", body: "Your frame asks to stop opening a start applet automatically.", act: "Clear" }
      : { title: "Change your start applet?", body: "Your frame asks to change the applet Parachute opens at start.", act: "Change" });
    await startApplet(vault, noteId);
    if (noteId === null) forgetStart(); else if (!asked) chooseStart(vault, noteId);
  },
  groupCreate: async (name, places) => { await confirmed(from, { title: "Create a group?", body: "Your frame asks to create an applet group in your setup.", act: "Create group" }); await createGroup(name, places); },
  groupAdd: async (index, name, vault, noteId) => { await confirmed(from, { title: "Change your groups?", body: "Your frame asks to add an applet to a group in your setup.", act: "Add" }); await addToGroup({ index, name }, vault, noteId); },
  groupRemove: async (index, name, vault, noteId) => { await confirmed(from, { title: "Change your groups?", body: "Your frame asks to remove an applet from a group in your setup.", act: "Remove" }); await removeFromGroup({ index, name }, vault, noteId); },
  groupRename: async (index, name, to) => { await confirmed(from, { title: "Rename a group?", body: "Your frame asks to rename an applet group in your setup.", act: "Rename" }); await renameGroup({ index, name }, to); },
  groupMove: async (index, name, by) => { await confirmed(from, { title: "Reorder your groups?", body: "Your frame asks to reorder applet groups in your setup.", act: "Reorder" }); await moveGroup({ index, name }, by); },
  groupMoveMember: async (index, name, vault, noteId, by) => { await confirmed(from, { title: "Reorder a group?", body: "Your frame asks to reorder applets in a group in your setup.", act: "Reorder" }); await moveGroupMember({ index, name }, vault, noteId, by); },
  groupDelete: async (index, name) => { await confirmed(from, { title: "Ungroup?", body: "Your frame asks to ungroup an applet group in your setup.", act: "Ungroup" }); await ungroup({ index, name }); },
});

async function applets(rec: VaultRecord, fresh: boolean): Promise<FrameApplets> {
  // statuses are judged once the self-test's facts are known, so a note never opens plain only because the app had
  // not finished starting
  await whenGateKnown();
  // at a tap (`fresh`), as the hub has them now: if that read fails, no applet opens the note this time
  const ok = fresh || !appletsNow(rec.key) ? await refreshApplets(rec, fresh) : true;
  const e = appletsNow(rec.key);
  if (!ok || e?.state !== "ok") return { ok: false, error: e?.state === "error" ? e.error : "the applets couldn't be read", ...(e?.state === "error" && (e.failure === "offline" || e.failure === "refused") ? { why: e.failure } : {}) };
  const status = statusOf(rec.key, gateNow());
  // only what the open bundle offers (shell/bundles.ts): listing is all it decides; what runs is still each applet's card
  const app = openBundleNow(), home = homeVault();
  const held = { hub: originOf(rec.issuer), vault: rec.vault };
  const inApp = (a: { noteId: string; path: string }) => !home || offered(app, held, a, originOf(home.issuer));
  // a copy Make it mine made (applet/mine.ts), in the home: whose it was, and whether Parachute's is newer now. Said
  // "copied from Parachute's" only while its code is still Parachute's (a record can claim `copied_from`; the code
  // is what counts, and a changed one asks with its card like any applet)
  const copies = new Map(await Promise.all(e.found.entries.filter((a) => a.copiedFrom && home?.key === rec.key).map(async (a) => {
    const cf = a.copiedFrom!, now = await officialNowOf(cf.applet);
    return [a.noteId, { of: officialFace(cf.applet).name, at: cf.at, newer: newerThanCopy(cf, now), same: !!a.shipped }] as const;
  })));
  const unreadable = e.found.unreadable.filter(inApp);
  return {
    ok: true, skipped: e.found.skipped,
    ...(unreadable.length ? { unreadable } : {}),
    entries: e.found.entries.filter(inApp).map((a) => { const copy = copies.get(a.noteId); return { noteId: a.noteId, path: a.path, vault: a.vault, opens: a.opens, status: status(a),
      ...(a.made?.at ? { made: a.made.at } : {}), ...(copy ? { copy: { of: copy.of, at: copy.at, newer: copy.newer } } : {}), ...(a.parent ? { parent: { noteId: a.parent.noteId, name: a.parent.name } } : {}),
      manifest: { id: a.manifest.id, name: a.manifest.name, glyph: a.manifest.glyph, ...(copy?.same ? { note: `yours, copied from Parachute's${copy.at ? ` ${copiedDay(copy.at)}` : ""}` } : copyNote(rec, a.manifest.id) ?? (a.manifest.note ? { note: a.manifest.note } : {})), screens: a.manifest.screens } }; }),
  };
}

/** How long the shell waits at a tap for what it decides on (vaultAtTap) before leaving it to the note's route. */
export const AT_TAP_MS = 300;
/** The person's choices for a vault: the open bundle's, and this device's "Always" over them. */
const defaultsNow = (vault: string): Record<string, string> => ({ ...appDefaults(vault), ...defaultsFor(vault) });

/** Where a tap on a note's address (`/v/<vault>/n/<id>`) leads, when that can be decided at the tap from what this device
 *  read before (the copies, vault/readCache.ts) and it is Parachute's own Vault: the note opens there at once, without
 *  the note's route (a sealed frame of its own, which reads the note and the applets from the hub first). Only for a
 *  note no applet claims as the copies have it, decided as the note's route decides (open/resolve.ts), and only for
 *  Parachute's own Vault, whose code is the app's: an old copy can then only show the note in Vault, never run an
 *  applet. Anything else (an applet claims it, the person chose, a line to show, a read that fails, the self-test not
 *  known yet): null, and the note's route decides on the applets as the hub has them now. */
export async function vaultAtTap(href: string): Promise<string | null> {
  const m = /^\/v\/([^/?#]+)\/n\/([^/?#]+)$/.exec(href);
  if (!m) return null;
  let key: string, id: string;
  try { key = decodeURIComponent(m[1]); id = decodeURIComponent(m[2]); } catch { return null; }
  const rec = listVaults().find((v) => v.key === key);
  const viewer = viewerNow().viewer;
  if (!rec || !viewer || viewer.status !== "ok" || viewer.noteId !== officialId("vault") || !gateKnown() || selfTestRunning()) return null;
  try {
    // never long: a read the copies can't answer (a note never read here) leaves it to the note's route, before the tap
    // wears off
    let timer: ReturnType<typeof setTimeout> | undefined;
    const got = await Promise.race([Promise.all([keptClientFor(rec).getNote(id), readRoleTags(keptClientFor(rec)), applets(rec, false)]), new Promise<null>((r) => { timer = setTimeout(() => r(null), AT_TAP_MS); })])
      .finally(() => clearTimeout(timer));
    if (!got) return null;
    const [note, roles, list] = got;
    if (!note || typeof note.id !== "string" || !list.ok) return null;
    // what its types are beneath wasn't known when it was read (vault/typeParents.ts): an applet may claim it
    if ((note as { type_ancestors?: string[][] | null }).type_ancestors === null) return null;
    const decision = resolve(candidates(note, list.entries, (e) => e.status, roles), defaultsNow(rec.key));
    return decision.kind === "vault" && !decision.line ? viewerHref(viewer, rec.key, note.id) : null;
  } catch { return null; }
}

// ── other Parachutes in the person's own (docs/design/EMBED.md) ──

/** This device's vault for a pointer's hub and vault, if it holds it. */
const heldFor = (hub: string, vault: string) => listVaults().find((v) => originOf(v.issuer) === hub && v.vault === vault) ?? null;

/** Bring an applet or a component of someone else's vault in: a pointer in the home vault, pinned to its code as read now. */
export async function bringThingIn(vault: string, noteId: string): Promise<void> {
  const rec = listVaults().find((v) => v.key === vault);
  if (!rec) throw new Error("This device doesn't hold that vault.");
  if (isMine(rec)) throw new Error("It's in a vault of yours already.");
  // an applet is pinned to its code as read now, with what it imports: never a copy kept from before, and never the
  // plain hash a read that couldn't reach its imports leaves (it would say `changed` once they're read)
  const fresh = await refreshApplets(rec, true);
  const unreachable = () => new Error(`${rec.vault} can't be reached right now, so this can't be brought in.`);
  const a = appletsNow(rec.key);
  const e = a?.state === "ok" ? a.found.entries.find((x) => x.noteId === noteId) : undefined;
  if (e) {
    if (!fresh) throw unreachable();
    if (e.importsError) throw new Error(`«${e.manifest.name}» can't be brought in: ${e.importsError.replace(/\.$/, "")}.`);
    await bringIn(rec, noteId, { kind: "applet", id: e.manifest.id, name: e.manifest.name, code: e.keys.html });
    return;
  }
  // a component reads itself in full, whether or not the vault's applets could be listed
  const c = await fullComponent(rec, noteId).catch((err: unknown) => { throw reachedNoOne(err) ? unreachable() : err; });
  await bringIn(rec, noteId, { kind: "component", id: c.component.id, name: c.component.name, code: c.hash });
}

async function components(rec: VaultRecord): Promise<FrameComponents> {
  const r = await refreshComponents(rec);
  if (r.state !== "ok") return { ok: false, error: r.error };
  return { ok: true, entries: r.entries.map((c) => ({ noteId: c.noteId, path: c.path, id: c.component.id, name: c.component.name, glyph: c.component.glyph, ...(c.component.note ? { note: c.component.note } : {}), props: { ...c.component.props } })) };
}

/** The home vault's pointers, each found on this device. */
async function pointers(): Promise<FramePointer[]> {
  await whenGateKnown();
  const list = await readPointers().catch(() => []);
  const mode = gateNow();
  return Promise.all(list.map(async ({ noteId, pointer: p }) => {
    let host = p.hub;
    try { host = new URL(p.hub).host; } catch { /* as written */ }
    const base: FramePointer = { noteId, kind: p.kind, id: p.id, name: p.name, from: { vault: p.vault, host }, record: p.record, at: null };
    const rec = heldFor(p.hub, p.vault);
    if (!rec) return base;
    if (p.kind !== "applet") return { ...base, at: rec.key };
    if (appletsNow(rec.key)?.state !== "ok") await refreshApplets(rec);
    const a = appletsNow(rec.key);
    const e = a?.state === "ok" ? a.found.entries.find((x) => x.noteId === p.record) : undefined;
    return e ? { ...base, at: rec.key, glyph: e.manifest.glyph, status: statusOf(rec.key, mode)(e), changed: e.keys.html !== p.code } : { ...base, at: rec.key };
  }));
}

/** A choice the frame may store: the vault view or one of the vault's applets as last read, for a tag-like type, and
 *  no more than a few hundred per vault (they share the device's storage with the sign-ins). */
export const MAX_DEFAULTS = 200;
const TYPE = /^[a-z0-9][a-z0-9_-]*(?:\/[a-z0-9][a-z0-9_-]*)*$/;
function setChoice(vault: string, type: string, choice: string | null) {
  if (choice === null) { clearDefault(vault, type); return; }
  const a = appletsNow(vault);
  if (!TYPE.test(type) || (choice !== VAULT && !(a?.state === "ok" && a.found.entries.some((e) => e.noteId === choice)))) throw new Error("That isn't a choice this vault has.");
  const cur = defaultsFor(vault);
  if (!(type in cur) && Object.keys(cur).length >= MAX_DEFAULTS) throw new Error("Too many choices kept for this vault.");
  setDefault(vault, type, choice);
}

/** What the open bundle's record says opens each kind of note in this vault (its `opens`), as the device's choices are
 *  kept: an applet's note id here, or "vault" for the plain view. The device's own "Always" wins over it. A choice
 *  naming an applet this device hasn't read, or one that doesn't open that kind, is left out. */
export function appDefaults(vault: string, app: Bundle = openBundleNow()): Record<string, string> {
  const rec = listVaults().find((v) => v.key === vault), home = homeVault();
  if (!rec || !home || !app.opens.length) return {};
  const a = appletsNow(vault);
  const out: Record<string, string> = {};
  for (const o of app.opens) {
    if ((o.hub ?? app.hubOf ?? originOf(home.issuer)) !== originOf(rec.issuer) || o.vault !== rec.vault || o.type in out) continue;
    if (o.applet === null) { out[o.type] = VAULT; continue; }
    const held = { hub: originOf(rec.issuer), vault: rec.vault };
    const e = a?.state === "ok" ? a.found.entries.find((x) => namesApplet(o.applet!, x) && x.opens.some((y) => y.type === o.type) && offered(app, held, x, originOf(home.issuer))) : undefined;
    if (e) out[o.type] = e.noteId;
  }
  return out;
}

/** Open a link outside the app: the system's browser (or mail, or phone) in the shell, a new tab on the web. */
async function openOut(url: string) {
  if (inShell()) { const { openUrl } = await import("@tauri-apps/plugin-opener"); await openUrl(url); }
  else window.open(url, "_blank", "noopener,noreferrer");
}

/** What each history entry's note route decided, for the session: a frame may be made afresh (a new frame, a start, a
 *  page loaded again), and a return to an entry must not decide again (it would send the person on to the applet a
 *  second time). */
const decisions = new Map<string, Decided>();
export const decidedFor = (key: string): Decided | undefined => decisions.get(key);
function decide(key: string, kind: Decided) {
  decisions.set(key, kind);
  if (decisions.size > 500) decisions.delete(decisions.keys().next().value!);
}

/** A tap counts for the frame only while the frame has the focus and is on screen: a tap inside it gives it the focus,
 *  and a tap on a shell screen just before the frame was shown again (Back from Settings) doesn't; kept hidden behind
 *  a shell screen (FrameArea.tsx), it gets no tap however it came to hold the focus. */
const tapIn = (frame: () => HTMLIFrameElement | null) => () => {
  const f = frame();
  return (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation?.isActive === true && !!f && onScreen(f) && document.activeElement === f;
};

/** `from`: a frame of the person's (from their vault) asks the shell before it opens an address outside the app. */
export function shellDeps(go: (to: string, replace: boolean) => void, frame: () => HTMLIFrameElement | null, from: "built-in" | "vault", shown: () => boolean): HostDeps {
  const attLists = attachmentLists((key) => {
    const [vaultKey, id] = JSON.parse(key) as [string, string];
    const r = listVaults().find((v) => v.key === vaultKey);
    if (!r) throw new Error("This device doesn't hold that vault.");
    return clientFor(r).listAttachments(id);
  });
  // the list as read a moment ago, or read again when it doesn't name the file (an applet just attached it)
  const listNaming = async (rec: VaultRecord, id: string, want: string) => {
    const key = JSON.stringify([rec.key, id]);
    const was = await attLists(key, () => {});
    return was.some((a) => plain(a) && a.path === want) ? was : attLists(key, () => {}, true);
  };
  return {
    shown,
    vaults: listVaults,
    client: clientFor,
    kept: keptReaderFor,
    roles: (rec) => readRoleTags(keptClientFor(rec)),
    applets,
    defaults: { get: defaultsNow, set: setChoice },
    home: homeDeps(from),
    pointers,
    components,
    whose: whoseOf,
    homeKey: () => homeVault()?.key ?? null,
    level: heldLevel,
    may: (r) => (isMine(r) ? null : mayIn(originOf(r.issuer), r.vault)),
    cloud: (r) => onCloud(r) || r.door === "cloud",
    go,
    here: () => location.pathname,
    // one step back, or the launcher on the first entry (a start, a link from outside): never out of the app from a screen's Back
    back: () => { if (!atFirstEntry()) history.back(); else go("/", true); },
    decide,
    tapNow: tapIn(frame),
    mark: { tap: markTap, carry: carryMark, clear: clearMark },
    copy: (text) => navigator.clipboard?.writeText(text).then(() => true, () => false) ?? Promise.resolve(false),
    openOut: (url) => (asksFirst(from) ? confirmLinkOut(url) : Promise.resolve(true)).then(async (yes) => { if (yes) await openOut(url); return yes; }).catch(() => false),
    async file(rec, id, path) {
      const want = storagePath(path);
      if (!want) throw new Error("not attached to this record");
      const list = await listNaming(rec, id, want);
      checkListedAttachment(want, list, { sounds: false, text: false });
      const cache = deviceMediaCache();
      return cache.resolve(rec.key, want, { isImage: true, kind: "image" }, async () => {
        const res = await attachedPicture(
          want,
          list,
          (p) => clientFor(rec).fetchAttachmentBlob(`/api/storage/${p.split("/").map(encodeURIComponent).join("/")}`),
          (e) => (e instanceof ContractError ? e : new ContractError(ERROR_CODES.failed, e instanceof Error ? e.message : "failed")),
        );
        return { type: res.type, bytes: res.bytes };
      });
    },
    async saveFile(rec, id, path) {
      const want = storagePath(path);
      if (!want) throw new Error("not attached to this record");
      const list = await listNaming(rec, id, want);
      const att = list.find((a): a is Record<string, unknown> => plain(a) && a.path === want);
      if (!att) throw new Error("not attached to this record");
      const listedSize = typeof att.size === "number" ? att.size : typeof att.byteSize === "number" ? att.byteSize : null;
      if (listedSize !== null && listedSize > FILE_MAX) throw new Error("This file is over 25 MB.");
      // under the stored file's own name (its extension the one it is served by), never one the frame picks
      const fileName = bareName(typeof att.filename === "string" && att.filename ? att.filename : displayNameOfPath(want));
      // a frame of the person's (from their vault) asks the person first, as a link out of it does, before anything is read
      if (asksFirst(from) && !(await confirmWrite({ title: `Save ${fileName}?`, body: `Into your Downloads, from ${rec.vault}.`, act: "Save" }))) throw new Error("not_allowed");
      const blob = await clientFor(rec).fetchAttachmentBlob(`/api/storage/${want.split("/").map(encodeURIComponent).join("/")}`);
      if (blob.size > FILE_MAX) throw new Error("This file is over 25 MB.");
      const bytes = await blob.arrayBuffer();
      const mime = mediaType(blob.type) ?? mediaType(att.mimeType ?? att.mime_type) ?? "application/octet-stream";
      return { saved: await saveFileOut(fileName, bytes, mime) };
    },
    message: messageOf,
  };
}
