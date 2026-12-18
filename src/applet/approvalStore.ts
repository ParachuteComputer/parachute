// Signed approvals on this device (approvals.ts is the rule): read from and written to the person's home vault, the
// newest number seen for each applet (the floor that keeps an old approval from being put back), the anchor (a root
// key's public half, put here by the person) and the newest key list it signed. The approval is signed natively
// (src-tauri/src/approve.rs) after the device unlock; a device without the person's key (a browser tab) has no
// approvals and keeps its own Allow, as before.
import { withAppPin } from "../shell/pin";
import { nativeNow } from "../services/native";
import { npubDecode } from "../services/npub";
import { homeVault } from "../shell/frameSource";
import { clientFor, keptClientFor } from "../vault/client";
import { isMine } from "../vault/whose";
import { readWords } from "../vault/words";
import { sharedOn } from "../vault/newVaults";
import { listVaults, originOf, type VaultRecord } from "../vault/store";
import { registerVaultForgetter } from "../vault/forget";
import { stripExt } from "./contract";
import { APPROVAL_TAG, KEYS_PATH, KEYS_TAG, PICK_CODE, approvalContent, approvalPath, checkApproval, checkKeyList, decide, dOf, newestOf, circlesIn, pickIn, pickRead, revokeFloor, trustedKeys, type Content, type Decision, type PickRead, type KeyList, type SignedEvent, type Subject } from "./approvals";
import type { VaultRef } from "./vaultPick";
import { deviceAgent } from "../shell/agent";
import { withdrawCarried } from "./carriedStore";
import { typedFor } from "../vault/builtins";

const SEEN_KEY = "parachute.approvals.seen.v1";
const ANCHOR_KEY = "parachute.anchor.v1";
const LIST_SEEN_KEY = "parachute.keys.seen.v1";
/** The newest approval this device signed for each applet, as signed: read with the home's (each checked as they are),
 *  so a pick made here holds here even when the home couldn't take it. */
const MINE_KEY = "parachute.approvals.mine.v1";
const store = () => (typeof localStorage === "undefined" ? null : localStorage);
const readMap = (k: string): Record<string, unknown> => { try { const v = JSON.parse(store()?.getItem(k) ?? "{}") as unknown; return v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {}; } catch { return {}; } };
const writeMap = (k: string, m: Record<string, unknown>) => {
  try {
    if (Object.keys(m).length) store()?.setItem(k, JSON.stringify(m));
    else store()?.removeItem(k);
  } catch { /* this session */ }
};

registerVaultForgetter("approvals", (scope) => {
  const s = store();
  if (!s) return;
  const prefix = `${scope.origin}|${scope.vaultName}|`;
  for (const key of [SEEN_KEY, MINE_KEY]) {
    if (s.getItem(key) === null) continue;
    const m = { ...readMap(key) };
    for (const d of Object.keys(m)) if (d.startsWith(prefix)) delete m[d];
    if (Object.keys(m).length) s.setItem(key, JSON.stringify(m));
    else s.removeItem(key);
  }
  if (s.getItem(ANCHOR_KEY) !== null) {
    const anchors = { ...readMap(ANCHOR_KEY) };
    const removedAnchor = typeof anchors[scope.vaultKey] === "string" ? (anchors[scope.vaultKey] as string) : null;
    delete anchors[scope.vaultKey];
    if (Object.keys(anchors).length) s.setItem(ANCHOR_KEY, JSON.stringify(anchors));
    else s.removeItem(ANCHOR_KEY);
    if (removedAnchor && !Object.values(anchors).includes(removedAnchor) && s.getItem(LIST_SEEN_KEY) !== null) {
      const seen = { ...readMap(LIST_SEEN_KEY) };
      delete seen[removedAnchor];
      if (Object.keys(seen).length) s.setItem(LIST_SEEN_KEY, JSON.stringify(seen));
      else s.removeItem(LIST_SEEN_KEY);
    }
  }
});

/** The highest approval number this device has seen for an applet. */
export const floorOf = (s: Subject): number | null => { const v = readMap(SEEN_KEY)[dOf(s)]; return typeof v === "number" ? v : null; };
export const raiseFloor = (s: Subject, n: number) => { const m = readMap(SEEN_KEY); if (typeof m[dOf(s)] !== "number" || (m[dOf(s)] as number) < n) writeMap(SEEN_KEY, { ...m, [dOf(s)]: n }); };

/** The anchor this device holds for its home (hex), if the person put one here. */
export const anchorNow = (): string | null => { const h = homeVault(); const v = h ? readMap(ANCHOR_KEY)[h.key] : null; return typeof v === "string" && /^[0-9a-f]{64}$/.test(v) ? v : null; };
export function setAnchor(npubOrHex: string | null): void {
  const h = homeVault();
  if (!h) throw new Error("There's no main vault yet.");
  const hex = npubOrHex === null ? null : /^[0-9a-f]{64}$/.test(npubOrHex.trim()) ? npubOrHex.trim() : npubDecode(npubOrHex.trim());
  if (npubOrHex !== null && !hex) throw new Error("That isn't a public key (npub1… or 64 hex characters).");
  const m = { ...readMap(ANCHOR_KEY) };
  if (hex) m[h.key] = hex; else delete m[h.key];
  writeMap(ANCHOR_KEY, m);
}

let own: Promise<string | null> | null = null;
/** The person's key on this device (hex), or null where there is none (a browser tab). */
export function ownKey(): Promise<string | null> {
  own ??= nativeNow().then(async (n) => { if (!n) return null; const k = await n.keyring(); return /^[0-9a-f]{64}$/.test(k.everyday) ? k.everyday : npubDecode(k.everyday); }).catch(() => null);
  return own;
}
/** Forget the key read (a key made, imported or forgotten here). */
export const forgetOwnKey = () => { own = null; };

/** The newest key list in the home vault the anchor signed, newer than any this device has seen. */
async function keyList(home: VaultRecord, anchor: string, kept = false): Promise<KeyList | null> {
  const rows = await (kept ? keptClientFor(home) : clientFor(home)).queryNotes({ tag: KEYS_TAG, includeMetadata: true, limit: 5 }).catch(() => []);
  const seen = readMap(LIST_SEEN_KEY)[anchor];
  let best: KeyList | null = null;
  for (const r of rows) {
    if (stripExt(r.path ?? "") !== KEYS_PATH || !typedFor(r, KEYS_TAG)) continue;
    const l = checkKeyList((r.metadata as Record<string, unknown> | undefined)?.keys, anchor, typeof seen === "number" ? seen : null);
    if (l && (!best || l.seq > best.seq)) best = l;
  }
  if (best) writeMap(LIST_SEEN_KEY, { ...readMap(LIST_SEEN_KEY), [anchor]: best.seq });
  return best;
}

/** The keys whose approvals count here now. */
export async function trustedNow(kept = false): Promise<Set<string>> {
  const home = homeVault(), anchor = anchorNow();
  const list = home && anchor ? await keyList(home, anchor, kept) : null;
  return trustedKeys({ own: await ownKey(), anchor, list });
}

/** Whether this device signs approvals: it holds the person's key, and a home of theirs. */
export async function signsHere(): Promise<boolean> { const home = homeVault(); return !!home && isMine(home) && !!(await ownKey()); }
/** Whether this device checks approvals: it holds the person's key (or an anchor), and a home of theirs. */
export async function approvalsHere(): Promise<boolean> {
  const home = homeVault();
  return !!home && isMine(home) && (!!(await ownKey()) || !!anchorNow());
}

export const subjectOf = (rec: Pick<VaultRecord, "issuer" | "vault">, record: string, applet: string): Subject => ({ hub: originOf(rec.issuer), vault: rec.vault, record, applet });

type ApprovalRow = { id: string; updatedAt?: string; metadata?: Record<string, unknown> };
async function rowsFor(home: VaultRecord, s: Subject, kept = false): Promise<ApprovalRow[]> {
  const path = approvalPath(s);
  const rows = await (kept ? keptClientFor(home) : clientFor(home)).queryNotes({ pathPrefix: path, includeMetadata: true, limit: 10 });
  // at its path, and on a schema-34 vault also of its type: both locks (vault/builtins.ts typedFor)
  return (rows as (ApprovalRow & { path?: string })[]).filter((r) => stripExt(r.path ?? "") === path && typedFor(r, APPROVAL_TAG));
}

/** The approvals for a subject: the home vault's (from the copy kept of the read, `kept`), and the one this device
 *  signed last. Each is checked by `decide` as any other is. */
async function eventsFor(home: VaultRecord, s: Subject, kept: boolean): Promise<unknown[]> {
  const mine = readMap(MINE_KEY)[dOf(s)];
  return [...(await rowsFor(home, s, kept).catch(() => [])).map((r) => r.metadata?.approval), ...(mine ? [mine] : [])];
}

/** What the approvals in the home vault say about this exact code and asks, on this device. A newer one seen raises
 *  the floor. null: this device doesn't check approvals. Read from the copy kept of the approvals at once (the signed
 *  list as last read, vault/readCache.ts), the home vault asked behind it: the applet screen reads again when its
 *  answer differs, so a taking back stops the applet as soon as that read answers (review finding 16).
 *  `scope`: the asks' hash; for an applet that reaches across vaults, made from the pick the newest approval holds
 *  (docs/ACCESS.md proposal 5): read first, then hashed, then decided. The pick that runs is `content.vaults`. */
/** What the newest approval holds that its asks' hash is made with: the vaults picked and the Techne circles ticked.
 *  One value, so an asks callback can't take one and drop the other (a review found Settings dropping circles). */
export type Picked = { vaults: VaultRef[] | null; circles: string[] | null };
export async function approvalFor(s: Subject, code: string, scope: string | ((picked: Picked) => Promise<string>), now = Date.now(), kept = true): Promise<Decision | null> {
  const home = homeVault();
  if (!home || !(await approvalsHere())) return null;
  // `kept: false`: from the home vault itself, not the copy kept of it (a Techne write, which can't be undone, waits for
  // a taking back made on another device: docs/design/TECHNE.md)
  const events = await eventsFor(home, s, kept);
  const trusted = await trustedNow(true);
  const asks = typeof scope === "string" ? scope : await scope({ vaults: pickIn(events, s, trusted, now, floorOf(s)), circles: circlesIn(events, s, trusted, now, floorOf(s)) });
  const d = decide(events, s, code, asks, trusted, now, floorOf(s));
  const newest = d.run ? d.content : d.newest;
  if (newest && (d.run || d.why !== "older")) raiseFloor(s, newest.n + (newest.approved ? 0 : 0.5));
  return d;
}

/** Sign (on this device, after its unlock) and write an approval of this exact code, or with `approved: false` the
 *  taking back of one. Throws when it can't be signed (no key, the unlock cancelled, a wrong PIN); `written`
 *  says whether it reached the home vault. `signed` is told between the two: once it is, this never throws, so a
 *  caller that only needs the signature goes on from there and lets the write finish behind it (`allowSigned`). */
export async function signApproval(o: { subject: Subject; name: string; approved: boolean; code: string; scope: string; face?: string[]; passcode?: string | null; runs?: "sealed" | "approved-code"; vaults?: readonly VaultRef[] | null; circles?: readonly string[] | null;
  /** Told as soon as it is signed, before it is written to the home vault (a pick holds here at once). */ signed?: (c: Content) => void }): Promise<{ ev: SignedEvent; written: boolean }> {
  const home = homeVault();
  const native = await nativeNow();
  if (!home || !native) throw new Error("Approving for every device needs the Parachute app with your key.");
  const content = approvalContent({ subject: o.subject, approved: o.approved, code: o.code, scope: o.scope, now: Date.now(), seen: floorOf(o.subject), face: o.face, device: deviceName(), runs: o.runs, vaults: o.vaults, circles: o.circles });
  // a caller with no PIN box of its own (a taking back, Techne's): the app's PIN sheet, when Rust asks for it
  const sign = (p: string | null) => native.approvalSign(JSON.stringify(content), dOf(o.subject), o.name, p);
  const ev = await (o.passcode === undefined ? withAppPin(o.approved ? `Approve «${o.name}»` : `Stop «${o.name}»`, sign) : sign(o.passcode)) as SignedEvent;
  raiseFloor(o.subject, content.n + (o.approved ? 0 : 0.5));
  writeMap(MINE_KEY, { ...readMap(MINE_KEY), [dOf(o.subject)]: ev });
  o.signed?.(content);
  // signed: a home Parachute may only read (docs/design/SCOPES.md) still leaves this device's own Allow; the other
  // devices then ask for themselves
  const written = await writeApproval(home, o.subject, o.name, ev).then(() => true, () => false);
  return { ev, written };
}

/** Allow on a card: over as soon as the approval is signed (it holds on this device from then), with the write to the
 *  home vault going on behind it. `written` settles when that write does: false when the home couldn't take it (this
 *  device keeps its Allow; the others ask for themselves). Throws as `signApproval` does, when it wasn't signed. */
export function allowSigned(o: Omit<Parameters<typeof signApproval>[0], "signed">): Promise<{ content: Content; written: Promise<boolean> }> {
  return new Promise((done, fail) => {
    const all = signApproval({ ...o, signed: (content) => done({ content, written: all.then((r) => r.written, () => false) }) });
    all.catch(fail);
  });
}
/** What the person reads when an Allow held here but its record didn't reach the home vault. */
export const ALLOW_NOT_KEPT = "Allowed on this device. Your other devices will ask for themselves: the approval couldn't be saved to your main vault.";

/** Revoke, wherever the person taps it (the applet's menu, Settings): whatever happens next, this device doesn't allow
 *  the applet again from an approval made before now; and on a device with the person's key the approval is taken back
 *  on every device (signed after the unlock, or with Confirm with the PIN, the PIN). `applet`: its manifest id, or null when its note is
 *  gone or unread, and the approval in the home vault says which it was. Returns what to tell the person when the
 *  taking back went no further than this device, else null. */
export async function takeBack(rec: Pick<VaultRecord, "issuer" | "vault">, record: string, name: string, applet: string | null, seen: number | null = null): Promise<string | null> {
  const at = subjectOf(rec, record, applet ?? "");
  raiseFloor(at, revokeFloor(Date.now(), seen, floorOf(at)));
  // on Parachute Cloud: the Allow carried to the person's other devices is taken back too (applet/carriedStore.ts)
  // (not waited for: stopping here never waits on the hub)
  void withdrawCarried(rec, record, applet).catch(() => {});
  if (!(await signsHere())) return null;
  try {
    const id = applet ?? await approvedApplet(at);
    // nothing of this applet's was approved for every device: there is nothing to take back
    if (id === null) return null;
    const r = await signApproval({ subject: { ...at, applet: id }, name, approved: false, code: "", scope: "" });
    return r.written ? null : "Stopped on this device. Your other devices keep running it until Parachute can change notes in your main vault.";
  } catch (e) {
    return `Stopped on this device only: ${e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message).replace(/\.$/, "") : "the taking back couldn't be signed"}.`;
  }
}

/** Which applet the approvals kept for this record name: the newest that is the person's own (signed by a key that
 *  counts, for the applet it says), so a row someone else wrote into the vault can't aim the taking back elsewhere.
 *  Throws when the home can't be read. */
async function approvedApplet(at: Subject): Promise<string | null> {
  const home = homeVault();
  if (!home) return null;
  const trusted = await trustedNow();
  let best: { n: number; applet: string } | null = null;
  for (const r of await rowsFor(home, at)) {
    const ev = r.metadata?.approval;
    let said: unknown;
    try { said = (JSON.parse(String((ev as { content?: unknown } | undefined)?.content)) as { subject?: { applet?: unknown } }).subject?.applet; } catch { continue; }
    if (typeof said !== "string" || !said) continue;
    const c = checkApproval(ev, { ...at, applet: said }, trusted, Date.now());
    if (c.ok && (!best || c.content.n > best.n)) best = { n: c.content.n, applet: said };
  }
  return best?.applet ?? null;
}

/** The approvals kept in the home vault for a subject (the events as written; `decide` checks them). */
export async function readApprovals(s: Subject): Promise<unknown[]> {
  const home = homeVault();
  if (!home) return [];
  return (await rowsFor(home, s)).map((r) => r.metadata?.approval);
}

/** Keep a signed approval in the home vault, where the person's other devices read it. */
export const writeApprovalEvent = (home: VaultRecord, s: Subject, name: string, ev: SignedEvent) => writeApproval(home, s, name, ev);

async function writeApproval(home: VaultRecord, s: Subject, name: string, ev: SignedEvent): Promise<void> {
  const c = clientFor(home);
  const [was] = await rowsFor(home, s);
  const body = `${name}: ${JSON.parse(ev.content).approved ? "approved" : "taken back"} (signed). See docs/design/APP-RECORD.md.`;
  if (was) await c.updateNote(was.id, { content: body, metadata: { ...(was.metadata ?? {}), approval: ev }, ...(was.updatedAt ? { if_updated_at: was.updatedAt } : {}) } as Parameters<typeof c.updateNote>[1]);
  else await c.createNote({ path: approvalPath(s), content: body, tags: [APPROVAL_TAG], metadata: { approval: ev } } as Parameters<typeof c.createNote>[0]);
}

// ── picks of Parachute's own applets (docs/ACCESS.md proposal 5) ──

/** The pick signed for an applet (one of Parachute's own names `parachute:<id>`), read from the newest approval that
 *  counts (approvals.ts `pickRead`: unconfirmed where one was seen and none counts now). `undefined`: this device
 *  doesn't check approvals (no key, no anchor), and keeps its own. */
export async function signedPick(s: Subject, now = Date.now(), kept = true): Promise<PickRead | undefined> {
  const home = homeVault();
  if (!home || !(await approvalsHere())) return undefined;
  // `kept: false`: from the main vault itself, not the copy kept of its last read (a list read once per screen)
  const events = kept ? await eventsFor(home, s, true) : [...(await rowsFor(home, s, false)).map((r) => r.metadata?.approval), ...((m) => (m ? [m] : []))(readMap(MINE_KEY)[dOf(s)])];
  const trusted = await trustedNow(true);
  const floor = floorOf(s);
  const { newest } = newestOf(events, s, trusted, now);
  const read = pickRead(newest, floor);
  // the newest seen raises the floor, as for any approval: last week's wider pick can't be put back over it
  if (newest && (floor === null || newest.n >= floor)) raiseFloor(s, newest.n + (newest.approved ? 0 : 0.5));
  return read;
}

/** Sign a pick for one of Parachute's own applets: an approval holding the pick alone. Throws as `signApproval` does. */
export const signPick = (s: Subject, name: string, vaults: readonly VaultRef[] | null, passcode?: string | null, signed?: (c: Content) => void) =>
  signApproval({ subject: s, name, approved: true, code: PICK_CODE, scope: PICK_CODE, vaults, passcode, signed });

/** What this device calls itself on an approval it signs. */
export function deviceName(ua: string = deviceAgent()): string {
  // an iPhone's user agent says "like Mac OS X": it is asked first
  return /Android/i.test(ua) ? "Android" : /iPhone/i.test(ua) ? "iPhone" : /iPad/i.test(ua) ? "iPad" : /Mac/i.test(ua) ? "Mac" : /Linux/i.test(ua) ? "Linux" : /Windows/i.test(ua) ? "Windows" : "a device";
}

/** Whether approving code here asks the Parachute PIN: only with Confirm with the PIN (src-tauri/src/levels.rs, pin.rs);
 *  no level asks it on a device that confirms with its own unlock (T-765). */
export async function passcodeHere(): Promise<boolean> { const n = await nativeNow(); return n ? n.levelsStatus().then((s) => s.confirm === "pin", () => false) : false; }

// ── the main vault, signed (T-476, several vaults: DESIGN §2 "Your devices agree") ──
// The person's choice of main vault is one signed approval, written into every vault of theirs this device may change:
// a new device finds it in whichever of their vaults it signs in to first, before it knows which is main (approvals
// otherwise live in the main vault). The newest that counts wins; one written by an AI or a door counts for nothing
// (it isn't signed by a key the person trusts). Its pick names the main vault.

/** The one subject of the choice: the same on every device and in every vault. */
export const MAIN_SUBJECT: Subject = { hub: "parachute", vault: "main", record: "parachute-main-vault", applet: "parachute-main" };
const MAIN_NAME = "Main vault";
/** The person's own vaults this device may change: where the choice is kept (but shared ones, signMain). */
const ownWritable = () => listVaults().filter((v) => isMine(v) && (` ${v.scope} `.includes(` vault:${v.vault}:write `) || ` ${v.scope} `.includes(" vault:write ")));

/** Sign the choice of `main` (after the device's unlock) and keep it in the main vault and the person's other own
 *  vaults that no one else shares (T-625: never a signed record in a shared vault). Resolves to how many it reached.
 *  Throws when it can't be signed (no key, the unlock cancelled). */
export async function signMain(main: Pick<VaultRecord, "issuer" | "vault">, passcode?: string | null): Promise<number> {
  const native = await nativeNow();
  if (!native || !(await ownKey())) throw new Error("Your other devices follow this choice once it is signed with your key, which this device doesn't hold.");
  const content = approvalContent({ subject: MAIN_SUBJECT, approved: true, code: PICK_CODE, scope: PICK_CODE, now: Date.now(), seen: floorOf(MAIN_SUBJECT), vaults: [{ hub: originOf(main.issuer), vault: main.vault }] });
  const sign = (p: string | null) => native.approvalSign(JSON.stringify(content), dOf(MAIN_SUBJECT), MAIN_NAME, p);
  const ev = await (passcode === undefined ? withAppPin(`Sign ${MAIN_NAME}`, sign) : sign(passcode)) as SignedEvent;
  raiseFloor(MAIN_SUBJECT, content.n);
  writeMap(MINE_KEY, { ...readMap(MINE_KEY), [dOf(MAIN_SUBJECT)]: ev });
  // never into a vault other people share (its door's words say `shared`); always into the main vault chosen, which
  // a new device reads first, shared or not
  const mainKey = `${originOf(main.issuer)} ${main.vault}`;
  const checked = await Promise.all(ownWritable().map(async (v) => {
    if (`${originOf(v.issuer)} ${v.vault}` === mainKey) return v;
    if (sharedOn(v.issuer).some((s) => s.name === v.vault)) return null;
    // (a door that says no words, as before core 0.9's: kept there, as in 0.9.0; one out of reach fails the write too)
    return (await readWords(v))?.shared ? null : v;
  }));
  const targets = checked.filter((v): v is VaultRecord => v !== null);
  const wrote = await Promise.all(targets.map((v) => writeApproval(v, MAIN_SUBJECT, MAIN_NAME, ev).then(() => 1, () => 0)));
  return wrote.reduce((a, b) => a + b, 0);
}

/** The newest signed choice of main vault found in any vault of the person's this device holds (and the one it signed
 *  last), by the keys trusted here, with its number. Null on a device without the person's key (one with an anchor only
 *  keeps its own choice: its trust is read from its main vault, which following would move), or when none counts. */
export async function signedMain(now = Date.now()): Promise<{ ref: VaultRef; n: number } | null> {
  if (!(await ownKey())) return null;
  // (read from every vault of theirs, shared ones too: a record there can't be forged, and 0.9.0 wrote it there)
  const own = listVaults().filter((v) => isMine(v));
  const rows = (await Promise.all(own.map((v) => rowsFor(v, MAIN_SUBJECT).catch((): ApprovalRow[] => [])))).flat();
  const mine = readMap(MINE_KEY)[dOf(MAIN_SUBJECT)];
  const events = [...rows.map((r) => r.metadata?.approval), ...(mine ? [mine] : [])];
  const { newest } = newestOf(events, MAIN_SUBJECT, await trustedNow(), now);
  if (!newest?.approved) return null;
  if (floorOf(MAIN_SUBJECT) === null || newest.n >= (floorOf(MAIN_SUBJECT) ?? 0)) raiseFloor(MAIN_SUBJECT, newest.n);
  else return null;
  const ref = newest.vaults?.[0];
  return ref ? { ref, n: newest.n } : null;
}
