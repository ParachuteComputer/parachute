// Signing in to a Parachute, and asking it for one vault more (docs/design/ONE-SIGN-IN.md, docs/design/SCOPES.md).
// The sign-in learns which vaults the person has, and which of them holds their settings or app record (with the key,
// from the shell; without, by a first step that only lists them and is ended at once), and reads one: the home (or, on
// someone else's Parachute, the vault the person opens first).
// Every other vault is asked for alone, when something the person allows needs it (vault/reach.ts). The screens (Add a
// Parachute, the sign-in's return, the launcher's Open, an applet's Allow, a change that needs write) call these.
import { beginSignIn, completeSignIn, dropPending, inShell, revoke, type AllowAfter, type Pending, type Why } from "./oauth";
import { endUnheld, holdManage } from "./manage";
import { canCreate, CLOUD, createWithToken, describe, describeAgain, HubRefused, homeFrom, homeWithToken, levelIn, listWithToken, onIssuer, reachesEvery, vaultUrlFrom, type Level, type Listed, type Parachute } from "./parachute";
import { limitedFetch } from "./limited";
import { isVaultName, MAX_VAULTS } from "./address";
import { findVault, keyFor, KeyStoreRefusedError, listVaults, originOf, parseDoor, runsCloudWorkers, savedOn, savedVault, saveVaultKept, updateVault, vaultUrlOf, type VaultRecord } from "./store";
import { doorOf, moveFolder, shellReq } from "./move";
import { readHosted } from "./hosted";
import { carriedOf } from "../applet/carried";
import { isMine, ownsHere, setWhose, whoseOf, whoseSaid } from "./whose";
import { homeRecordsWithKey, keySignIn, keysHere, listWithKey, type Refusal } from "../key/key";
import { noteAdmin, noteEvery, noteListed, noteRan, undismissOn } from "./newVaults";
import { onCloud } from "./onCloud";
import { holdHome, homeVault, setHome } from "../shell/frameSource";
import { deviceGrants } from "../applet/grants";
import { noteOwnWrite } from "./writeAsk";
import { grantExpiry } from "../applet/grant";
import { chooseStart } from "../shell/start";
import type { TokenResponse } from "@openparachute/surface-client";
import { nativeNow } from "../services/native";
import { accountOf } from "./outbox/hub";
import { sayLine } from "./words";

/** Before the hub's consent, what only the person can say: on a hub they run (it lists every vault on it), which vaults
 *  are theirs (`askMine`); and when more than one could be read first, which one (`first`: their home, on a Parachute
 *  of theirs). `mine` and `first` are what is chosen to begin with. The screen calls `go` with the choice, and opens the
 *  address it gives. */
export type VaultPick = { hub: string; vaults: string[]; askMine: boolean; mine: string[]; first: string; home: boolean;
  go: (mine: string[], first: string) => Promise<string> };
/** Where to go next: the hub (its sign-in or consent page), a pick first, or done, with the vault now held and where to
 *  go after (`back`). `signIn`: this finished a sign-in to the Parachute (its list and home follow, afterSignIn). */
/** A person with no vault yet on a Parachute that lets the sign-in make one (Parachute Cloud, for someone who signed up
 *  from the app a moment ago, T-476): the screen asks its name and calls `make`, which makes it with the sign-in's own
 *  account token, ends that token, and gives the address to open (the hub's consent for the new home). `end` ends the
 *  token when the person leaves instead. */
export type FirstVault = { hub: string; make: (name: string) => Promise<string>; end: () => Promise<void> };
export type Next = { go: string } | { pick: VaultPick } | { first: FirstVault } | { done: VaultRecord; parachute: Parachute; back?: string; signIn: boolean; why: Why };

const fetchFor = (whose: "mine" | "theirs") => (whose === "mine" ? fetch.bind(globalThis) : limitedFetch());
const stateOf = (authorize: string) => { try { return new URL(authorize).searchParams.get("state"); } catch { return null; } };

/** The vault this device already calls home, when it is on this hub and among these. */
function homeHere(parachute: Parachute, vaults: readonly string[]): string | null {
  const h = homeVault();
  return h && originOf(h.issuer) === originOf(parachute.issuer) && vaults.includes(h.vault) ? h.vault : null;
}

/** What the person says of the vaults a sign-in listed (whose each is), carried through the hub's consent and kept only
 *  when it comes back (finishStep): a sign-in stopped at the hub changes nothing. */
export type Marks = { listed: string[]; whose: "mine" | "theirs"; mine: string[] | null };

/** Say whose each listed vault is, as the person did: on a hub they run, by their pick; else what they said of the
 *  Parachute, for each vault this device hasn't been told about (signing in again never changes what they already said
 *  of a vault; Settings does). */
function sayWhose(issuer: string, m: Marks) {
  for (const v of m.listed) {
    const at = { issuer, vault: v };
    if (m.mine) setWhose(at, m.mine.includes(v) ? "mine" : whoseOf(at) === "trusted" ? "trusted" : "theirs");
    else if (whoseSaid(at) === null) setWhose(at, m.whose);
  }
}

/** What a sign-in asks of a vault it reads that isn't the home (the home is asked at write: Parachute's own applets
 *  write there, docs/design/PARACHUTE-SOURCE.md): read, or write when this device already holds write there (signing in
 *  again never takes away what something allowed needs). */
function levelAt(parachute: Parachute, vault: string): Level {
  const held = savedVault(parachute.issuer, vault);
  return held && levelIn(held.scope, held.vault) === "write" ? "write" : "read";
}

/** The main vault the hub named (its `main: true`, T-617), taken on a Parachute the person said is theirs unless this
 *  device was told that vault is someone else's. */
const hubMain = (p: Parachute, whose: "mine" | "theirs", listed: Listed) =>
  whose === "mine" && listed.main && listed.vaults.includes(listed.main) && [null, "mine"].includes(whoseSaid({ issuer: p.issuer, vault: listed.main })) ? listed.main : null;

/** Whether a sign-in asks which listed vault holds the person's settings or app record (parachute.ts homeFrom): on a
 *  Parachute of theirs with more than one vault, when this device has no home yet and the hub didn't name its main
 *  vault. A home already chosen never moves. */
const asksHome = (p: Parachute, whose: "mine" | "theirs", listed: Listed) => whose === "mine" && listed.vaults.length > 1 && !homeVault() && !hubMain(p, whose, listed);

/** What a sign-in's listing said was shared with the person, to keep (vault/newVaults.ts); none from a hub that lists none. */
const sharedOf = (p: Parachute, l: Listed) => (l.shared || l.elsewhere || runsCloudWorkers(p.door)
  ? { shared: l.shared ?? [], elsewhere: l.elsewhere ?? [], front: new URL(p.accountMcp).origin } : undefined);

/** After the listing: keep what it found, then the vault to read first (the home on a Parachute of the person's own,
 *  or `targetVault` when accepting an invite to a specific vault), asked of the person only when it isn't clear. */
function readFirst(
  parachute: Parachute,
  listed: Listed,
  whose: "mine" | "theirs",
  open: (first: string, home: boolean, marks: Marks) => Promise<string>,
  targetVault?: string,
): { go: Promise<string> } | { pick: VaultPick } {
  noteListed(parachute.hub, listed.vaults, sharedOf(parachute, listed));
  // an invite's sign-in never opens a vault held here as its owner in the place of the one asked for
  if (whose === "theirs" && targetVault) {
    const free = listed.vaults.filter((v) => !ownsHere(parachute.issuer, v));
    if (!free.length) throw new Error(`This sign-in doesn't reach ${targetVault}. Ask for a new invite.`);
    listed = { ...listed, vaults: free };
  }
  // a new sign-in offers again the vaults waved away on this device
  undismissOn(parachute.hub);
  const at = (vault: string) => ({ issuer: parachute.issuer, vault });
  const known = homeHere(parachute, listed.vaults);
  // the vault read first is the home when the Parachute is the person's and this device has no home elsewhere
  const home = whose === "mine" && (!homeVault() || !!known);
  const marks = (m: string[] | null): Marks => ({ listed: listed.vaults, whose, mine: m });
  const askMine = whose === "mine" && listed.all && listed.vaults.length > 1;
  // an explicit target vault (e.g. an accepted invite on a multi-vault hub): open it directly unless the person runs
  // the hub and still needs to say which vaults are theirs
  const target = targetVault && listed.vaults.includes(targetVault) ? targetVault : null;
  if (target && !askMine) return { go: open(target, home && (!known || target === known), marks(null)) };
  // the hub named the person's main vault (T-617): opened without asking, when nothing is left to ask. On a hub they
  // run that is when the hub says no one else is in each vault not yet said of here (`own`): those come in as theirs.
  // Any other vault there (one someone else is in) is still asked, with the main vault offered first
  const main = known ? null : hubMain(parachute, whose, listed);
  if (main && (!listed.all || listed.vaults.every((v) => v === main || whoseSaid(at(v)) !== null || !!listed.own?.includes(v)))) return { go: open(main, home, marks(null)) };
  const mine = whose !== "mine" ? [] : listed.vaults.filter((v) => !askMine || [null, "mine"].includes(whoseSaid(at(v))));
  const candidates = whose === "mine" ? mine : listed.vaults;
  // offered first: an explicit target vault, else the home this device has there, else the hub's main vault, else the
  // vault that holds the person's settings or app record, else the first by name
  const first = target ?? known ?? main ?? (listed.home && candidates.includes(listed.home) ? listed.home : null) ?? [...candidates].sort()[0] ?? listed.vaults[0];
  if (!askMine && (known || candidates.length <= 1)) return { go: open(first, home, marks(null)) };
  return { pick: { hub: parachute.hub, vaults: listed.vaults, askMine, mine, first, home,
    go: (m, f) => open(f, home && (!askMine || m.includes(f)), marks(askMine ? m : null)) } };
}

/** A guest's sign-in was asked for a vault this device holds as its owner: it would take the place of the owner's. */
export class OwnedHere extends Error {
  /** `unsure`: one of the two sign-ins doesn't say whose it is */
  constructor(readonly vault: string, unsure = false) { super(unsure ? `Parachute couldn't tell whether this is the same person who is signed in here as ${vault}'s owner, so nothing changed. If it's you, sign in again as yours. To use another sign-in here, sign out of ${vault} first.` : `This device is signed in as ${vault}'s owner, so nothing changed. To use another sign-in here, sign out of ${vault} first.`); }
}
/** Would a guest's sign-in to `vault` at `hub` take the place of its owner's here? Asked before an invite is accepted.
 *  The hub is asked which door it is only when a vault of that name is the person's own on some door; when it doesn't
 *  say, what is kept here answers, and the sign-in asks again and refuses (OwnedHere). */
export async function ownedAt(hub: string, vault: string): Promise<boolean> {
  if (!listVaults().some((v) => v.vault === vault && isMine(v))) return false;
  // (read first: a door that describes itself no more drops the names kept of it)
  const known = ownsHere(hub, vault);
  const door = await describe(hub, fetchFor("theirs")).catch(() => null);
  return !door || door.undescribed ? known : ownsHere(door.issuer, vault);
}

/** Start: read the hub, and with the key learn the person's vaults at once and open the hub's key door. When
 *  `targetVault` is given (e.g. after accepting an invite), open that vault directly instead of prompting or opening
 *  whichever vault sorts first. Throws a Refusal (key) or an Error (words for the person). */
export async function startSignIn(hub: string, whose: "mine" | "theirs", withKey: boolean, targetVault?: string): Promise<{ go: string } | { pick: VaultPick }> {
  const f = fetchFor(whose);
  // the Parachute serving this page, if one does, is read first: its sign-in is on its own pages (hosted.ts)
  await readHosted();
  const parachute = await describe(hub, f);
  if (whose === "theirs" && targetVault && ownsHere(parachute.issuer, targetVault)) throw new OwnedHere(targetVault);
  // carried across a `list` OAuth round-trip in `pending.marks` (unused on `step: "list"`) so finishStep targets it
  const targetMarks: Marks | undefined = targetVault ? { listed: [targetVault], whose, mine: null } : undefined;
  if (!withKey) return { go: await beginSignIn({ parachute, step: "list", whose, how: "page", fresh: true, ...(targetMarks ? { marks: targetMarks } : {}) }, f) };
  // which vault holds the person's settings is asked beside the listing, not after it (asksHome decides once the list is in)
  const records = whose === "mine" && !homeVault() ? homeRecordsWithKey(parachute) : null;
  // the shell signs one `list-vaults` request with the key, to the hub's own account MCP; a hub that can't answer it
  // (an older one, or one whose account MCP is elsewhere) gets the listing sign-in instead, through the same key door
  const listed: Listed | null = await listWithKey(parachute);
  // from here on the hub is the one the descriptor names: a personal door's public name (T-1137) is only how the person
  // reached it, and the key door signs only for the origin the sign-in is on (door.rs next_path)
  const at = parachute.hub;
  if (listed) { noteEvery(at, listed.all); noteAdmin(at, listed.all); }
  if (listed && !listed.vaults.length) throw { code: "no_vaults", message: ownWithNone(parachute, whose) ?? "Your key is known there, but no vault is yours yet. Ask the owner to give you one." } satisfies Refusal;
  const door = async (b: Parameters<typeof beginSignIn>[0]) => {
    const authorize = await beginSignIn(b, f);
    try {
      return await keySignIn(at, authorize);
    } catch (r) {
      dropPending(stateOf(authorize));
      throw r;
    }
  };
  if (!listed) return { go: await door({ parachute, step: "list", whose, how: "key", fresh: true, ...(targetMarks ? { marks: targetMarks } : {}) }) };
  if (records && asksHome(parachute, whose, listed)) listed.home = homeFrom(await records, listed.vaults);
  const next = readFirst(parachute, listed, whose, (first, home, marks) => door({
    parachute, step: "open", vault: first, level: home ? "write" : levelAt(parachute, first), why: "signin", whose, how: "key", fresh: true, home, marks,
    ...(targetVault && first === targetVault ? { back: vaultAt(parachute.issuer, first) } : {}),
  }), targetVault);
  return "pick" in next ? next : { go: await next.go };
}

/** The vault's name in an address its Parachute would write for it (the descriptor's `vault_url_template`), or null
 *  when the address isn't one of that Parachute's vaults. Pure. */
export function vaultNamed(template: string, address: string): string | null {
  const [head, tail = ""] = template.split("{name}");
  const a = address.replace(/\/+$/, ""), t = tail.replace(/\/+$/, "");
  if (!template.includes("{name}") || !a.startsWith(head) || !a.endsWith(t)) return null;
  let name: string;
  try { name = decodeURIComponent(a.slice(head.length, a.length - t.length)); } catch { return null; }
  return isVaultName(name) ? name : null;
}

/** Where the Parachute that serves this page sends a person for one of its vaults (Parachute Cloud's console and
 *  welcome mail: `/?add=<the vault's address>`, with `redirect=/new` or `/import`): to Vault at that vault when this
 *  device holds it; else one sign-in for that vault alone, no listing first, so the hub asks once. null when the
 *  address isn't a vault of that Parachute's: nothing is done with it. `then`: start a new note there (`redirect=/new`),
 *  or show its types and tables, where Import from Notion is (`redirect=/import`). (The vault is this browser's
 *  home when it has none, and the Parachute is listed in its settings there; choosing the home among several is the
 *  full sign-in's. No bundle is chosen for anyone here: until 11-30 a `more=1` kept a person with other vaults from
 *  being started on one.) */
export async function startAdded(hub: string, address: string, then: "new" | "tables" | null): Promise<{ go: string } | { open: string } | null> {
  const f = fetchFor("mine");
  await readHosted();
  const parachute = await describe(hub, f);
  const vault = vaultNamed(parachute.vaultTemplate, address);
  if (!vault) return null;
  const held = savedVault(parachute.issuer, vault);
  const at = (key: string) => `/vault?${new URLSearchParams({ vault: key, ...(then ? { show: then } : {}) })}`;
  if (held) return { open: at(held.key) };
  // the person came from that Parachute's own page for this vault: it is theirs, and the home when this device has none
  const home = !homeVault();
  return { go: await beginSignIn({ parachute, step: "open", vault, level: "write", why: "signin", whose: "mine", how: "page", fresh: true, home,
    marks: { listed: [vault], whose: "mine", mine: null }, ...(home && !then ? {} : { back: at(keyFor(listVaults(), parachute.issuer, vault)) }) }, f) };
}

/** Open a vault someone shared with the person on Parachute Cloud (T-476), just after they accepted its invite: one
 *  sign-in for that vault alone, as someone else's, at the level the invite gave. The browser on Cloud's own page is
 *  already signed in by the invite's code, so Cloud asks nothing more. */
export async function startShared(hub: string, vault: string, level: Level): Promise<{ go: string }> {
  const f = fetchFor("theirs");
  await readHosted();
  const parachute = await describe(hub, f);
  if (ownsHere(parachute.issuer, vault)) throw new OwnedHere(vault);
  return { go: await beginSignIn({ parachute, step: "open", vault, level, why: "signin", whose: "theirs", how: "page", fresh: true,
    back: vaultAt(parachute.issuer, vault), marks: { listed: [vault], whose: "theirs", mine: null } }, f) };
}

/** Ask a Parachute this device is signed in to for one vault, at a level (vault/reach.ts says when): through the key
 *  door when this device has a key the hub takes, else the hub's own page. Resolves to the address to open. */
export async function askVault(rec: Pick<VaultRecord, "issuer" | "vault">, level: Level, why: Why, back?: string, allow?: AllowAfter): Promise<string> {
  const hub = originOf(rec.issuer);
  const whose: "mine" | "theirs" = whoseOf(rec) === "mine" ? "mine" : "theirs";
  await readHosted();
  const parachute = await describe(hub, fetchFor(whose));
  const b = { parachute, step: "open" as const, vault: rec.vault, level, why, whose, ...(back ? { back } : {}), ...(allow ? { allow } : {}) };
  if (keysHere()) {
    const authorize = await beginSignIn({ ...b, how: "key" });
    try { return await keySignIn(hub, authorize); } catch { dropPending(stateOf(authorize)); }
  }
  return beginSignIn({ ...b, how: "page" });
}

/** Where Vault opens a vault this device holds, or is about to (its key as the store will name it). */
const vaultAt = (issuer: string, vault: string) => `/vault?${new URLSearchParams({ vault: keyFor(listVaults(), issuer, vault) })}`;

/** Open a vault the person just made: for writing, as theirs, landing in Vault on it; its line is told to its door
 *  once the hub gives the vault (finishStep). Through the key door when the shell has a key, else the hub's page
 *  (Parachute Cloud's own web app shows no page here: its grant already reaches every vault of the person's). */
async function openMade(parachute: Parachute, vault: string, line: string | null, f: typeof fetch, move?: Pending["move"], share?: boolean): Promise<string> {
  // Share this folder or a new vault: opens on the new vault's Sharing, to invite people or connect an AI
  const back = move || share ? `/vault?${new URLSearchParams({ vault: keyFor(listVaults(), parachute.issuer, vault), show: "sharing" })}` : vaultAt(parachute.issuer, vault);
  const b = { parachute, step: "open" as const, vault, level: "write" as const, why: "open" as const, whose: "mine" as const, back, ...(line ? { say: line } : {}), ...(move ? { move } : {}) };
  if (keysHere()) {
    const authorize = await beginSignIn({ ...b, how: "key" }, f);
    try { return await keySignIn(parachute.hub, authorize); } catch { dropPending(stateOf(authorize)); }
  }
  return beginSignIn({ ...b, how: "page" }, f);
}

/** New vault (T-476, DESIGN §1): make a vault named `name` on `hub`, a Parachute this device is signed in to, and open
 *  it. Resolves to the address to go to. On a Parachute whose account door is its own (a box), with the person's key:
 *  the hub's `create-vault`, signed by the key, and no page. Anywhere else: one listing sign-in that carries the name,
 *  whose token makes it (finishStep), and is ended at once; Parachute Cloud's own web app shows no page for it.
 *  Throws HubRefused in the hub's words when it refuses the name. */
export async function startNewVault(hub: string, name: string, line: string | null, move?: { from: string; folder: string }, opts?: { share?: boolean; back?: string }): Promise<string> {
  const h = originOf(hub);
  const f = fetchFor("mine");
  await readHosted();
  const parachute = await describe(h, f);
  const native = parachute.accountMcp === `${h}/account/mcp` ? await nativeNow().catch(() => null) : null;
  if (native?.sharingTool) {
    let made: unknown;
    try { made = await native.sharingTool(h, "create-vault", { name }); } catch (e) {
      const r = e as { code?: string; message?: string } | null;
      // the hub's own no (a name taken, a name it doesn't take): the person answers it here
      if (r?.code === "invalid_name" || r?.code === "refused") throw new HubRefused(r.message || "Your Parachute didn't make the vault.");
      // no answer: it may have been made (it shows in Vault if so)
      if (r?.code === "unreachable") throw new Error(`Your Parachute didn't answer. Try again in a moment: if ${name} was made, it shows in Vault.`);
      // the key wasn't unlocked (the device's unlock or the passcode was cancelled): nothing was asked of the hub
      if (r?.code === "locked" || r?.code === "unlock" || r?.code === "passcode") throw new HubRefused("Unlock Parachute, then make it again.");
      // a key the hub doesn't take for this (not its admin, an older hub): as without a key, below
      made = null;
    }
    // only the vault asked for opens as theirs (never another name the hub answers with)
    const n = (made as { name?: unknown } | null)?.name;
    if (n === name) return openMade(parachute, n, line, f, move, opts?.share);
    if (made !== null) throw new Error(`Your Parachute's answer named another vault. Nothing was opened: if ${name} was made, it shows in Vault.`);
  }
  // a box's sign-in can list vaults, never make one: its own page does (and the vault shows here when the person is back)
  if (!runsCloudWorkers(parachute.door)) throw new HubRefused("Make it on your Parachute's own page. It shows here when you're back.");
  return beginSignIn({ parachute, step: "list", why: "open", whose: "mine", how: "page", back: opts?.back ?? "/vaults/new", make: { name, ...(line ? { line } : {}), ...(move ? { move } : {}), ...(opts?.share ? { share: true } : {}) } }, f);
}

/** Ask a Parachute for one vault's admin, to manage who reaches it (vault/manage.ts): through the key door when this
 *  device has a key the hub takes, else the hub's own page. Resolves to the address to open. */
export async function askManage(rec: Pick<VaultRecord, "issuer" | "vault">, back: string, applet: string): Promise<string> {
  const hub = originOf(rec.issuer);
  const whose: "mine" | "theirs" = whoseOf(rec) === "mine" ? "mine" : "theirs";
  await readHosted();
  const parachute = await describe(hub, fetchFor(whose));
  const b = { parachute, step: "manage" as const, vault: rec.vault, why: "manage" as const, whose, back, applet };
  if (keysHere()) {
    const authorize = await beginSignIn({ ...b, how: "key" });
    try { return await keySignIn(hub, authorize); } catch { dropPending(stateOf(authorize)); }
  }
  return beginSignIn({ ...b, how: "page" });
}

/** The first-vault step can't go on (its token is ended): the screen says so and offers to sign in again. */
export class SignInEnded extends Error {}

/** The first vault, made with the listing sign-in's token, then read as the home like any sign-in's only vault. */
function firstVault(p: Parachute, how: Pending["how"], accessToken: string, end: () => Promise<void>, f: typeof fetch): FirstVault {
  let ended = false;
  const endOnce = async () => { if (!ended) { ended = true; await end(); } };
  return { hub: p.hub, end: endOnce,
    make: async (name) => {
      if (ended) throw new SignInEnded("This sign-in has ended. Sign in again.");
      let made: string;
      // (naming it took the person a while)
      p = await describeAgain(p, f);
      try { made = await createWithToken(p.accountMcp, accessToken, name, f); } catch (e) {
        // the hub said no in its words (a name taken): the person answers and tries again with the same sign-in
        if (e instanceof HubRefused) throw e;
        // anything else (the hub may have made it and its answer got lost): end the token; signing in again finds it
        await endOnce();
        throw new SignInEnded("Parachute couldn't tell whether your vault was made. Sign in again: if it was, it will be there.");
      }
      await endOnce();
      // write, home or not (a device that already has a home elsewhere): the person made this vault just now, for this
      const next = readFirst(p, { vaults: [made], all: false }, "mine", (v, home, marks) => beginSignIn({ parachute: p, step: "open", vault: v, level: "write", why: "signin", whose: "mine", how, home, marks }, f));
      return "go" in next ? next.go : next.pick.go([made], made);
    } };
}

/** The hub sent the person back with a code: finish that step, keep what it brought, and say where to go next. */
export async function finishStep(code: string, state: string, iss?: string | null): Promise<Next> {
  const { pending, token, vault, level } = await completeSignIn(code, state, undefined, iss);
  const f = fetchFor(pending.whose ?? "theirs");
  // read again: the token goes only where the door says now, or to its issuer
  const p = pending.parachute = await describeAgain(pending.parachute, f);

  if (pending.step === "list" && pending.make) {
    // New vault: this token's one job is to make it; ended whatever comes of that
    const end = () => revoke({ issuer: pending.issuer, clientId: pending.clientId, refreshToken: token.refresh_token, revocationEndpoint: pending.revocationEndpoint });
    let made: string;
    try {
      // the page let this sign-in see the vaults only (Create new vaults unticked): nothing to try
      if (!canCreate(token.scope)) throw new HubRefused(`${placeOf(p)}'s page didn't let Parachute make vaults (Create new vaults was unticked). Nothing was made.`);
      made = await createWithToken(p.accountMcp, token.access_token, pending.make.name, f);
    } catch (e) {
      if (e instanceof HubRefused) throw e;
      throw new Error(`Parachute couldn't tell whether ${pending.make.name} was made. If it was, it shows in Vault in a moment.`);
    } finally { await end(); }
    // only the vault asked for opens as theirs (never another name the hub answers with)
    if (made !== pending.make.name) throw new Error(`${placeOf(p)}'s answer named another vault. Nothing was opened: if ${pending.make.name} was made, it shows in Vault.`);
    return { go: await openMade(p, made, pending.make.line ?? null, f, pending.make.move, pending.make.share) };
  }
  if (pending.step === "list") {
    let listed: Listed;
    let first: FirstVault | null = null;
    const end = () => revoke({ issuer: pending.issuer, clientId: pending.clientId, refreshToken: token.refresh_token, revocationEndpoint: pending.revocationEndpoint });
    try {
      // an account token's `covered` says what the token covers, not whether the person runs the hub (0.9 grants it
      // per vault): that is read from the hub's public list instead
      const theirs = await listWithToken(p.accountMcp, token.access_token, f);
      // asked only when there could be a pick (Mine, and more than one vault)
      const ask = pending.whose === "mine" && theirs.vaults.length > 1;
      const [all, home] = await Promise.all([ask && reachesEvery(p.hub, theirs.vaults, f),
        asksHome(p, pending.whose ?? "theirs", theirs) ? homeWithToken(p.accountMcp, token.access_token, theirs.vaults, f) : null]);
      listed = { vaults: theirs.vaults, all, home, ...(theirs.main ? { main: theirs.main } : {}), ...(theirs.own?.length ? { own: theirs.own } : {}), ...(theirs.shared?.length ? { shared: theirs.shared } : {}), ...(theirs.elsewhere?.length ? { elsewhere: theirs.elsewhere } : {}) };
      // no vault yet, on a Parachute of the person's own whose page let the sign-in make one: the token is kept for that
      // one call, and ended right after it (or when the person leaves)
      if (!listed.vaults.length && pending.whose === "mine" && canCreate(token.scope)) first = firstVault(p, pending.how, token.access_token, end, f);
    } finally {
      // the listing token has done its one job: ended before the page moves on (it could do more than list on some
      // hubs: docs/design/SCOPES.md)
      if (!first) await end();
    }
    if (first && !listed.shared?.length) return { first };
    if (first) await first.end();
    // whether the person reaches every vault there: then the hub's public list is theirs, for vaults made later (newVaults.ts)
    // (strictly: a list cut at MAX_VAULTS is taken as every vault for the pick, never here)
    noteEvery(p.hub, listed.all && listed.vaults.length < MAX_VAULTS);
    // the person said this Parachute is theirs, reaches every vault on it, and the hub says a vault there has no one else
    // in it (`shared: false`): they run it, as the key's own listing would say, so a vault made there later (in the hub's
    // pages, by an AI) opens as theirs (opensAs) and offers Download my vault (T-700 R3 P2-3). Never on Parachute Cloud,
    // where one origin holds many people's vaults (its own listing says which are theirs: ownsOnCloud); never said back
    // here (kept apart from the key's word: a key the hub doesn't know never takes it back)
    // (a later sign-in that could tell, more than one vault there, and no longer finds it so: taken back)
    if (pending.whose === "mine" && p.door !== "cloud" && !onCloud({ issuer: p.issuer })) {
      if (listed.all && listed.own?.length) noteRan(p.hub);
      else if (listed.vaults.length > 1) noteRan(p.hub, false);
    }
    const targetVault = pending.marks?.listed.length === 1 ? pending.marks.listed[0] : undefined;
    if (pending.whose === "theirs" && targetVault && ownsHere(p.issuer, targetVault)) throw new OwnedHere(targetVault);
    // an invited vault the hub lists as shared with the person (Parachute Cloud), beside vaults of their own
    const sharedTarget = targetVault && !listed.vaults.includes(targetVault) ? listed.shared?.find((s) => s.name === targetVault) : undefined;
    // no vault of their own, only vaults shared with them (a guest on Parachute Cloud, T-476), or the invited vault is
    // one of those: it (else the first of those) opens, as someone else's, at the level they were given
    // (in the shell on Parachute Cloud a shared vault can't open here yet: someone with vaults of their own still signs in
    // to those, below)
    if (listed.shared?.length && (!listed.vaults.length || (sharedTarget && !(inShell() && p.door === "cloud")))) {
      noteListed(p.hub, listed.vaults, sharedOf(p, listed));
      undismissOn(p.hub);
      if (inShell() && p.door === "cloud") {
        throw new Error("You have vaults shared with you on Parachute Cloud. Open Parachute Cloud in your browser to read them for now.");
      }
      const s0 = sharedTarget ?? listed.shared[0]!;
      if (targetVault && ownsHere(p.issuer, s0.name)) throw new OwnedHere(s0.name);
      return { go: await beginSignIn({ parachute: p, step: "open", vault: s0.name, level: s0.level, why: "signin", whose: "theirs", how: pending.how,
        back: vaultAt(p.issuer, s0.name), marks: { listed: [s0.name], whose: "theirs", mine: null } }, f) };
    }
    if (!listed.vaults.length) throw new Error(ownWithNone(p, pending.whose) ?? (p.door === "cloud"
      ? "You're signed in, but you have no vault there yet. Make one on Parachute Cloud's website, then sign in again."
      : "You're signed in there, but no vault is yours yet. Ask the owner to give you one."));
    // the hub's session is still in place: its consent for the one vault comes next
    const whose = pending.whose ?? "theirs";
    const next = readFirst(p, listed, whose, (first, home, marks) => beginSignIn({
      parachute: p, step: "open", vault: first, level: home ? "write" : levelAt(p, first), why: "signin", whose, how: pending.how, home, marks,
      ...(targetVault && first === targetVault ? { back: vaultAt(p.issuer, first) } : {}),
    }, f), targetVault);
    return "pick" in next ? next : { go: await next.go };
  }

  // managing who reaches a vault: its admin is held for this visit only, never as the vault's own token
  if (pending.step === "manage") {
    const rec = vault ? savedVault(pending.issuer, vault) : undefined;
    if (!rec) {
      // ended at the hub, its access token too: the app holds no admin it isn't managing with
      endUnheld(pending, token);
      throw new Error("That vault isn't on this device any more. Nothing changed.");
    }
    holdManage(pending, token, vault!);
    return { done: rec, parachute: p, ...(pending.back ? { back: pending.back } : {}), signIn: false, why: "manage" };
  }

  // the last word on it, whatever led here: another person's sign-in never takes the place of the owner's. The owner's own
  // does, whatever they answered to "whose is it", when both tokens name the same account; one that names no one can't be
  // told from another person's
  if (pending.whose !== "mine" && ownsHere(p.issuer, vault!)) {
    const owner = accountOf(savedVault(p.issuer, vault!)!), now = accountOf({ accessToken: token.access_token });
    if (!owner || owner !== now) { endUnheld(pending, token); throw new OwnedHere(vault!, !owner || !now); }
  }
  // a sign-in's first vault: home and whose marks are applied only once the key store accepts the sign-in (keep)
  const rec = await keep(pending, token, vault!);
  // the vault the person chose as home (or the one this device already called home there)
  if (pending.why === "signin" && pending.home && whoseOf(rec) === "mine") setHome(rec.key);
  // a vault the person just made (New vault): their line for it, told to its door now that it is open; quiet either way
  if (pending.say && level === "write") void sayLine(rec, pending.say).catch(() => undefined);
  // Share this folder: the folder's notes move into the vault just made, now that it is open for writing (vault/move.ts)
  // (only from a vault of the person's own this device may change, and never into itself)
  const moveFrom = pending.move ? findVault(pending.move.from) : null;
  if (pending.move && level === "write" && moveFrom && whoseOf(moveFrom) === "mine" && levelIn(moveFrom.scope, moveFrom.vault) === "write" && moveFrom.key !== rec.key) {
    const from = pending.move.from;
    const doors = { from: await doorOf(shellReq, from), to: await doorOf(shellReq, rec.key) };
    const r = await moveFolder(shellReq, doors, from, pending.move.folder, rec.key);
    if (r.error) throw new Error(`${vault} is made. ${r.moved} of ${r.moved + r.left} notes moved into it before one couldn't (${r.error}); the rest are still in ${pending.move.folder}.`);
  } else if (pending.move) throw new Error(`${vault} is made, and nothing moved into it: this device may not change the vault ${pending.move.folder} is in. Move its notes on a device that may.`);
  // the person's own change needed write, and the hub gave it: kept as theirs (vault/reach.ts)
  if (pending.why === "write" && level === "write") noteOwnWrite(rec);
  // the hub gave read where the person asked to change notes: they hold read only there, and asking again won't help
  if (pending.why === "write" && level !== "write") throw new Error(`Your Parachute lets you read ${vault} only, so Parachute can't change notes there.`);
  // an applet allowed on its card is recorded only now that the hub gave what it needs
  if (pending.allow) {
    if (level === "write" || pending.level !== "write") {
      const a = pending.allow;
      deviceGrants().grant(a.subject, a.scope, a.html, a.mode, grantExpiry, a.asked);
      if (a.home) chooseStart(a.home.vault, a.home.noteId);
      if (a.source || a.carry) void import("../applet/carriedStore").then((m) => { if (a.source) m.releaseHere(a.subject, a.source.code); const c = a.carry ? carriedOf(a.carry) : null; if (c) { m.markWithdrawn(c.subject, false); void m.keepCarried(c); } }, () => { /* the next Allow carries it */ });
    } else throw new Error(`Your Parachute allows read only in ${vault}, so it can't let this applet change notes there. Nothing was allowed.`);
  }
  return { done: rec, parachute: p, ...(pending.back ? { back: pending.back } : {}), signIn: pending.why === "signin", why: pending.why };
}

/** For the owner of a door on their own Cloudflare (it says "cloud" or "personal", at an address that
 *  isn't Parachute Cloud's, also when it serves this page) with no vault yet: where to make one (OAuthCallback offers
 *  the page by these words). Null for anyone else. */
const ownWithNone = (p: Parachute, whose: "mine" | "theirs" | undefined) => (whose === "mine" && runsCloudWorkers(p.door) && p.issuer !== CLOUD
  ? "You're signed in, but you have no vault there yet. Make one on your Parachute's own page, then sign in again." : null);

/** What a refusal calls the Parachute: Parachute Cloud by its name, any other (a personal door, a box) as theirs. */
const placeOf = (p: Parachute) => (p.door !== "personal" && (p.door === "cloud" || onCloud(p)) ? "Parachute Cloud" : "Your Parachute");

/** Keep one vault, with its own token; an older sign-in of the same vault here is ended. */
async function keep(pending: Pending, token: TokenResponse, vault: string): Promise<VaultRecord> {
  const p = pending.parachute;
  const url = vaultUrlFrom(p.vaultTemplate, vault);
  const before = savedVault(p.issuer, vault);
  // what the person already said of this vault: read before the record is kept
  const said = whoseSaid({ issuer: p.issuer, vault });
  // what the door is and its public name, as this sign-in read them in its descriptor (parachute.ts describe), on every
  // vault kept there: one door reads one way (a personal door says "cloud" until it moves to its own word). A hub that
  // answered none (404) says nothing of its door: this vault keeps its own (one new here takes the one the vaults kept
  // there all have), and no other vault's changes.
  const there = savedOn(p.issuer);
  // (a personal door's earlier records say "cloud": one that says "personal" beside it says what the door is)
  const doorThere = there.length && there.every((v) => v.door === there[0].door) ? there[0].door
    : there.length && there.every((v) => runsCloudWorkers(v.door)) ? "personal" : undefined;
  const door = p.undescribed ? (before ? before.door : doorThere) : parseDoor(p.door);
  // (a door that couldn't be asked just now: the name kept of this vault stays, and its token goes to the issuer)
  const publicOrigin = p.unanswered ? before?.publicOrigin : p.publicOrigin;
  const onNotKept = () => endUnheld(pending, token);
  let rec: VaultRecord;
  try {
    rec = await saveVaultKept(
      { issuer: p.issuer, vault, tokenEndpoint: pending.tokenEndpoint, ...(pending.revocationEndpoint ? { revocationEndpoint: pending.revocationEndpoint } : {}), clientId: pending.clientId,
        accessToken: token.access_token, refreshToken: token.refresh_token, expiresAt: token.expires_in ? Date.now() + token.expires_in * 1000 : undefined, scope: token.scope ?? "",
        addedAt: before?.addedAt ?? new Date().toISOString(), ...(p.undescribed && before?.url && onIssuer(before.url, p.issuer) ? { url: before.url } : url !== vaultUrlOf({ issuer: p.issuer, vault }) ? { url } : {}), ...(door ? { door } : {}), ...(publicOrigin ? { publicOrigin } : {}) },
      () => {
        // the device's home stays where it is until this sign-in says otherwise (a new record of a vault it held would
        // otherwise count as newer); whose each listed vault is, as the person said before the consent
        if (pending.why === "signin") holdHome();
        if (pending.why === "signin" && pending.marks) sayWhose(p.issuer, pending.marks);
        if (!p.undescribed && !p.unanswered) for (const v of there) if (v.vault !== vault && (v.door !== door || v.publicOrigin !== publicOrigin)) updateVault(v.key, { door, publicOrigin });
      },
      onNotKept,
    );
  } catch (e) {
    // Only revoke immediately when the key store definitely refused; on timeout saveVaultKept defers revocation until rolled back or rejected.
    if (e instanceof KeyStoreRefusedError) onNotKept();
    throw e;
  }
  if (before?.refreshToken && before.refreshToken !== token.refresh_token) void revoke(before);
  // whose it is (the sign-in said it of every vault it listed, before the consent): their answer on Add a Parachute,
  // for a vault this device still hasn't been told about. Signing in again never changes what they already said of a vault
  // (Settings does), and a trusted vault stays trusted.
  const to = said === null ? pending.whose : null;
  if (to && !(to === "theirs" && whoseOf(rec) === "trusted")) setWhose(rec, to);
  // signed in again to a vault of their own there: a browser signed out of this hub's notifications may be registered
  // there again (webPush.ts); a narrowing, an Allow or another's vault doesn't
  if (pending.why === "signin" && whoseOf(rec) === "mine") void import("../services/webPush").then((w) => w.liftWebPushOff(originOf(p.issuer))).catch(() => {});
  return rec;
}

/** An error of a sign-in step, in words for the person. */
export const signInWords = (err: unknown) => err instanceof TypeError ? "Your Parachute didn't answer." : err instanceof Error ? err.message : "Your Parachute didn't answer.";

/** Sign out of a whole Parachute on this device: each of its vaults, as Settings signs out of one. */
/** The vaults this device is signed in to on one Parachute: what "Sign out of" it signs out of (Settings, through the
 *  unsent-work ask: shell/Outbox.tsx useSignOutGuard). */
export function vaultsOn(issuer: string): VaultRecord[] {
  return listVaults().filter((x) => x.issuer === issuer);
}

export type { Pending };
