// Sharing a vault with a friend (docs/design/SHARING.md): the shell's side. The owner's calls (who is in, invite, take
// back, end) are tools of the vault's hub's account MCP that the person's key signs (native `sharingTool`); the friend
// reads an invite with nothing but its code, and accepts it with their key (native `acceptInvite`). The names of a
// vault's people, for naming who wrote what, are read with the vault's own sign-in (the hub's `names`).
import type { PeopleNames } from "../applet/changes";
import type { PeopleRow, PersonRow, WorkingRulesStatus } from "../applet/modules/vaults";
import { nativeNow, type InviteView } from "../services/native";
import { lastRefreshFailure, refreshOnce, withCurrentToken } from "./client";
import { endedSaying } from "./failure";
import { SIGN_IN_AGAIN_WHERE } from "../copy/signInEnded";
import { findVault, originOf, runsCloudWorkers, savedNow, vaultUrlNow, type VaultRecord } from "./store";
import { isVaultName } from "./address";
import { onCloud } from "./onCloud";
import { inShell } from "./oauth";
import type { Level } from "./parachute";
import { downloadOut, saveBlobOut, type Progress } from "../shell/device";
import { registerVaultForgetter } from "./forget";

/** The hub a vault is on, when its account door is there (a box); null for a vault that lives on another host (Cloud). */
export const sharingHub = (rec: VaultRecord): string | null => (rec.url ? null : originOf(rec.issuer));

/** Parachute Cloud shares by email (T-476): its account door, called with the vault's own sign-in, no key. A personal
 *  door runs the same door (it may still say "cloud"); it sends no mail, and refuses sharing until its gate, in its
 *  own words. */
export const sharesByEmail = (rec: VaultRecord): boolean => runsCloudWorkers(rec.door);
/** Where that door is, in the words of its errors: Parachute Cloud by its name, any other (a personal door, a box) as
 *  the person's own. The same rule as signInFlow.ts placeOf. */
const placeOf = (rec: VaultRecord) => (rec.door !== "personal" && (rec.door === "cloud" || onCloud(rec)) ? "Parachute Cloud" : "Your Parachute");

const CLOUD_MS = 20_000;
/** One call to Cloud's sharing door with this vault's own sign-in (the person's own Parachute's token for it). `under`:
 *  where on Cloud's account door (the vault's own place, or `/account` for account endpoints like `/summary` and `/display-name`, T-641). */
async function cloudCall<T>(rec: VaultRecord, method: string, path: string, body?: unknown, under = `/account/vaults/${encodeURIComponent(rec.vault)}`): Promise<T> {
  const f = withCurrentToken(rec.key, fetch);
  const late = () => new Error(`${placeOf(rec)} didn't answer in time. Try again.`);
  // its own time: a call the person waited on a sheet for (the kit waits as long as the sheet is up) never hangs after it
  const send = (token: string) => f(`${originOf(rec.issuer)}${under}${path}`, {
    method, cache: "no-store", signal: AbortSignal.timeout(CLOUD_MS),
    headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }).catch((e: unknown) => { throw (e as { name?: string })?.name === "TimeoutError" ? late() : e; });
  let res = await send(findVault(rec.key)?.accessToken ?? rec.accessToken);
  // the sign-in past its time (T-476 sims: every Send was "answered 401" half an hour in, until a reload): renewed once,
  // as the vault's own reads renew it (client.ts), and sent again; a renewal Cloud refuses is said in plain words
  if (res.status === 401) {
    // the renewal on the same limit: a token endpoint that never answers is no answer, not Send busy for the kit's hour
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fresh = await Promise.race([refreshOnce(rec.key), new Promise<never>((_, no) => { timer = setTimeout(() => no(late()), CLOUD_MS); })])
      .finally(() => clearTimeout(timer));
    if (fresh) { void res.body?.cancel().catch(() => {}); res = await send(fresh); }
    else if (lastRefreshFailure(rec.key) === "refused") throw Object.assign(new Error(`${endedSaying(rec)} ${SIGN_IN_AGAIN_WHERE}`), { code: "signed_out", status: 401 });
  }
  const json = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
  if (!res.ok) throw Object.assign(new Error(json?.message ?? `${placeOf(rec)} answered ${res.status}.`), { code: json?.error ?? String(res.status), status: res.status });
  return json as T;
}

type CloudWorkingRules = { state?: unknown; label?: unknown; at?: unknown };
type CloudPerson = { id: string; name: string; email: string; can: "read" | "write"; signs_in: "email" | "key"; working_rules?: CloudWorkingRules };
type CloudInvite = { id: string; name: string; email: string; can: "read" | "write"; expires_at: string };

function parseWorkingRules(raw: unknown): WorkingRulesStatus | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const w = raw as CloudWorkingRules;
  if (w.state !== "using" && w.state !== "changed" && w.state !== "not_using" && w.state !== "unknown") return undefined;
  if (typeof w.label !== "string") return undefined;
  return { state: w.state, label: w.label, ...(typeof w.at === "string" ? { at: w.at } : {}) };
}

/** Who else is in a vault on Cloud, and its open invites, for its owner. A vault not theirs: `not_owner`. */
async function cloudPeople(rec: VaultRecord): Promise<PeopleRow> {
  try {
    // (the person's display name beside it: never a reason the list fails)
    const [r, mine] = await Promise.all([cloudCall<{ people: CloudPerson[]; invites: CloudInvite[] }>(rec, "GET", "/people"), accountName(rec).catch(() => null)]);
    return {
      people: r.people.map((p) => {
        const workingRules = parseWorkingRules(p.working_rules);
        return { key: p.id, name: p.name, role: p.can === "write" ? "member" : "read", email: p.email, signsIn: p.signs_in, ...(workingRules ? { workingRules } : {}) };
      }),
      invites: r.invites.map((i) => ({ id: i.id, name: i.name, expires_at: i.expires_at, email: i.email, can: i.can })),
      from: mine?.name ?? savedFrom(), byEmail: true,
    };
  } catch (e) {
    const code = (e as { code?: string }).code;
    const status = (e as { status?: number }).status;
    if (code === "vault_not_found" || code === "404" || code === "not_owner" || code === "forbidden" || code === "403" || status === 403) return { people: null, invites: null, why: "not_owner" };
    // a personal Cloudflare door: it invites nobody until its gate (the next slice), and says so
    if (code === "sharing_unavailable") return { people: null, invites: null, why: "no_hub" };
    throw e;
  }
}

const refusal = (e: unknown) => (e && typeof e === "object" && typeof (e as { code?: unknown }).code === "string" ? (e as { code: string; message?: string }) : null);

/** Who else is in the vault, and its open invites: for its owner, signed by the key. */
export async function vaultPeople(rec: VaultRecord): Promise<PeopleRow> {
  if (sharesByEmail(rec)) return cloudPeople(rec);
  const hub = sharingHub(rec);
  if (!hub) return { people: null, invites: null, why: "no_hub" };
  const native = await nativeNow();
  if (!native?.sharingTool) return { people: null, invites: null, why: "no_key" };
  try {
    const r = (await native.sharingTool(hub, "list-access", { vault: rec.vault })) as { access?: unknown[]; invites?: unknown[] };
    // a hub before sharing (core T-476) lists access without invites: it can't invite anyone yet
    if (!Array.isArray(r.invites)) return { people: null, invites: null, why: "no_hub" };
    const people: PersonRow[] = (Array.isArray(r.access) ? r.access : []).flatMap((a) => {
      const x = a as Record<string, unknown>;
      return typeof x.pubkey === "string" && x.vault === rec.vault ? [{ key: x.pubkey, name: typeof x.name === "string" ? x.name : null, role: typeof x.role === "string" ? x.role : "read" }] : [];
    });
    const invites = (Array.isArray(r.invites) ? r.invites : []).flatMap((i) => {
      const x = i as Record<string, unknown>;
      return typeof x.id === "string" && typeof x.name === "string" && typeof x.expires_at === "string" ? [{ id: x.id, name: x.name, expires_at: x.expires_at }] : [];
    });
    return { people, invites, from: savedFrom() };
  } catch (e) {
    const r = refusal(e);
    if (r?.code === "not_owner") return { people: null, invites: null, why: "not_owner" };
    if (r?.code === "unknown_key") return { people: null, invites: null, why: "unknown_key" };
    if (r?.code === "no_key") return { people: null, invites: null, why: "no_key" };
    // any other refusal (a vault the hub doesn't have, its trouble) is a problem to show, in the hub's words
    if (r) throw new Error(r.message ?? r.code);
    throw e;
  }
}

/** The person's own name, as the people they invite see it, kept on this device for the next invite. */
const FROM = "parachute.sharing.from";
export const savedFrom = (): string | null => { try { return localStorage.getItem(FROM); } catch { return null; } };
const keepFrom = (name: string) => { try { localStorage.setItem(FROM, name); } catch { /* asked again next time */ } };

registerVaultForgetter("sharing", (scope) => {
  if (scope.isLastVaultOnHub) {
    accountNames.delete(scope.origin);
    nameless.delete(scope.origin);
  }
  if (typeof localStorage !== "undefined") localStorage.removeItem(FROM);
});

/** A name as Cloud keeps it (validation.ts cleanName): trimmed, runs of spaces made one. */
const folded = (x: string) => x.trim().replace(/ +/g, " ");

/** A name as the hubs take one (core share-invites.ts `parseName`, Cloud's the same): 1 to 40 characters you can see,
 *  not "You". The words to say when it isn't, else null. */
export const nameProblem = (x: string): string | null => {
  const t = x.trim();
  return [...t].length >= 1 && [...t].length <= 40 && !/^you$/i.test(t) && !/(?![\u200c\u200d])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(x) ? null : "A name is 1 to 40 characters you can see, and not “You”.";
};

/** The display name each Cloud account door said, by its origin, this session (null: none set there yet). */
const accountNames = new Map<string, string | null>();
/** The Cloud account doors that said they keep no display name, this session: asked no more. */
const nameless = new Set<string>();
/** A door that keeps no display name: one before Cloud's account name (C2), which answers 404 (or 405, 501) at
 *  `/account/summary` or `/account/display-name`, or an answer with no `display_name`. */
const noName = (e: unknown) => [404, 405, 501].includes((e as { status?: number })?.status ?? 0);

/**
 * The person's display name (T-641), as the people they share with see it: on Parachute Cloud, the account's own
 * (`GET /account/summary` → `display_name`); `supported` only where the door keeps one. Everywhere else (a box, a hub
 * of one's own, Cloud before its account name), the name this device kept from the last invite. Never throws for a door
 * that keeps none; any other failure is the caller's to say.
 */
export async function accountName(rec: VaultRecord): Promise<{ supported: boolean; name: string | null }> {
  if (!sharesByEmail(rec) || nameless.has(originOf(rec.issuer))) return { supported: false, name: savedFrom() };
  try {
    const r = await cloudCall<Record<string, unknown> | null>(rec, "GET", "/summary", undefined, "/account");
    if (r && typeof r === "object" && "display_name" in r) {
      const n = typeof r.display_name === "string" && r.display_name.trim() ? r.display_name.trim() : null;
      accountNames.set(originOf(rec.issuer), n);
      if (n) keepFrom(n);
      return { supported: true, name: n ?? savedFrom() };
    }
  } catch (e) { if (!noName(e)) throw e; }
  nameless.add(originOf(rec.issuer));
  return { supported: false, name: savedFrom() };
}

/** Keep the person's display name: on this device always, and on their Cloud account where it keeps one (`PUT
 *  /account/display-name {display_name}`). The name as the account kept it (Cloud cleans it); null where the door keeps none (the
 *  invite's `from` still carries it). */
export async function saveAccountName(rec: VaultRecord, name: string): Promise<string | null> {
  const n = name.trim();
  const why = nameProblem(n);
  if (why) throw new Error(why);
  keepFrom(n);
  if (!sharesByEmail(rec) || nameless.has(originOf(rec.issuer))) return null;
  try {
    const r = await cloudCall<Record<string, unknown> | null>(rec, "PUT", "/display-name", { display_name: n }, "/account");
    // kept as Cloud cleaned it (it folds runs of spaces); an answer without it still means kept
    const kept = r && typeof r === "object" && typeof r.display_name === "string" && r.display_name.trim() ? r.display_name.trim() : n;
    accountNames.set(originOf(rec.issuer), kept);
    if (kept !== n) keepFrom(kept);
    return kept;
  } catch (e) {
    // a door whose summary already said it keeps a name isn't written off over one refused save: that's a failure to say
    if (!noName(e)) throw e;
    if (accountNames.has(originOf(rec.issuer))) throw new Error(`${placeOf(rec)} didn't take your name just now. Try again later.`);
    nameless.add(originOf(rec.issuer));
    return null;
  }
}

async function tool(rec: VaultRecord, name: "invite-to-vault" | "take-back-invite" | "revoke-access", args: Record<string, string>): Promise<Record<string, unknown>> {
  const hub = sharingHub(rec);
  const native = await nativeNow();
  if (!hub || !native?.sharingTool) throw new Error("Sharing needs your key: use Parachute on your phone or Mac.");
  return (await native.sharingTool(hub, name, { vault: rec.vault, ...args })) as Record<string, unknown>;
}

export async function inviteTo(rec: VaultRecord, name: string, from: string | null, by?: { email: string; can: "read" | "write" }): Promise<{ id: string; url: string; expires_at: string; email?: string }> {
  if (sharesByEmail(rec)) {
    if (!by) throw new Error(`${placeOf(rec)} invites by email: give their address.`);
    const r = await cloudCall<CloudInvite & { sent: boolean }>(rec, "POST", "/invites", { email: by.email, name, can: by.can, ...(from ? { from } : {}) }).catch((e: unknown) => {
      // someone already in: by the name the person gave them (Cloud's words name their address)
      throw (e as { code?: string })?.code === "already_member" ? Object.assign(new Error(`${name} is in ${rec.vault} already.`), { code: "already_member" }) : e;
    });
    // the name it went out under is the account's from now on, where the account keeps one (T-641; never fails the invite)
    if (from) { keepFrom(folded(from)); if (!nameless.has(originOf(rec.issuer)) && accountNames.get(originOf(rec.issuer)) !== folded(from)) void saveAccountName(rec, from).catch(() => null); }
    if (!r.sent) throw new Error(`The invite is made, but its mail to ${r.email} didn't go. Take it back and try again.`);
    return { id: r.id, url: "", expires_at: r.expires_at, email: r.email };
  }
  const r = await tool(rec, "invite-to-vault", { name, ...(from ? { from } : {}) });
  if (from) keepFrom(from);
  if (typeof r.id !== "string" || typeof r.url !== "string" || typeof r.expires_at !== "string") throw new Error("Your Parachute's answer couldn't be read.");
  return { id: r.id, url: r.url, expires_at: r.expires_at };
}
export const takeBackInvite = async (rec: VaultRecord, id: string) => {
  if (sharesByEmail(rec)) {
    try {
      return (await cloudCall<{ taken_back?: boolean }>(rec, "DELETE", `/invites/${encodeURIComponent(id)}`)).taken_back === true;
    } catch (e) {
      if ((e as { status?: number })?.status === 404) return false;
      throw e;
    }
  }
  return (await tool(rec, "take-back-invite", { id })).taken_back === true;
};
/** End a person's access: their key on a box, their account (its id) on Cloud. */
export const endAccess = async (rec: VaultRecord, key: string) => {
  if (sharesByEmail(rec)) {
    try {
      return (await cloudCall<{ ended?: boolean }>(rec, "DELETE", `/people/${encodeURIComponent(key)}`)).ended === true;
    } catch (e) {
      if ((e as { status?: number })?.status === 404) return false;
      throw e;
    }
  }
  return (await tool(rec, "revoke-access", { pubkey: key })).revoked === true;
};

/** Leave a vault someone shared with you (Cloud): your own membership ends; their vault is untouched. */
export const leaveVault = async (rec: VaultRecord) => (await cloudCall<{ left?: boolean }>(rec, "DELETE", "/membership")).left === true;

/** A vault's export (a tar of Markdown files and their attachments), asked with this device's sign-in to it by `ask`
 *  (the browser's fetch, or the installed app's own download). A sign-in past its time is renewed once and the export
 *  asked again, as Sharing's calls are (cloudCall): Settings left open half an hour answered 401 at every tap (the
 *  renewal has CLOUD_MS; the export as long as it takes). Any other refusal is said in the words of what was asked: a
 *  copy (a person leaving a vault shared with them) or a download (Settings › Vaults, on a vault of their own). */
async function exported<T extends { status: number }>(rec: VaultRecord, what: "copy" | "download", ask: (token: string) => Promise<T>, letGo: (answer: T) => void = () => {}): Promise<T> {
  const late = () => new Error(`Parachute's sign-in to ${rec.vault} wasn't renewed in time. Try again.`);
  let got = await ask(savedNow(rec)?.accessToken ?? rec.accessToken);
  if (got.status === 401) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fresh = await Promise.race([refreshOnce(rec.key), new Promise<never>((_, no) => { timer = setTimeout(() => no(late()), CLOUD_MS); })]).finally(() => clearTimeout(timer));
    if (fresh && savedNow(rec)) { letGo(got); got = await ask(fresh); }
    // only a renewal the hub refused is an ended sign-in; one it couldn't be asked for is "try again"
    else if (lastRefreshFailure(rec.key) === "refused") throw new Error(`${endedSaying(rec)} ${SIGN_IN_AGAIN_WHERE}`);
    else throw new Error(`Parachute couldn't renew its sign-in to ${rec.vault} just now. Try again.`);
  }
  if (got.status >= 200 && got.status < 300) return got;
  letGo(got);
  if (got.status === 401) throw new Error(`${endedSaying(rec)} ${SIGN_IN_AGAIN_WHERE}`);
  if (got.status === 403) throw new Error(what === "copy" ? "This vault doesn't let you take a copy." : `This sign-in isn't allowed to download ${rec.vault}.`);
  // a Parachute of one's own from before the export (core 0.8 has no /api/export): said so, never a bare number
  if (what === "download" && !sharesByEmail(rec) && (got.status === 404 || got.status === 405 || got.status === 501)) throw new Error(`This Parachute doesn't offer a download of ${rec.vault}. Parachute 0.9 or later does: update it, then try again.`);
  throw new Error(`The ${what} couldn't be made (${got.status}).`);
}

/** A copy of everything the person can read in a vault, as the vault's own export, read whole in the browser (the
 *  browser then saves the Blob itself: `downloadVault`). */
export async function copyOf(rec: VaultRecord, what: "copy" | "download" = "copy"): Promise<Blob> {
  const f = withCurrentToken(rec.key, fetch);
  // (no time limit on the export itself: Cloud builds the whole file before it answers, so a large vault takes long
  // to begin. A fetch that throws is the network's or the engine's own words: said plainly here.)
  const ask = (token: string) => f(`${vaultUrlNow(rec)}/api/export`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" })
    .catch(() => { throw new Error(`Couldn't reach ${rec.vault}. Check your connection and try again.`); });
  const res = await exported(rec, what, ask, (r) => { void r.body?.cancel().catch(() => {}); });
  return res.blob();
}

/** The file a vault's download is saved as: its name and the day, as Cloud's own page names it. */
export const exportName = (vault: string, now = new Date()) => `${vault}-export-${now.toISOString().slice(0, 10)}.tar`;

/** A vault's export saved into the person's Downloads as `name`, of any size: the name it was saved as. In the installed
 *  app its own side fetches it and streams it to disk as it comes (shell/device.ts `downloadOut`), telling `onProgress`
 *  how far it is; nothing of it is held here. In a browser, the browser reads it and saves it. */
export async function downloadVault(rec: VaultRecord, what: "copy" | "download", name: string, onProgress?: (p: Progress) => void): Promise<string> {
  if (!inShell()) return saveBlobOut(name, await copyOf(rec, what));
  const ask = (token: string) => downloadOut(`${vaultUrlNow(rec)}/api/export`, token, name, onProgress)
    .then((r) => ("saved" in r ? { status: 200, saved: r.saved } : { status: r.status, saved: "" }))
    // the app's own side says what went wrong in words (its file can't be written, the connection broke off)
    .catch((e: unknown) => { throw e instanceof Error ? e : new Error(typeof e === "string" && e ? e : `${name} couldn't be saved.`); });
  return (await exported(rec, what, ask)).saved;
}

/** Names already read, per vault and stamp, for this session (a name changes rarely; a new stamp is asked). */
const known = new Map<string, { name: string | null; you: boolean } | null>();

/** The names of a vault's people by the `by` stamps asked about, with this device's sign-in to the vault. The hub names
 *  only stamps asked about, never a list of everyone in the vault. */
export async function vaultNames(key: string, bys: string[]): Promise<PeopleNames> {
  const rec = findVault(key);
  const hub = rec && (sharesByEmail(rec) ? originOf(rec.issuer) : sharingHub(rec));
  if (!rec || !hub) return {};
  const ask = bys.filter((b) => !known.has(`${key}\u0000${b}`)).slice(0, 100);
  if (ask.length) {
    const q = new URLSearchParams(ask.map((b) => ["by", b]));
    const url = `${hub}/account/vaults/${encodeURIComponent(rec.vault)}/names?${q}`;
    const f = withCurrentToken(rec.key, fetch);
    const asked = (token: string | undefined) => f(url, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
    // it never refreshes the sign-in itself (the screen's own reads, just before, refresh a token past its time). An
    // answer, or a hub without the read (404, 405), settles these stamps for the session; a sign-in refused for now
    // (401), "wait" (429) or no answer at all leaves them to ask again
    const got = await asked(findVault(key)?.accessToken ?? rec.accessToken)
      .then(async (res) => (res.ok ? ((await res.json()) as { names?: PeopleNames }).names ?? {} : res.status >= 400 && res.status < 500 && res.status !== 401 && res.status !== 429 ? {} : null), () => null);
    if (got === null) return {};
    for (const b of ask) known.set(`${key}\u0000${b}`, got[b] ?? null);
  }
  const out: PeopleNames = {};
  for (const b of bys) { const n = known.get(`${key}\u0000${b}`); if (n) out[b] = n; }
  return out;
}

/** The names already read for these stamps this session; nothing is asked. */
export function knownNames(key: string, bys: string[]): PeopleNames {
  const out: PeopleNames = {};
  for (const b of bys) { const n = known.get(`${key}\u0000${b}`); if (n) out[b] = n; }
  return out;
}

/** An invite link: `<hub>/invite#<code>`. Null for anything else. */
export function parseInviteLink(link: string): { hub: string; code: string } | null {
  let u: URL;
  try { u = new URL(link.trim()); } catch { return null; }
  const code = u.hash.replace(/^#/, "");
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  if (u.pathname.replace(/\/+$/, "") !== "/invite" || !/^[A-Za-z0-9_-]{16,128}$/.test(code)) return null;
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) return null;
  return { hub: u.origin, code };
}

/** What an invite's `can` gives. A box says "read and write", or "read, write and manage" for one who runs the vault too
 *  (core share-invites.ts shareCanLabel; the app asks for no more than write), Cloud "write" or "read"; anything else, or
 *  nothing, is read: the app never says, or asks for, more than the invite gave. */
export const inviteLevel = (can: unknown): Level => (can === "write" || can === "read and write" || can === "read, write and manage" ? "write" : "read");

/** What an invite lets you into, read with its code alone; null when it isn't open. */
export async function lookInvite(hub: string, code: string): Promise<InviteView | null> {
  const res = await fetch(`${hub}/account/invites/look`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }), credentials: "omit" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(res.status === 429 ? "That Parachute asks to wait a moment before trying again." : `That Parachute didn't answer (${res.status}).`);
  const v = inviteFrom(await res.json().catch(() => null));
  if (!v) throw new Error("That Parachute's answer about the invite couldn't be read.");
  return v;
}

/** An invite as the hub reads it (SHARING.md: `{vault, from, name, can, expires_at}`, Cloud's with `join` and `email`),
 *  taken only in that shape: what it says is drawn on the page. Null for anything else. Pure. */
export function inviteFrom(body: unknown): InviteView | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  const text = (x: unknown, max: number): x is string => typeof x === "string" && x.length > 0 && x.length <= max;
  if (!text(b.vault, 200)) return null;
  // `can`: as the hub says it, empty when it says none (inviteLevel reads that as read)
  // (any other field the page draws is taken only as text, else as missing)
  return { vault: b.vault, from: text(b.from, 1000) ? b.from : null, name: text(b.name, 1000) ? b.name : "", can: text(b.can, 40) ? b.can : "", expires_at: text(b.expires_at, 40) ? b.expires_at : "",
    // Cloud's mailed invite only with the address it mails to (Join names it)
    ...(b.join === "email" && text(b.email, 320) ? { join: "email" as const, email: b.email } : {}) };
}

/** The Parachute an invite's vault is opened through: the one that serves this page when the invite is on this
 *  page's own origin (Cloud's invite page is on my.parachute.computer, its descriptor and issuer are
 *  cloud.parachute.computer: the page's host names its hub, hosted.ts), else the invite's own hub. Pure. */
export function signInHubFor(inviteHub: string, hostedHub: string | null, pageOrigin: string): string {
  return hostedHub && originOf(inviteHub) === pageOrigin ? originOf(hostedHub) : originOf(inviteHub);
}

/** An invite by email (`join: "email"`, as Parachute Cloud makes): its Parachute mails the invited address a code. */
export async function joinInvite(hub: string, code: string): Promise<{ email: string }> {
  const res = await fetch(`${hub}/account/invites/join`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }), credentials: "omit" });
  const j = (await res.json().catch(() => null)) as { email?: string; message?: string } | null;
  if (res.status === 404) throw Object.assign(new Error(j?.message ?? "That invite isn't open any more."), { code: "no_invite" });
  if (!res.ok || typeof j?.email !== "string") throw new Error(j?.message ?? `That Parachute didn't answer (${res.status}).`);
  return { email: j.email };
}

/** Accept a Cloud invite with the code mailed to its address, on the invite's own origin: where Cloud serves its app,
 *  which is where a person's sign-in session lives (production: my.parachute.computer, where Cloud sends every browser
 *  sign-in, its `authorizeHomeRedirect`; staging: its one origin). From a page on that origin the browser is signed in
 *  there too. From another page nothing is set (the installed app doesn't get here: its invite page says to open the
 *  invite in the browser; a web build served elsewhere accepts, then can't open the vault through my.). */
export async function acceptWithCode(inviteHub: string, code: string, signinCode: string): Promise<{ vault?: string; can?: Level; signed_in: boolean }> {
  const at = originOf(inviteHub);
  const res = await fetch(`${at}/account/invites/accept`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, signin_code: signinCode }),
    credentials: at === window.location.origin ? "include" : "omit" });
  // a page some host serves in the door's place (an app's index.html, its 404 or 405, a firewall's 403) is no answer:
  // the code wasn't taken. (Any other 2xx is the door's yes: a yes whose body is empty or cut off still spent the code.
  // A 429 or 5xx page, a CDN's in front of the door, keeps its status below: the code may have gone through.)
  if (!(res.status === 429 || res.status >= 500) && /text\/html/i.test(res.headers.get("content-type") ?? "")) throw Object.assign(new Error("That Parachute's answer about the invite couldn't be read."), { code: "not_the_door" });
  const read = (await res.json().catch(() => null)) as unknown;
  const j = (read && typeof read === "object" && !Array.isArray(read) ? read : {}) as { vault?: unknown; can?: unknown; signed_in?: unknown; error?: unknown; message?: unknown };
  if (!res.ok) throw Object.assign(new Error(typeof j.message === "string" ? j.message : `That Parachute didn't answer (${res.status}).`), { code: typeof j.error === "string" ? j.error : String(res.status) });
  // accepted (the code is spent: a yes that names no vault, not as a vault's name, or with no body it could read, is
  // still a yes): the vault it names is taken only as a vault's name (it becomes a sign-in's scope), else the invite's;
  // a level it says is read as inviteLevel reads it, and one it doesn't say is the invite's
  const vault = j.vault;
  return { ...(isVaultName(vault) ? { vault } : {}), ...(j.can == null ? {} : { can: inviteLevel(j.can) }), signed_in: j.signed_in === true };
}

/** Accept it with the key: null when this device has none (the web), else what it let you into. */
export async function acceptWithKey(hub: string, code: string): Promise<InviteView | null> {
  const native = await nativeNow();
  if (!native?.acceptInvite) return null;
  return native.acceptInvite(hub, code);
}
