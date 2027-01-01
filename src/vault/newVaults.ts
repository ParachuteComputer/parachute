// The person's vaults on a Parachute that this device doesn't read (docs/design/SCOPES.md): the sign-in reads only the
// home, so every other vault the hub listed, and any made there later (docs/design/ONE-SIGN-IN.md, "A vault made
// later"), is one quiet line on the launcher, "Open <vault>", and a tap asks the hub to read that one vault.
//
// Which vaults the person reaches is asked the way the sign-in asks it: with the key, the hub's own `list-vaults` (signed
// by the shell); without one, the hub's public list of its vaults, and only on a hub where the sign-in found the person
// reaches every vault (they run it: `every` below). A hub where neither holds (a member's, without a key) is not asked.
// Asked when the app opens and each time the launcher shows, at most once a minute per hub: no timer.
// Kept on this device, never in a record: what the hub last listed, which hubs the person reaches every vault of, and the
// vaults they waved away (Not now, or signed out of on purpose), so those don't come back.
import { beginSignIn, dropPending } from "./oauth";
import { CLOUD, describe, everyVault, listedFrom } from "./parachute";
import { readHosted } from "./hosted";
import { isVaultName, MAX_VAULTS } from "./address";
import type { ElsewhereRow, SharedRow } from "./parachute";
import { findVault, listVaults, originOf, runsCloudWorkers } from "./store";
import { withCurrentToken } from "./client";
import { isMine, whoseSaid } from "./whose";
import { keySignIn, keysHere, listWithKey, type Refusal } from "../key/key";
import { registerVaultForgetter } from "./forget";

export const NEW_VAULTS_KEY = "parachute.newvaults.v1";
/** At most this often per hub. */
export const RELIST_MS = 60_000;
/** `every`: hubs where the person reaches every vault (the public list is theirs to read); `admin`: hubs where the key's
 *  own listing found them the hub's admin (core's `covered: "all"` for a key is an admin's only); `ran`: hubs where a
 *  sign-in to a Parachute they said is theirs found them reaching every vault, one with no one else in it (signInFlow,
 *  T-700 R3 P2-3), kept apart so a key the hub doesn't know never takes it back. What "yours" is inferred from
 *  (`opensAs`). */
type Kept = { every: string[]; admin: string[]; ran: string[]; dismissed: string[]; listed: Record<string, string[]>;
  /** What the last sign-in's listing said was shared with the person (Parachute Cloud's `shared` rows, T-476), by hub:
   *  the vaults on that hub, and those on another Parachute; and the hub's front door (where its account pages are). */
  shared: Record<string, SharedRow[]>; elsewhere: Record<string, ElsewhereRow[]>; front: Record<string, string> };

const read = (): Kept => {
  try {
    const v = JSON.parse(localStorage.getItem(NEW_VAULTS_KEY) ?? "null") as Partial<Kept> | null;
    const strs = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string").slice(-500) : []);
    const listed: Record<string, string[]> = {};
    if (v?.listed && typeof v.listed === "object" && !Array.isArray(v.listed)) for (const [h, names] of Object.entries(v.listed).slice(0, 50)) listed[h] = strs(names);
    const level = (x: unknown): "read" | "write" => (x === "write" ? "write" : "read");
    const byHub = <T>(raw: unknown, row: (x: Record<string, unknown>) => T | null): Record<string, T[]> => {
      const out: Record<string, T[]> = {};
      if (raw && typeof raw === "object" && !Array.isArray(raw)) for (const [h, rows] of Object.entries(raw).slice(0, 50)) {
        out[h] = (Array.isArray(rows) ? rows : []).slice(0, MAX_VAULTS).flatMap((x) => { const r = x && typeof x === "object" ? row(x as Record<string, unknown>) : null; return r ? [r] : []; });
      }
      return out;
    };
    const shared = byHub<SharedRow>(v?.shared, (x) => (isVaultName(x.name) ? { name: x.name, level: level(x.level), may: level(x.may), ...(x.toWrite === true ? { toWrite: true } : {}) } : null));
    const elsewhere = byHub<ElsewhereRow>(v?.elsewhere, (x) => (isVaultName(x.name) && typeof x.ref === "string" && typeof x.door === "string" ? { name: x.name, ref: x.ref, door: x.door, may: level(x.may) } : null));
    const front: Record<string, string> = {};
    if (v?.front && typeof v.front === "object" && !Array.isArray(v.front)) for (const [h, o] of Object.entries(v.front).slice(0, 50)) if (typeof o === "string") front[h] = o;
    return { every: strs(v?.every), admin: strs(v?.admin), ran: strs(v?.ran), dismissed: strs(v?.dismissed), listed, shared, elsewhere, front };
  } catch { return { every: [], admin: [], ran: [], dismissed: [], listed: {}, shared: {}, elsewhere: {}, front: {} }; }
};
const write = (k: Kept) => { try { localStorage.setItem(NEW_VAULTS_KEY, JSON.stringify(k)); } catch { /* lasts this session */ } };
const keyOf = (hub: string, vault: string) => `${originOf(hub)} ${vault}`;

const listeners = new Set<() => void>();
const told = () => { rev++; listeners.forEach((f) => f()); };
let rev = 0;
/** What the last listing of each hub found there (every vault the person reaches), by hub origin; this session's, over
 *  what the device kept from before. */
const found = new Map<string, string[]>();
const listedOn = (hub: string) => found.get(hub) ?? read().listed[hub] ?? [];

/** What a sign-in (or a later listing) found the person reaches on `hub`: kept, so the launcher offers the ones this
 *  device doesn't read. */
export function noteListed(hub: string, vaults: readonly string[], more?: { shared?: readonly SharedRow[]; elsewhere?: readonly ElsewhereRow[]; front?: string }) {
  const h = originOf(hub);
  const changed = JSON.stringify(found.get(h) ?? null) !== JSON.stringify(vaults);
  found.set(h, [...vaults]);
  const k = read();
  let next = JSON.stringify(k.listed[h] ?? []) !== JSON.stringify(vaults) ? { ...k, listed: { ...k.listed, [h]: [...vaults] } } : k;
  // what was shared is said by a sign-in's listing only (a hub's public list, or the key's, names no shared vault)
  // (each only when what it says changed: a listing that says the same writes nothing and tells nobody)
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
  if (more && !same(next.shared[h], more.shared)) next = { ...next, shared: { ...next.shared, [h]: [...(more.shared ?? [])] } };
  if (more && !same(next.elsewhere[h], more.elsewhere)) next = { ...next, elsewhere: { ...next.elsewhere, [h]: [...(more.elsewhere ?? [])] } };
  if (more?.front && next.front[h] !== more.front) next = { ...next, front: { ...next.front, [h]: more.front } };
  if (next !== k) write(next);
  // told only when what was found changed: a listing that says the same again redraws nothing
  if (next !== k || changed) told();
}

/** The vaults someone shared with the person on `hub`, as its last sign-in listed them (Parachute Cloud, T-476). */
export const sharedOn = (hub: string): SharedRow[] => read().shared[originOf(hub)] ?? [];
/** The vaults shared with the person on another Parachute that `hub`'s account door reaches (Cloud, T-476 cross-door). */
export const elsewhereOn = (hub: string): ElsewhereRow[] => read().elsewhere[originOf(hub)] ?? [];
/** Where `hub` keeps its account pages (Parachute Cloud's front door: the origin of its account MCP), when a sign-in said. */
export const frontOf = (hub: string): string | null => read().front[originOf(hub)] ?? null;
/** What the person may do in a vault someone shared with them, as its door said at the last sign-in; null: not said. */
export function mayIn(hub: string, vault: string): "read" | "write" | null {
  return sharedOn(hub).find((r) => r.name === vault)?.may ?? null;
}
/** May the person let their AI write in a vault shared with them, and haven't yet (Cloud's `to_write`, at the last sign-in)? */
export const toWriteIn = (hub: string, vault: string): boolean => !!sharedOn(hub).find((r) => r.name === vault)?.toWrite;
const askedAt = new Map<string, number>();

/** The sign-in learned whether the person reaches every vault on `hub` (they run it). */
export function noteEvery(hub: string, every: boolean) { noteIn("every", hub, every); }

/** The key's own listing of `hub` (signed by the shell): whether it found the person the hub's admin. */
export function noteAdmin(hub: string, admin: boolean) { noteIn("admin", hub, admin); }

/** A sign-in found the person runs `hub` (signInFlow: theirs, every vault, one no one else is in). */
export function noteRan(hub: string, ran = true) { noteIn("ran", hub, ran); }

function noteIn(list: "every" | "admin" | "ran", hub: string, on: boolean) {
  const k = read();
  const h = originOf(hub);
  if (k[list].includes(h) === on) return;
  write({ ...k, [list]: on ? [...k[list], h] : k[list].filter((x) => x !== h) });
  // what the Open lines say follows (opensAs)
  told();
}

/** A vault the person doesn't want offered again: they said Not now, or signed out of it. */
export function dismissVault(hub: string, vault: string) {
  const k = read();
  if (!k.dismissed.includes(keyOf(hub, vault))) write({ ...k, dismissed: [...k.dismissed, keyOf(hub, vault)] });
  told();
}

/** A new sign-in to `hub`: the vaults waved away there are offered again. */
export function undismissOn(hub: string) {
  const k = read(), h = originOf(hub);
  const left = k.dismissed.filter((x) => !x.startsWith(`${h} `));
  if (left.length !== k.dismissed.length) { write({ ...k, dismissed: left }); told(); }
}

/** The vaults on offer on `hub`: found there, not held on this device, not waved away. */
export function newVaultsOn(hub: string): string[] {
  const h = originOf(hub);
  const held = new Set(listVaults().filter((v) => originOf(v.issuer) === h).map((v) => v.vault));
  if (!held.size) return [];
  const away = new Set(read().dismissed);
  return listedOn(h).filter((v) => !held.has(v) && !away.has(keyOf(h, v)));
}

/** Every vault the last listing found the person reaches on `hub`, held here or not (an applet's pick offers them all:
 *  docs/ACCESS.md proposal 5). */
export const listedVaults = (hub: string): string[] => listedOn(originOf(hub));

export function subscribeNewVaults(f: () => void): () => void { listeners.add(f); return () => { listeners.delete(f); }; }
export const newVaultsRev = () => rev;

/** The vaults the person reaches on `hub` now, asked as the sign-in asks; null when this device can't ask. With the key,
 *  whether they reach every vault there, and are its admin, is noted again (a device signed in before that was kept
 *  learns it here); a key that is gone or refused there takes the admin word back (only the key's listing gives it). */
async function reachable(hub: string): Promise<string[] | null> {
  // Parachute Cloud (T-476): the person's vaults there, asked with the sign-in this device holds for one of their own
  // vaults (a vault made in the console, on another device or by an AI shows with no new sign-in)
  const cloud = await listedOnCloud(hub).catch(() => null);
  if (cloud) return cloud;
  if (keysHere()) {
    try {
      const listed = await listWithKey(await readHosted().then(() => describe(hub)));
      // (a list cut at MAX_VAULTS isn't every vault for the public list, as at sign-in)
      if (listed) { noteEvery(hub, listed.all && listed.vaults.length < MAX_VAULTS); noteAdmin(hub, listed.all); return listed.vaults; }
    } catch (e) {
      // no key here, or the hub refused it: the public list, where it is the person's (a hub out of reach says nothing)
      if (KEY_GONE.includes((e as Partial<Refusal> | null)?.code as Refusal["code"])) noteAdmin(hub, false);
    }
  }
  return read().every.includes(hub) ? everyVault(hub) : null;
}
/** What the key's listing answers when the key is gone or the hub no longer knows it (not "refused": the door also says
 *  that for a moment's limit or an answer it couldn't read, and a tap in that moment would keep "someone else's"). */
const KEY_GONE: readonly Refusal["code"][] = ["no_key", "unknown_key"];

/** On Parachute Cloud: which vaults the person has there now, by its listing for Parachute's own sign-in (T-476,
 *  `/account/vaults/<vault>/listing`), asked with the token this device holds for a vault of theirs there (a vault
 *  shared with them, when they hold none of their own). Kept as a sign-in's listing is, shared rows too. Null when the
 *  hub isn't Cloud, no vault there is held, or the door has no such listing (an older one: 404/405). */
async function listedOnCloud(hub: string): Promise<string[] | null> {
  const h = originOf(hub);
  const here = listVaults().filter((v) => originOf(v.issuer) === h && runsCloudWorkers(v.door));
  const rec = here.find((v) => isMine(v)) ?? here[0];
  if (!rec) return null;
  const f = withCurrentToken(rec.key, fetch);
  const res = await f(`${h}/account/vaults/${encodeURIComponent(rec.vault)}/listing`, { cache: "no-store", signal: AbortSignal.timeout(10_000),
    headers: { Authorization: `Bearer ${findVault(rec.key)?.accessToken ?? rec.accessToken}`, Accept: "application/json" } });
  if (!res.ok) return null;
  const listed = listedFrom(await res.json());
  noteListed(h, listed.vaults, { shared: listed.shared ?? [], elsewhere: listed.elsewhere ?? [], front: read().front[h] });
  return listed.vaults;
}

/** How soon a hub is asked again when the person comes back to the app, or opens Vault's list of vaults: a vault made
 *  elsewhere a moment ago shows then, with no reload (T-476). Otherwise at most once a minute (RELIST_MS). */
export const SOON_MS = 5_000;
/** Back in view: asked again unless it was asked this very moment. */
export const BACK_MS = 1_000;

/** Ask each hub this device is signed in to which vaults the person reaches there (at most once a minute per hub;
 *  `gap`: SOON_MS when the person just came back to the app or to Vault's list). */
export async function relistVaults(now = Date.now(), gap = RELIST_MS): Promise<void> {
  const hubs = [...new Set(listVaults().map((v) => originOf(v.issuer)))];
  await Promise.all(hubs.map(async (hub) => {
    if (now - (askedAt.get(hub) ?? -Infinity) < gap) return;
    askedAt.set(hub, now);
    const names = await reachable(hub).catch(() => null);
    if (!names) return;
    if (JSON.stringify(names) !== JSON.stringify(listedOn(hub))) noteListed(hub, names);
  }));
}

/** Does the person run this Parachute: the key's own listing found them its admin (`admin`), or their sign-in did (`ran`),
 *  and they said it is theirs (a vault of theirs is held here)? Reaching every vault isn't enough: without a key that is
 *  read from what a sign-in could list, which a member given every vault also can (but then no vault has them alone). */
export function runsHub(hub: string): boolean {
  const h = originOf(hub);
  const k = read();
  return (k.admin.includes(h) || k.ran.includes(h)) && listVaults().some((v) => originOf(v.issuer) === h && isMine(v));
}

/** Is `hub` Parachute Cloud itself (never a door that only calls itself "cloud": any hub can say that of itself), where
 *  this device holds a vault the person said is theirs? Cloud's account is one person's, and its listing names their
 *  own vaults apart from the ones shared with them. */
const ownsOnCloud = (hub: string) => { const h = originOf(hub); return h === originOf(CLOUD) && listVaults().some((v) => originOf(v.issuer) === h && isMine(v)); };

export type OpenLine = "yours" | "someone else's" | "someone else's, trusted";

/** Whose a vault on offer opens as, and what its Open line says of it (`said`: nothing, the person said so already):
 *  what the person said of it; else, on a Parachute they run, theirs, as the sign-in's own pick ticks every vault there
 *  to begin with, and its line says "yours", so the tap that opens it says so too (a vault another admin of the hub
 *  made is one to wave away, or to change in Settings); elsewhere someone else's, and its line says that (a vault
 *  offered later there may be one someone shared with them), until the person says otherwise in Settings. */
export function opensAs(hub: string, vault: string): { whose: "mine" | "theirs"; line: OpenLine | null } {
  const said = whoseSaid({ issuer: originOf(hub), vault });
  if (said === "mine") return { whose: "mine", line: null };
  // trusted stays trusted (signInFlow keep() never changes what was said); its line says so
  if (said === "trusted") return { whose: "theirs", line: "someone else's, trusted" };
  if (said === null && runsHub(hub)) return { whose: "mine", line: "yours" };
  // on Parachute Cloud, an account of the person's own (they hold a vault of theirs there): its listing names their own
  // vaults apart from the ones shared with them, so a vault it names is theirs, as at their sign-in (T-476)
  if (said === null && ownsOnCloud(hub)) return { whose: "mine", line: "yours" };
  return { whose: "theirs", line: "someone else's" };
}

/** Open a vault on offer: the hub's consent to read it alone (its sign-in, then its Approve, unless the person's grant
 *  there already covers it), and back to the sign-in's return. Resolves to the address to open. Whose it is: `opensAs`
 *  (the hub doesn't say whose). */
export async function startAddVault(hub: string, vault: string): Promise<string> {
  const h = originOf(hub);
  if (!newVaultsOn(h).includes(vault)) throw new Error("That vault isn't on offer here.");
  const { whose } = opensAs(h, vault);
  await readHosted();
  const parachute = await describe(h);
  // opened from Applets: the hub's answer comes back there (`/` is Vault in the starting layout)
  const back = typeof window !== "undefined" && window.location.pathname === "/applets" ? "/applets" : undefined;
  const b = { parachute, step: "open" as const, vault, level: "read" as const, why: "open" as const, whose, ...(back ? { back } : {}) };
  if (keysHere()) {
    // through the hub's key door, as a sign-in with the key does; a key the hub refuses: the hub's own page
    const authorize = await beginSignIn({ ...b, how: "key" });
    try {
      return await keySignIn(h, authorize);
    } catch { dropPending(new URL(authorize).searchParams.get("state")); }
  }
  return beginSignIn({ ...b, how: "page" });
}

/** For tests: forget what was found and when. */
export function resetNewVaults() { found.clear(); askedAt.clear(); told(); }

/** Forget stored new-vault listing / hub metadata for a vault (or its entire hub when last vault on hub). */
export function forgetNewVaults(origin: string, vaultName: string, isLastVaultOnHub: boolean) {
  const h = originOf(origin);
  if (isLastVaultOnHub) {
    found.delete(h);
    askedAt.delete(h);
  } else {
    const cur = found.get(h);
    if (cur) found.set(h, cur.filter((v) => v !== vaultName));
  }
  if (typeof localStorage !== "undefined" && localStorage.getItem(NEW_VAULTS_KEY) !== null) {
    const k = read();
    const next: Kept = isLastVaultOnHub
      ? {
          every: k.every.filter((x) => x !== h),
          admin: k.admin.filter((x) => x !== h),
          ran: k.ran.filter((x) => x !== h),
          dismissed: k.dismissed.filter((x) => !x.startsWith(`${h} `)),
          listed: Object.fromEntries(Object.entries(k.listed).filter(([x]) => x !== h)),
          shared: Object.fromEntries(Object.entries(k.shared).filter(([x]) => x !== h)),
          elsewhere: Object.fromEntries(Object.entries(k.elsewhere).filter(([x]) => x !== h)),
          front: Object.fromEntries(Object.entries(k.front).filter(([x]) => x !== h)),
        }
      : {
          ...k,
          dismissed: k.dismissed.filter((x) => x !== keyOf(h, vaultName)),
          listed: h in k.listed ? { ...k.listed, [h]: k.listed[h].filter((v) => v !== vaultName) } : k.listed,
          shared: h in k.shared ? { ...k.shared, [h]: k.shared[h].filter((r) => r.name !== vaultName) } : k.shared,
          elsewhere: h in k.elsewhere ? { ...k.elsewhere, [h]: k.elsewhere[h].filter((r) => r.name !== vaultName) } : k.elsewhere,
        };
    const empty = !next.every.length && !next.admin.length && !next.ran.length && !next.dismissed.length
      && !Object.keys(next.listed).length && !Object.keys(next.shared).length
      && !Object.keys(next.elsewhere).length && !Object.keys(next.front).length;
    if (empty) localStorage.removeItem(NEW_VAULTS_KEY);
    else localStorage.setItem(NEW_VAULTS_KEY, JSON.stringify(next));
  }
  told();
}

registerVaultForgetter("new-vaults", (scope) => {
  forgetNewVaults(scope.origin, scope.vaultName, scope.isLastVaultOnHub);
});
