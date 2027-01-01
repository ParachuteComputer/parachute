// A Parachute: one hub a person signs in to once (docs/design/ONE-SIGN-IN.md). What a person types to name one, what the
// hub says about itself, and the vaults the person may reach there.
//
//   "box.example", "https://box.example", "https://box.example/vault/notes"  → the hub at https://box.example
// The hub describes itself at /.well-known/parachute-account (core 0.8, 0.9 and Cloud): its OAuth issuer, its account
// MCP (where `list-vaults` answers which vaults the person may reach) and where its vaults live.
import { cleanVaultNames, exactOrigin, isLoopback, isVaultName, MAX_VAULTS } from "./address";
import { CLOUD, listVaults, originOf, parseDoor, runsCloudWorkers, updateVault, vaultUrlOf, type DoorKind, type VaultRecord } from "./store";

export { CLOUD };
export const CLOUD_NAME = "Parachute Cloud";

export type HubParse = { ok: true; hub: string } | { ok: false; error: string };

/** A Parachute's address, from what a person typed or a record says: its origin (https, or http on this machine). */
export function parseHub(input: string): HubParse {
  const raw = input.trim();
  if (!raw) return { ok: false, error: "Type your Parachute's address." };
  if (raw.length > 500) return { ok: false, error: "That address is too long." };
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return { ok: false, error: "That isn't a web address." };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { ok: false, error: "A Parachute's address starts with https://." };
  // tokens never travel in the clear: plain http only to this machine itself
  if (url.protocol === "http:" && !isLoopback(url.hostname)) return { ok: false, error: "A Parachute's address starts with https://." };
  if (url.username || url.password) return { ok: false, error: "An address with a name and password in it isn't accepted." };
  if (!url.hostname || !/[a-z0-9]/i.test(url.hostname)) return { ok: false, error: "That isn't a web address." };
  return { ok: true, hub: url.origin };
}

/** What a hub says about itself: where to sign in, where to ask which vaults are the person's, where vaults live.
 *  Tokens go to those addresses, so they must be on the hub's own origin or one it lists now (mayHold). */
export type Parachute = { hub: string; issuer: string; accountMcp: string; vaultTemplate: string;
  /** A personal door's public name (`PUBLIC_DOMAIN`, T-1137) when it isn't the issuer's own origin, taken only when the
   *  descriptor there and the issuer's own both list it in `bound_origins`. Its account and vaults may be there; every
   *  sign-in, token, key request and record stays on `issuer` (= `hub`), and every list names the hub by the issuer. */
  publicOrigin?: string;
  /** Origins the door's descriptor lists in `bound_origins` (exact origins, capped at 20). Re-verified on return via
   *  `describeAgain` before any token is sent; carried here so pending sign-in validation accepts listed vault origins. */
  boundOrigins?: string[];
  /** What the hub's descriptor says it is (store.ts DoorKind): "cloud" keeps the name "Parachute" for its own pages (the
   *  app registers there as oauth.ts cloudClientName), and so do a personal door's workers (store.ts runsCloudWorkers). */
  door?: DoorKind;
  /** The hub answered no descriptor (404): it said nothing of its door, so what a device kept of that stands
   *  (signInFlow.ts keep). It lists no public name either, so one kept here goes. */
  undescribed?: true;
  /** The hub couldn't be asked as a sign-in ended (describeAgain): what is kept of its other vaults stands. */
  unanswered?: true;
  /** The id the hub reserves for the Parachute app (its descriptor's `app_client_id`, Parachute Cloud's `parachute-app`):
   *  the app on a device signs in under it, named Parachute, instead of registering itself (oauth.ts). */
  appClientId?: string;
  /** The one address an AI gets (its descriptor's `mcp_endpoint`, core 0.9.1 on, T-476): `<hub>/mcp`, every vault the
   *  person lets it reach. */
  mcp?: string;
  /** The hub's descriptor named `account_mcp_endpoint` itself (rather than the app taking the path for granted). */
  accountMcpListed?: boolean;
  /** Its account door tells an AI which vault is the person's main one and which are shared, and carries the record
   *  tools (the descriptor's `account_mcp_brief`, Parachute Cloud from T-476): Cloud's account door is then its one address. */
  accountMcpBrief?: boolean };

/** Where an AI connects to every vault the person lets it reach on this hub, or null when it only takes one vault per
 *  address. The hub's one address (`mcp_endpoint`); else its account door, which asks the same of the person: on a hub,
 *  and on Parachute Cloud once its descriptor says the account door carries the brief and the record tools
 *  (`account_mcp_brief`, T-476; a Cloud without it gave the AI a line about the tools and nothing else); else none, and
 *  each vault's own `<vault>/mcp` is the address (docs/design/VERSIONS.md: older hubs). */
export const oneAddress = (p: Parachute): string | null => p.mcp ?? ((!runsCloudWorkers(p.door) || p.accountMcpBrief) && p.accountMcpListed ? p.accountMcp : null);

/** https, or http on this machine. */
const safe = (raw: unknown): raw is string => {
  if (typeof raw !== "string" || raw.length > 500) return false;
  try { const u = new URL(raw); return !u.username && !u.password && (u.protocol === "https:" || (u.protocol === "http:" && isLoopback(u.hostname))); } catch { return false; }
};

/** A personal door's `bound_origins` (parachute-cloud T-1137): `[issuer, PUBLIC_DOMAIN]`, each an exact origin. Entries
 *  that aren't are skipped; a list that isn't one is empty. */
const boundOrigins = (d: Record<string, unknown>): string[] =>
  Array.isArray(d.bound_origins) ? d.bound_origins.slice(0, 20).flatMap((o) => { const x = exactOrigin(o); return x ? [x] : []; }) : [];

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Hosted Cloud and staging keep their vaults on a second host and list none (no `bound_origins`). */
const CLOUD_VAULTS = "https://my.parachute.computer";
const STAGING = "https://parachute-identity-staging.parachute-staging.workers.dev";
const STAGING_VAULTS = "https://parachute-vault-do-staging.parachute-staging.workers.dev";
/** The one rule for where a door's tokens may go: its issuer, or an origin its descriptor lists in `bound_origins` now
 *  (`listed`). Hosted Parachute Cloud and staging list none, so their exact vault origins are pinned here instead.
 *  Never http for an https door. */
export const mayHold = (address: string, issuer: string, listed: readonly string[]): boolean => {
  const u = new URL(address);
  if (u.origin === issuer) return true;
  if (u.protocol !== new URL(issuer).protocol) return false;
  return listed.includes(u.origin) || (issuer === CLOUD && u.origin === CLOUD_VAULTS) || (issuer === STAGING && u.origin === STAGING_VAULTS);
};

/** What is kept here follows what a door says now: a public name it no longer lists, and a vault's address where its
 *  token may not go any more, are dropped from every vault on it. A name that is this door's (`names`) is no other's. */
function dropWithdrawn(issuer: string, names: readonly string[], listed: readonly string[], vaultTemplate: string) {
  for (const v of listVaults()) {
    const patch: Partial<VaultRecord> = {};
    if (originOf(v.issuer) === issuer) {
      if (v.publicOrigin && !listed.includes(v.publicOrigin)) patch.publicOrigin = undefined;
      // (one with no address of its own is where the door says: put back after a moment when it said nothing)
      if (!v.url || !(safe(v.url) && mayHold(v.url, issuer, listed))) {
        const at = vaultUrlFrom(vaultTemplate, v.vault), url = at === vaultUrlOf({ issuer, vault: v.vault }) ? undefined : at;
        if (v.url !== url) patch.url = url;
      }
    } else if (v.publicOrigin && names.includes(v.publicOrigin)) {
      patch.publicOrigin = undefined;
      if (v.url && originOf(v.url) === v.publicOrigin) patch.url = undefined;
    }
    if (Object.keys(patch).length) updateVault(v.key, patch);
  }
}

/** Does a vault address template keep its host whatever the vault is called? One `{name}`, in the path.
 *  In the host, or behind what a URL parser drops or rewrites (a tab, a line break, an extra slash, a backslash), a
 *  vault's name would choose where its token goes, past any check of the origin. */
export const fixedHost = (template: string) => /^[Hh][Tt][Tt][Pp][Ss]?:\/\/[^\s/\\?#{}]+\/[^\s\\?#{}]*\{name\}[^\s\\?#{}]*$/.test(template);
/** The template with its host as a browser writes it (lower case, no default port): vault addresses are compared as text. */
const plainHost = (template: string) => template.replace(/^[^/]+\/\/[^/]+/, () => new URL(template.replace("{name}", "x")).origin);

/** An answer that came by a redirect, or is one: never followed, never a hub's word on itself. */
const isRedirect = (res: Response) => res.redirected || res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400);

/** An answer that stopped on its way (out of time, the line dropped), not one that says something else. */
const cutOff = (e: unknown) => e instanceof TypeError || ["AbortError", "TimeoutError"].includes((e as { name?: string } | null)?.name ?? "");

/** A busy or failing server, or one that timed out: it can't be asked just now. */
const noAnswer = (status: number) => status === 408 || status === 429 || status >= 500;

/** How long the issuer is waited for when a personal door is typed by its public name (it holds up the sign-in). */
const CONFIRM_MS = 4_000;
/** `at`'s own descriptor, read with no redirect followed, when it names `issuer` as its issuer and lists `name` in its
 *  `bound_origins`; else why not. */
async function confirmed(at: string, issuer: string, name: string, fetchImpl: typeof fetch): Promise<Record<string, unknown> | "unreachable" | "unconfirmed"> {
  let res: Response;
  try { res = await fetchImpl(`${at}/.well-known/parachute-account`, { headers: { Accept: "application/json" }, cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(CONFIRM_MS) }); } catch { return "unreachable"; }
  // (a busy or failing server can't be asked just now; any other answer is a no, a redirect too: it is never followed)
  if (isRedirect(res)) return "unconfirmed";
  if (!res.ok) return noAnswer(res.status) ? "unreachable" : "unconfirmed";
  let d: unknown;
  try { d = await res.json(); } catch (e) { return cutOff(e) ? "unreachable" : "unconfirmed"; }
  return isRecord(d) && issuerAsWritten(d.issuer) === issuer && boundOrigins(d).includes(name) ? d : "unconfirmed";
}

/** A descriptor's `issuer` when it is an exact origin as written (one trailing slash allowed, as issuers are often
 *  written), else null. */
const issuerAsWritten = (raw: unknown): string | null => (typeof raw === "string" ? exactOrigin(raw.endsWith("/") ? raw.slice(0, -1) : raw) : null);

/** The latest answer taken of each door: when it was asked for, and the origins it listed. Answers may land out of order. */
const heard = new Map<string, { asked: number; listed: readonly string[] }>();
let asks = 0;
/** What an answer asked for at `asked` lists, less what one asked for later doesn't. An old answer brings
 *  no origin back. */
function heed(issuer: string, asked: number, listed: readonly string[]): { listed: string[]; late: boolean } {
  const last = heard.get(issuer);
  if (last && last.asked > asked) return { listed: listed.filter((o) => last.listed.includes(o)), late: true };
  heard.set(issuer, { asked, listed });
  return { listed: [...listed], late: false };
}

/** The hub couldn't be asked just now (no answer, or its own trouble): it said nothing, not no. */
export class NoAnswer extends Error {}

/** Read the hub's own description; a hub with none (older than 0.8) is read as one that keeps everything on its origin.
 *  The hub must name itself as the address typed, with one exception (T-1137): a personal door's public name
 *  (`PUBLIC_DOMAIN`), whose descriptor names another origin as issuer. That is taken only when the name typed is in the
 *  `bound_origins` of both descriptors, the second read straight from the issuer (no redirect followed on either), both
 *  names https (or both http on this machine). The answer is then the issuer's: `hub` and `issuer` are the issuer, and
 *  the typed name is kept as `publicOrigin`. Read by the issuer's own address, a public name confirmed so at a
 *  sign-in here is kept while the issuer still lists it. Hosted Cloud and a box send no `bound_origins`: nothing
 *  changes for them. Every read drops from the vaults kept here what the door no longer lists (dropWithdrawn);
 *  a hub that answers none (404) lists nothing. `confirmedAs`: the public name the sign-in now finishing confirmed. */
export async function describe(hub: string, fetchImpl: typeof fetch = fetch.bind(globalThis), confirmedAs?: string): Promise<Parachute> {
  const plainHub: Parachute = { hub, issuer: hub, accountMcp: `${hub}/account/mcp`, vaultTemplate: `${hub}/vault/{name}` };
  const asked = ++asks;
  let res: Response;
  try {
    res = await fetchImpl(`${hub}/.well-known/parachute-account`, { headers: { Accept: "application/json" }, cache: "no-store", redirect: "manual" });
  } catch {
    throw new NoAnswer("Your Parachute didn't answer at that address.");
  }
  // the hub at this address speaks for itself: another host, reached by a redirect, could claim its issuer and names
  if (isRedirect(res)) throw new Error(`${hub} answers with a redirect, which Parachute doesn't follow here. If your Parachute has another address, use that one. Nothing was added.`);
  if (res.status === 404) {
    if (!heed(hub, asked, []).late) dropWithdrawn(hub, [hub], [], plainHub.vaultTemplate);
    return { ...plainHub, undescribed: true };
  }
  if (!res.ok) throw new (noAnswer(res.status) ? NoAnswer : Error)(`That Parachute didn't answer as expected (${res.status}).`);
  let d: unknown;
  try { d = await res.json(); } catch (e) { throw cutOff(e) ? new NoAnswer("Your Parachute didn't answer at that address.") : new Error("That Parachute's answer about itself couldn't be read."); }
  if (!isRecord(d)) throw new Error("That Parachute's answer about itself couldn't be read.");
  let issuer = "";
  try { issuer = new URL(String(d.issuer)).origin; } catch { /* refused below */ }
  const refused = () => new Error(`That Parachute calls itself ${String(d.issuer).slice(0, 80)}, not ${hub}. Nothing was added.`);
  let meta = d;
  let publicOrigin: string | undefined;
  let listed = boundOrigins(d), late: boolean;
  const sameScheme = (x: string, y: string) => new URL(x).protocol === new URL(y).protocol;
  if (issuer !== hub) {
    // a description that sends the sign-in elsewhere is refused, unless it is a personal door's public name
    // (the issuer as written, not as a URL parser would cut it: a path, name or query in it refuses the name)
    const typed = exactOrigin(hub), named = issuerAsWritten(d.issuer);
    if (!typed || !named || !sameScheme(typed, named) || !listed.includes(typed)) throw refused();
    const id = await confirmed(named, named, typed, fetchImpl);
    if (id === "unreachable") throw new Error(`Couldn't ask ${named} whether ${typed} is its own. Nothing was added.`);
    if (id === "unconfirmed") throw new Error(`${named} doesn't confirm ${typed} as its own. Nothing was added.`);
    // the issuer's own word is the one taken, for its door, its client id and where its account and vaults are
    meta = id;
    listed = boundOrigins(id);
    issuer = named;
    ({ listed, late } = heed(issuer, asked, listed));
    if (listed.includes(typed)) publicOrigin = typed;
  } else {
    ({ listed, late } = heed(issuer, asked, listed));
    // read by the issuer itself (a later ask for a vault): a public name a sign-in by that name confirmed both ways on
    // this device is kept while the issuer still lists it, so the door reads the same by either name; never asked again
    publicOrigin = [confirmedAs, ...listVaults().filter((v) => originOf(v.issuer) === issuer).map((v) => v.publicOrigin)].find((o) => !!o && o !== issuer && listed.includes(o));
  }
  const accountMcp = safe(meta.account_mcp_endpoint) && mayHold(meta.account_mcp_endpoint, issuer, listed) ? meta.account_mcp_endpoint : `${issuer}/account/mcp`;
  const vaultTemplate = safe(meta.vault_url_template) && fixedHost(meta.vault_url_template) && mayHold(meta.vault_url_template.replace("{name}", "x"), issuer, listed) ? plainHost(meta.vault_url_template as string) : `${issuer}/vault/{name}`;
  const appClientId = typeof meta.app_client_id === "string" && /^[A-Za-z0-9._-]{1,100}$/.test(meta.app_client_id) ? meta.app_client_id : null;
  // an address a person copies into their AI is taken only as the hub wrote it in its plain form: no spaces, line
  // breaks or other text after it (what a URL parser would quietly drop or rewrite)
  const plainUrl = (raw: string) => { try { return new URL(raw).href === raw; } catch { return false; } };
  const accountMcpListed = accountMcp === meta.account_mcp_endpoint && plainUrl(accountMcp);
  const mcp = safe(meta.mcp_endpoint) && mayHold(meta.mcp_endpoint, issuer, listed) && plainUrl(meta.mcp_endpoint) ? meta.mcp_endpoint : null;
  const door = parseDoor(meta.door);
  // (a later answer has been taken already: what is kept follows that one)
  if (!late) dropWithdrawn(issuer, publicOrigin ? [issuer, publicOrigin] : [issuer], listed, vaultTemplate);
  return { hub: issuer, issuer, ...(publicOrigin ? { publicOrigin } : {}), ...(listed.length ? { boundOrigins: listed } : {}), accountMcp, vaultTemplate, ...(door ? { door } : {}), ...(appClientId ? { appClientId } : {}),
    ...(mcp ? { mcp } : {}), ...(accountMcpListed ? { accountMcpListed } : {}),
    ...(typeof meta.account_mcp_brief === "number" && meta.account_mcp_brief > 0 ? { accountMcpBrief: true } : {}) };
}

/** May a door's token go to `address` with no word from it now? Its issuer (and hosted Cloud's own hosts) only. */
export const onIssuer = (address: string, issuer: string) => mayHold(address, issuer, []);
/** A door as a sign-in read it earlier, with its tokens' addresses on the issuer only. */
function issuerOnly({ publicOrigin: _, boundOrigins: ___, mcp: __, ...p }: Parachute): Parachute {
  return { ...p, accountMcp: onIssuer(p.accountMcp, p.issuer) ? p.accountMcp : `${p.issuer}/account/mcp`,
    vaultTemplate: fixedHost(p.vaultTemplate) && onIssuer(p.vaultTemplate.replace("{name}", "x"), p.issuer) ? p.vaultTemplate : `${p.issuer}/vault/{name}` };
}
/** The door a sign-in began with, read again before its token is sent: the person may have been a while on its pages, and
 *  what it said then never brings an origin back. One that doesn't answer in time is taken on its issuer only, and
 *  changes no other vault kept there (`unanswered`); one that no longer describes itself (a 404, a redirect, another
 *  issuer) lists no other origin, for every vault kept there. */
export async function describeAgain(was: Parachute, fetchImpl: typeof fetch): Promise<Parachute> {
  const soon: typeof fetch = (input, init) => fetchImpl(input, { ...init, signal: AbortSignal.timeout(CONFIRM_MS) });
  const asked = asks + 1; // the number this ask takes (describe)
  try {
    const now = await describe(was.issuer, soon, was.publicOrigin);
    if (!now.undescribed && now.issuer === was.issuer) return now;
  } catch (e) {
    if (e instanceof NoAnswer) return { ...issuerOnly(was), unanswered: true };
  }
  const p = issuerOnly(was);
  if (!heed(p.issuer, asked, []).late) dropWithdrawn(p.issuer, [], [], p.vaultTemplate);
  return p;
}

/** A vault's API root, from where the Parachute says its vaults live. */
export const vaultUrlFrom = (template: string, name: string) => template.replace("{name}", encodeURIComponent(name)).replace(/\/$/, "");

/** A JSON-RPC answer from an MCP door: JSON, or one server-sent event carrying it (`data: {…}`). */
export function rpcAnswer(text: string): unknown {
  const json = text.trimStart().startsWith("{") ? text : text.split("\n").find((l) => l.startsWith("data:"))?.slice(5).trim() ?? "";
  try { return JSON.parse(json); } catch { throw new Error("Your Parachute's list of your vaults couldn't be read."); }
}

/** The vaults the hub lists for the person, and whether they are every vault on it (`covered: "all"`: the person runs
 *  the hub) rather than the ones given to them. `main`: the vault the hub says is the person's main one (its
 *  `main: true`, given only to a vault no one else reads, T-617), when exactly one says so. `home`: the one that holds
 *  their settings or app record, when the sign-in could ask (homeFrom). `own`: the vaults the hub says no one else is in
 *  (`shared: false`, which core says only to a hub's sole admin). */
export type Listed = { vaults: string[]; all: boolean; main?: string; own?: string[]; home?: string | null;
  /** Vaults someone else owns and shared with the person (Parachute Cloud's `shared`, T-476): each at the level given. */
  shared?: SharedRow[];
  /** Vaults shared with the person that live on another Parachute (Cloud's `shared` rows with `door`, T-476 cross-door):
   *  this app holds no sign-in there; the person's AI reaches them through Cloud's account door. */
  elsewhere?: ElsewhereRow[] };
/** A vault shared with the person on the same Parachute: `level`, what the door lists (for a connection given every
 *  vault, what the person's AI may do); `may`, what the person may do there themselves: write when the door says so, or
 *  says they may write and haven't allowed their AI yet (`to_write`). */
export type SharedRow = { name: string; level: Level; may: Level;
  /** the person may write there and hasn't let their AI yet: their account's page says it (Cloud's `to_write`) */
  toWrite?: boolean };
/** A vault shared with the person on another Parachute: its name there, `ref` as the account door names it
 *  (`<name>@<host>`), and that Parachute's origin. */
export type ElsewhereRow = { name: string; ref: string; door: string; may: Level };

/** What the hub answered to `list-vaults` (a JSON-RPC result whose text is JSON). Only names a vault can have, each once,
 *  sorted; at most MAX_VAULTS. */
export function listFrom(body: unknown): Listed {
  const r = body as { result?: { isError?: boolean; content?: { type?: string; text?: string }[] }; error?: unknown } | null;
  if (!r || r.error || r.result?.isError) throw new Error("Your Parachute didn't list your vaults.");
  const text = r.result?.content?.find((c) => c.type === "text")?.text;
  let parsed: unknown;
  try { parsed = JSON.parse(text ?? ""); } catch { throw new Error("Your Parachute's list of your vaults couldn't be read."); }
  return listedFrom(parsed);
}

/** The same from the list itself (`{vaults, covered?, shared?}`): what `list-vaults` answers in its text, and what
 *  Parachute Cloud's listing for the app's own sign-in answers (T-476, `/account/vaults/<vault>/listing`). */
export function listedFrom(body: unknown): Listed {
  const parsed = (body && typeof body === "object" ? body : {}) as { vaults?: { name?: unknown; main?: unknown; shared?: unknown }[]; covered?: unknown; shared?: { name?: unknown; level?: unknown }[] };
  const rawVaults = Array.isArray(parsed.vaults) ? parsed.vaults : [];
  const vaults = cleanVaultNames(rawVaults.map((v) => v?.name));
  // the hub's main vault: one it marks main and never shared, among the names kept; none when two say so
  const own = vaults.filter((n) => rawVaults.some((v) => v?.name === n && v.shared === false) && !rawVaults.some((v) => v?.name === n && v.shared !== false));
  const mains = new Set(rawVaults.flatMap((v) => (v?.main === true && typeof v.name === "string" && vaults.includes(v.name) && !rawVaults.some((x) => x?.name === v.name && x.shared === true) ? [v.name] : [])));
  const main = mains.size === 1 ? [...mains][0] : undefined;
  const rows = (Array.isArray(parsed.shared) ? parsed.shared as { name?: unknown; vault?: unknown; level?: unknown; door?: unknown; to_write?: unknown }[] : []).slice(0, MAX_VAULTS);
  const may = (x: { level?: unknown; to_write?: unknown }): Level => (x.level === "write" || (typeof x.to_write === "string" && x.to_write.length > 0) ? "write" : "read");
  const shared: SharedRow[] = rows.flatMap((x) =>
    typeof x?.name === "string" && x.door === undefined && cleanVaultNames([x.name]).length === 1 && !vaults.includes(x.name) ? [{ name: x.name, level: x.level === "write" ? "write" as const : "read" as const, may: may(x), ...(typeof x.to_write === "string" && x.to_write ? { toWrite: true } : {}) }] : []);
  // a row with `door` lives on another Parachute (T-476 cross-door): this app holds no sign-in there, so it isn't one to
  // open here; the person's AI reaches it through the account door, named `<name>@<host>`
  const elsewhere: ElsewhereRow[] = rows.flatMap((x) => {
    if (typeof x?.name !== "string" || typeof x.door !== "string" || cleanVaultNames([x.name]).length !== 1) return [];
    let door: URL;
    try { door = new URL(x.door); } catch { return []; }
    if (door.protocol !== "https:" && !(door.protocol === "http:" && isLoopback(door.hostname))) return [];
    const ref = typeof x.vault === "string" && x.vault === `${x.name}@${door.host}` ? x.vault : `${x.name}@${door.host}`;
    return [{ name: x.name, ref, door: door.origin, may: may(x) }];
  });
  return { vaults, all: parsed.covered === "all", ...(main ? { main } : {}), ...(own.length ? { own } : {}), ...(shared.length ? { shared } : {}), ...(elsewhere.length ? { elsewhere } : {}) };
}

/** The one call that lists the person's vaults: `list-vaults` on the hub's account MCP. */
export const LIST_VAULTS_BODY = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list-vaults", arguments: {} } });

/** The tags of the records that make a vault the person's home: their settings (homeSettings.ts), else their app record
 *  (apps.ts; `parachute-app`, being renamed `parachute-bundle`). */
export const HOME_TAGS = ["parachute-settings", "parachute-app", "parachute-bundle"] as const;
/** The same records on a schema-34 vault (vault/builtins.ts). The body below names both: a schema-34 vault answers the
 *  old tags with nothing (core a5058d8c, T-643), an older one has no record under the new names. */
export const HOME_TYPES = ["parachute/settings", "parachute/bundle"] as const;
/** The second call a sign-in makes on the account MCP, beside the listing: which of the person's vaults hold those
 *  records (`query-notes` across every vault the token reaches, at most 50 rows each: the hub's lean rows, with path,
 *  tags and a short preview, no content and no fields). The key signs this same body (src-tauri/src/door.rs). */
export const HOME_RECORDS_BODY = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "query-notes", arguments: { tag: [...HOME_TAGS, ...HOME_TYPES], include_content: false, include_metadata: false, limit: 50 } } });

/** Of `among`, the one vault that holds the person's settings, else the one that holds an app record; null when none
 *  does, when two do (a hub the person runs may hold someone else's settings too: they pick), or when the answer can't
 *  be read. A vault the hub couldn't read answers with an error and is passed over. */
export function homeFrom(body: unknown, among: readonly string[]): string | null {
  try {
    const r = body as { result?: { isError?: boolean; content?: { type?: string; text?: string }[] } } | null;
    if (!r?.result || r.result.isError) return null;
    const text = r.result.content?.find((c) => c.type === "text")?.text;
    const parsed = JSON.parse(text ?? "") as { results?: { vault?: unknown; notes?: unknown }[] };
    const settings = new Set<string>(), apps = new Set<string>();
    for (const v of Array.isArray(parsed.results) ? parsed.results : []) {
      if (typeof v?.vault !== "string" || !among.includes(v.vault)) continue;
      // each vault's answer: its rows, or { notes: rows } (core 0.9)
      const rows = Array.isArray(v.notes) ? v.notes : Array.isArray((v.notes as { notes?: unknown } | null)?.notes) ? (v.notes as { notes: unknown[] }).notes : [];
      for (const n of rows as { tags?: unknown; types?: unknown }[]) {
        // a schema-34 vault answers these old names with its records of the built-in types (core translates an old
        // `parachute-…` name on input through 0.9.x), each row naming its type in `types` or among its tags
        const names = [...(Array.isArray(n?.tags) ? n.tags : []), ...(Array.isArray(n?.types) ? n.types : [])];
        if (names.includes(HOME_TAGS[0]) || names.includes(HOME_TYPES[0])) settings.add(v.vault);
        else if (names.includes(HOME_TAGS[1]) || names.includes(HOME_TAGS[2]) || names.includes(HOME_TYPES[1])) apps.add(v.vault);
      }
    }
    const one = (s: Set<string>) => (s.size === 1 ? [...s][0] : null);
    return settings.size ? one(settings) : one(apps);
  } catch { return null; }
}

/** One fixed call to the hub's account MCP with an account token: its answer. */
async function postAccount(accountMcp: string, token: string, body: string, fetchImpl: typeof fetch, signal?: AbortSignal): Promise<Response> {
  return fetchImpl(accountMcp, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body, ...(signal ? { signal } : {}) });
}

/** Which of `among` is the person's home, asked with the sign-in's account token (homeFrom). Never throws, and gives up
 *  after a few seconds: the sign-in goes on with the first by name. */
export async function homeWithToken(accountMcp: string, token: string, among: readonly string[], fetchImpl: typeof fetch = fetch.bind(globalThis)): Promise<string | null> {
  try {
    const res = await postAccount(accountMcp, token, HOME_RECORDS_BODY, fetchImpl, AbortSignal.timeout(HOME_WAIT_MS));
    return res.ok ? homeFrom(rpcAnswer(await res.text()), among) : null;
  } catch { return null; }
}
/** How long a sign-in waits to learn which vault is the home. */
export const HOME_WAIT_MS = 4000;

/** List the person's vaults with an account token (the sign-in without a key). */
export async function listWithToken(accountMcp: string, token: string, fetchImpl: typeof fetch = fetch.bind(globalThis)): Promise<Listed> {
  const res = await postAccount(accountMcp, token, LIST_VAULTS_BODY, fetchImpl);
  if (!res.ok) throw new Error(`Your Parachute didn't list your vaults (${res.status}).`);
  return listFrom(rpcAnswer(await res.text()));
}

/** Does the person reach every vault on the hub (they run it)? The hub's public list of its vaults
 *  (`/.well-known/parachute.json`, core 0.8 and 0.9; Cloud has none) against theirs. Without that list: no. */
export async function reachesEvery(hub: string, theirs: readonly string[], fetchImpl: typeof fetch = fetch.bind(globalThis)): Promise<boolean> {
  const every = await everyVault(hub, fetchImpl);
  // a list cut at MAX_VAULTS can't show it covers every vault: asked, rather than taken as the person's
  return !!every && every.length > 1 && (theirs.length >= MAX_VAULTS || every.every((n) => theirs.includes(n)));
}

/** Every vault on the hub, from its public list (`/.well-known/parachute.json`, core 0.8 and 0.9; Cloud has none):
 *  names a vault can have, each once. Null when the hub has no such list or didn't answer. */
export async function everyVault(hub: string, fetchImpl: typeof fetch = fetch.bind(globalThis)): Promise<string[] | null> {
  try {
    // (never from the browser's cache: a vault made a moment ago must be in it)
    const res = await fetchImpl(`${hub}/.well-known/parachute.json`, { cache: "no-store", headers: { Accept: "application/json" } });
    if (!res.ok) return null;
    const d = (await res.json()) as { vaults?: { name?: unknown }[] };
    return [...new Set((Array.isArray(d.vaults) ? d.vaults : []).map((v) => v?.name).filter(isVaultName))];
  } catch { return null; }
}

/** How much of one vault the app asks a hub for (docs/design/SCOPES.md): `read` (every note in it), or `write` (read,
 *  and add, change and delete notes). The hub narrows no further: folders are the app's own rule. */
export type Level = "read" | "write";
/** The scope that asks for one vault at one level: read, or read and write. Never more than one vault: each vault is
 *  asked for when something the person allows needs it. */
export const scopeFor = (vault: string, level: Level) => (level === "write" ? `vault:${vault}:read vault:${vault}:write` : `vault:${vault}:read`);
/** What a token's scope holds of a vault: write, read, or nothing. As granted (the hub may give read where write was
 *  asked: the person holds only read there). */
export function levelIn(scope: string | undefined, vault: string): Level | null {
  const words = new Set((scope ?? "").split(/\s+/));
  // (a record kept from an older sign-in may hold the vault-wide words, `vault:write`, that its audience pins)
  if (words.has(`vault:${vault}:write`) || words.has(`vault:${vault}:admin`) || words.has("vault:write") || words.has("vault:admin")) return "write";
  return words.has(`vault:${vault}:read`) || words.has("vault:read") ? "read" : null;
}
/** Does `held` cover `need`? */
export const covers = (held: Level | null, need: Level) => held === "write" || (held === "read" && need === "read");
/** The scope that asks only to see which vaults are the person's: the un-narrowed account-vaults scope, which core 0.8
 *  and 0.9 and Parachute Cloud all take (Cloud refuses `account:self:vaults`: `self` isn't an account id there). */
export const LIST_SCOPE = "account:vaults";
/** Does a token's scope let it list the person's vaults? As granted: `account:vaults`, `account:<id>:vaults` (0.8,
 *  Cloud), or per vault, `account:<id>:vaults:<vault>:<verb>` (0.9). */
export const canList = (scope: string | undefined) => (scope ?? "").split(/\s+/).some((w) => w === LIST_SCOPE || /^account:[^:\s]+:vaults(:|$)/.test(w));
/** Can a sign-in's account token make a vault? Parachute Cloud grants it as `account:<id>:vault-create` when the person
 *  leaves "Create new vaults" ticked on its page (a person with no vault yet is offered it there, T-476). */
export const canCreate = (scope: string | undefined) => (scope ?? "").split(/\s+/).some((w) => /^account:[^:\s]+:vault-create$/.test(w));

/** The hub said no, in its own words (a name taken, the plan's limit): the person can answer it and try again. */
export class HubRefused extends Error {}

/** Make a vault with the sign-in's account token (the account door's `create-vault`). Resolves to its name as the hub
 *  made it; throws HubRefused in the hub's own words when it refuses, a plain Error when its answer can't be read. */
export async function createWithToken(accountMcp: string, token: string, name: string, fetchImpl: typeof fetch = fetch.bind(globalThis)): Promise<string> {
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "create-vault", arguments: { name } } });
  // a hub that never answers ends the step (signInFlow firstVault) rather than holding "Making it…" for good
  const res = await postAccount(accountMcp, token, body, fetchImpl, AbortSignal.timeout(20_000));
  if (!res.ok) throw new Error(`Your Parachute didn't make the vault (${res.status}).`);
  let a: { error?: { message?: unknown }; result?: { isError?: boolean; content?: { text?: unknown }[]; structuredContent?: { message?: unknown } } };
  try { a = rpcAnswer(await res.text()) as typeof a; } catch { throw new Error("Your Parachute's answer couldn't be read."); }
  const said = (m: unknown) => (typeof m === "string" && m.trim() ? m.replace(/^Error:\s*/, "").slice(0, 200) : "Your Parachute didn't make the vault.");
  if (a?.error) throw new HubRefused(said(a.error.message));
  const text = a?.result?.content?.[0]?.text;
  // a hub from 0.9.1 refuses with structuredContent {error_type, message} (T-476); an older one with the text alone
  if (a?.result?.isError) throw new HubRefused(said(a.result.structuredContent?.message ?? text));
  let made: unknown;
  try { made = (JSON.parse(String(text)) as { name?: unknown }).name; } catch { made = null; }
  if (!isVaultName(made)) throw new Error("Your Parachute's answer couldn't be read.");
  return made;
}
