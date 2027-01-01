// Sign-in to a Parachute (a hub): OAuth 2.1 with PKCE and dynamic client registration, on surface-client's discovery,
// registration and PKCE helpers (docs/design/ONE-SIGN-IN.md). The app asks a hub only for what something the person
// allowed needs (docs/design/SCOPES.md), in two kinds of step:
//   list    (only without a key) a sign-in for `account:vaults`, whose token asks the hub which vaults are theirs, and
//           is ended at once
//   open    one vault at one level (read, or read and write): the home at sign-in (read), a vault the person opens
//           (read), what an applet they allow needs (its vault, read or write), or a change they make (write). Each
//           vault keeps one token, at the most any of those needs; asking again for more replaces it.
// The app registers itself on each hub as "Parachute" (on Parachute Cloud, which keeps that name, cloudClientName()); the hub keeps a new registration pending until its owner
// approves it once (the hub's own approve step). In a browser the redirect comes back to the page's own origin,
// /oauth/callback; in the shell, to a loopback address the shell catches (SHELL_RETURN below).

import {
  PendingApprovalError, deriveCodeChallenge, discoverAuthServer, generateCodeVerifier, generateState, registerClient,
  type TokenResponse,
} from "@openparachute/surface-client";
import { exactOrigin, isLoopback } from "./address";
import { canList, fixedHost, levelIn, LIST_SCOPE, mayHold, scopeFor, type Level, type Parachute } from "./parachute";
import { servedBy } from "./hosted";
import { registerVaultForgetter } from "./forget";
import { runsCloudWorkers } from "./store";

export const CLIENT_NAME = "Parachute";
/** Parachute Cloud refuses a name like "Parachute" from an app whose return address isn't one of Cloud's own (its guard
 *  against look-alikes, 2026-11-18): there the app registers under this, which its consent page shows. */
export const CLOUD_CLIENT_NAME = "Vault app";
/** The name the app registers under on Parachute Cloud, with the kind of device it runs on. Cloud takes a sign-in from an
 *  app with the same name and return address as that app reconnecting, and by default disconnects its earlier sign-in
 *  (made for claude.ai, which registers anew each time). On a device every copy of the app returns to the same loopback
 *  address (SHELL_RETURN), so under one name a sign-in on the Mac signed the phone out (T-476 journey walk). The device's
 *  kind tells them apart, and reads plainly on Cloud's pages; signing in again on the same device still replaces its
 *  own earlier sign-in. */
export function cloudClientName(ua: string = deviceAgent()): string {
  const on = deviceKind(ua);
  return on ? `${CLOUD_CLIENT_NAME} on ${on}` : CLOUD_CLIENT_NAME;
}
const deviceKind = (ua: string) => (/Android/i.test(ua) ? "Android" : /iPad/i.test(ua) ? "iPad" : /iPhone/i.test(ua) ? "iPhone" : /Macintosh|Mac OS X/i.test(ua) ? "a Mac"
  : /Windows/i.test(ua) ? "Windows" : /Linux|X11/i.test(ua) ? "Linux" : null);
/** The name on a page Parachute Cloud itself serves (vault/hosted.ts): Parachute, which Cloud keeps for return addresses
 *  of its own, with the browser and the kind of device. Every browser returns to the same address there, and Cloud takes
 *  the same name and return address as the same app signing in again, ending the earlier sign-in by default: under the
 *  bare name, signing in on a phone's browser signed the laptop's out (as cloudClientName says of devices). */
export function cloudOwnName(ua: string = deviceAgent()): string {
  const browser = /Edg(?:e|A|iOS)?\//.test(ua) ? "Edge" : /Firefox\/|FxiOS\//.test(ua) ? "Firefox" : /Chrome\/|CriOS\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : null;
  const on = deviceKind(ua);
  return `${CLIENT_NAME}${browser ? ` in ${browser}` : ""}${on ? ` on ${on}` : ""}`;
}
const PENDING_PREFIX = "parachute.oauth.pending.";
const PENDING_LEGACY_KEY = "parachute.oauth.pending.v1";
const CLIENTS_KEY = "parachute.oauth.clients.v1";
/** A flow older than this is stale: its code verifier is dropped. */
const PENDING_TTL_MS = 30 * 60_000;
const MAX_STATE_LEN = 256;
const FUTURE_SKEW_MS = 5 * 60_000;

export { PendingApprovalError };
import { limitedFetch } from "./limited";
import { deviceAgent } from "../shell/agent";

/** What follows when the hub says yes to an `open` step, beyond keeping the token: the applet the person allowed on its
 *  card, recorded only now (src/applet/grants.ts), so an Allow the hub refused allows nothing. */
export type AllowAfter = { subject: string; scope: string; html: string; mode: "sealed" | "approved-code"; asked?: { face: string[]; others: string[] };
  /** the Allow was tapped on the screen a start led to: the person's choice of it as home here, kept with the grant */
  home?: { vault: string; noteId: string };
  /** on Parachute Cloud: the Allow kept in the home vault for the person's other devices once the hub says yes
   *  (applet/carriedStore.ts), and what this device knows of the version allowed (its source's hash, from a card) */
  carry?: unknown; source?: { code: string; src: string; from: "card" } };

/** Why a vault is asked for: shown on the screen between steps, and kept with the vault (vault/reach.ts). */
export type Why = "signin" | "open" | "allow" | "write" | "narrow" | "manage";

export type Pending = {
  /** the Parachute (its address, issuer, account MCP and where its vaults live) */
  parachute: Parachute;
  /** `manage`: one vault's admin, held only while the person manages who reaches it (vault/manage.ts), never kept as
   *  the vault's own token */
  step: "list" | "open" | "manage";
  /** step "open": the vault, and how much of it; step "manage": the vault */
  vault?: string;
  level?: Level;
  why: Why;
  /** where the app goes after (the applet that asked, the screen that needed a change); the launcher when none */
  back?: string;
  allow?: AllowAfter;
  /** step "manage": the applet that asked (its subject): only it may use what the hub gives (vault/manage.ts) */
  applet?: string;
  /** at sign-in: the vault asked for is to be this device's home */
  home?: boolean;
  /** at sign-in: whose each listed vault is, as the person said; kept only when the hub's consent comes back */
  marks?: { listed: string[]; whose: "mine" | "theirs"; mine: string[] | null };
  issuer: string;
  tokenEndpoint: string;
  /** where Sign out ends the sign-in, when the hub names one on its own origin */
  revocationEndpoint?: string;
  clientId: string;
  codeVerifier: string;
  state: string;
  redirectUri: string;
  startedAt: number;
  /** whose the person said it is, on Add a Parachute (vault/whose.ts): kept when the sign-in comes back */
  whose?: "mine" | "theirs";
  /** step "list" for New vault (T-476): the vault to make with the listing's token, and the person's line for it */
  make?: { name: string; line?: string; move?: { from: string; folder: string }; share?: boolean };
  /** step "open" of a vault just made: the person's line for it, told to its door once it is open (vault/words.ts) */
  say?: string;
  /** step "open" of a vault just made by Share this folder: move this folder of that vault (its key) into it */
  move?: { from: string; folder: string };
  /** how the person signs in at the hub: with this device's key (its key door) or on the hub's own page */
  how: "key" | "page";
  /** the hub says who sent each return (RFC 9207 `iss`): a return without its issuer is refused */
  iss?: true;
  /** signed in under the hub's reserved id for the app (its `app_client_id`), not a registration of the app's own */
  reserved?: true;
  /** a later sign-in using the same issuer and clientId succeeded while this flow was still waiting */
  clientOk?: true;
};

/** Hubs that refused the app their reserved id at the token address: they get a registration again, as before (kept
 *  for this device; a new install asks the reserved id again). */
const RESERVED_REFUSED_KEY = "parachute.oauth.reserved-refused.v1";
const reservedRefused = (issuer: string) => { try { return (JSON.parse(localStorage.getItem(RESERVED_REFUSED_KEY) ?? "[]") as string[]).includes(issuer); } catch { return false; } };
function refuseReserved(issuer: string) {
  try { const l = JSON.parse(localStorage.getItem(RESERVED_REFUSED_KEY) ?? "[]") as string[]; if (!l.includes(issuer)) localStorage.setItem(RESERVED_REFUSED_KEY, JSON.stringify([...l, issuer].slice(-20))); } catch { /* this session only */ }
}
/** Forget a hub's reserved-id refusal when signing out of its last vault on this device. */
export function forgetReservedRefused(origin: string) {
  let l: string[] = [];
  try { const v = JSON.parse(localStorage.getItem(RESERVED_REFUSED_KEY) ?? "[]") as unknown; if (Array.isArray(v)) l = v.filter((x): x is string => typeof x === "string"); } catch { l = []; }
  const next = l.filter((x) => { try { return new URL(x).origin !== origin; } catch { return x !== origin; } });
  if (next.length) localStorage.setItem(RESERVED_REFUSED_KEY, JSON.stringify(next));
  else localStorage.removeItem(RESERVED_REFUSED_KEY);
}

/** In the shell, the loopback address the shell catches (src-tauri/src/lib.rs SIGNIN_RETURN): a core hub keeps the
 *  name "Parachute" for redirects only this device can receive (Parachute Cloud doesn't: cloudClientName()). In a
 *  browser, this page's own origin. */
export const SHELL_RETURN = "http://127.0.0.1:47219/oauth/callback";
export const inShell = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
export const redirectUri = (origin: string = window.location.origin) => (inShell() ? SHELL_RETURN : `${origin}/oauth/callback`);

const isHttp = (raw: unknown): raw is string => {
  if (typeof raw !== "string") return false;
  try { const p = new URL(raw).protocol; return p === "https:" || p === "http:"; } catch { return false; }
};
/** An address on the hub's own origin: https, or http only on this machine. */
export const onOrigin = (raw: unknown, origin: string): raw is string => {
  if (!isHttp(raw)) return false;
  const u = new URL(raw);
  return u.origin === origin && (u.protocol === "https:" || isLoopback(u.hostname));
};

function readJson<T>(key: string): T | null {
  try { return JSON.parse(localStorage.getItem(key) ?? "null") as T | null; } catch { return null; }
}
// Pending OAuth state/PKCE verifier live in sessionStorage in the native shell (one webview, not persisted on disk
// across restarts), and in localStorage in a browser so emailed sign-in links (Parachute Cloud) opened in another tab
// can complete /oauth/callback. Each flow is keyed by its own state (`parachute.oauth.pending.<state>`) so concurrent
// flows never overwrite or cancel each other; expired or corrupt records are swept and strictly validated on read.
const pendingStore = (): Storage | null =>
  inShell()
    ? (typeof sessionStorage === "undefined" ? null : sessionStorage)
    : (typeof localStorage === "undefined" ? null : localStorage);
const pendingKey = (state: string) => `${PENDING_PREFIX}${state}`;
const isValidState = (state: unknown): state is string => typeof state === "string" && state.length > 0 && state.length <= MAX_STATE_LEN;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isOptStr = (v: unknown) => v === undefined || typeof v === "string";
const isOptBool = (v: unknown) => v === undefined || typeof v === "boolean";
const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
const isSafeHttp = (raw: unknown): raw is string => {
  if (!isHttp(raw)) return false;
  const u = new URL(raw);
  return !u.username && !u.password && (u.protocol === "https:" || isLoopback(u.hostname));
};
const isMove = (v: unknown): v is NonNullable<Pending["move"]> =>
  isRecord(v) && typeof v.from === "string" && typeof v.folder === "string";
const isMarks = (v: unknown): v is NonNullable<Pending["marks"]> =>
  isRecord(v) && isStringArray(v.listed) && (v.whose === "mine" || v.whose === "theirs") && (v.mine === null || isStringArray(v.mine));
const isMake = (v: unknown): v is NonNullable<Pending["make"]> =>
  isRecord(v) && typeof v.name === "string" && v.name.length > 0 && isOptStr(v.line) && isOptBool(v.share) && (v.move === undefined || isMove(v.move));
const isAllow = (v: unknown): v is AllowAfter =>
  isRecord(v)
  && typeof v.subject === "string" && typeof v.scope === "string" && typeof v.html === "string"
  && (v.mode === "sealed" || v.mode === "approved-code")
  && (v.asked === undefined || (isRecord(v.asked) && isStringArray(v.asked.face) && isStringArray(v.asked.others)))
  && (v.home === undefined || (isRecord(v.home) && typeof v.home.vault === "string" && typeof v.home.noteId === "string"))
  && (v.source === undefined || (isRecord(v.source) && typeof v.source.code === "string" && typeof v.source.src === "string" && v.source.from === "card"));
const WHYS = new Set<string>(["signin", "open", "allow", "write", "narrow", "manage"]);
const isExpired = (p: Pending, now = Date.now()) => !Number.isFinite(p.startedAt) || now - p.startedAt > PENDING_TTL_MS || p.startedAt > now + FUTURE_SKEW_MS;

function pendingKeys(store: Storage): string[] {
  const keys: string[] = [];
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i);
    if (k && k.startsWith(PENDING_PREFIX)) keys.push(k);
  }
  return keys;
}

function clearShellLegacyPending() {
  if (!inShell() || typeof localStorage === "undefined") return;
  try {
    for (const k of pendingKeys(localStorage)) localStorage.removeItem(k);
  } catch { /* storage off */ }
}

/** Validate a persisted pending OAuth record against one schema. Anything invalid or inconsistent is discarded. */
function isPending(v: unknown, expectedState?: string): v is Pending {
  if (!isRecord(v)) return false;
  if (!isValidState(v.state) || (expectedState !== undefined && v.state !== expectedState)) return false;
  if (typeof v.codeVerifier !== "string" || !v.codeVerifier) return false;
  if (typeof v.startedAt !== "number" || !Number.isFinite(v.startedAt) || v.startedAt < 0) return false;
  if (v.step !== "list" && v.step !== "open" && v.step !== "manage") return false;
  if ((v.step === "open" || v.step === "manage") && (typeof v.vault !== "string" || !v.vault)) return false;
  if (!isOptStr(v.vault)) return false;
  if (typeof v.why !== "string" || !WHYS.has(v.why)) return false;
  if (v.how !== "key" && v.how !== "page") return false;
  if (typeof v.clientId !== "string" || !v.clientId) return false;
  if (!isHttp(v.redirectUri)) return false;
  const issuer = exactOrigin(v.issuer);
  if (!issuer || !onOrigin(v.tokenEndpoint, issuer)) return false;
  if (v.revocationEndpoint !== undefined && !onOrigin(v.revocationEndpoint, issuer)) return false;
  const p = v.parachute;
  if (!isRecord(p)) return false;
  if (exactOrigin(p.issuer) !== issuer || exactOrigin(p.hub) !== issuer) return false;
  if (!isSafeHttp(p.accountMcp)) return false;
  const pub = p.publicOrigin === undefined ? undefined : exactOrigin(p.publicOrigin);
  if (p.publicOrigin !== undefined && pub === null) return false;
  if (p.boundOrigins !== undefined && (!Array.isArray(p.boundOrigins) || p.boundOrigins.length > 20 || !p.boundOrigins.every((o) => typeof o === "string" && exactOrigin(o) === o))) return false;
  const listed = [...(pub ? [pub] : []), ...((p.boundOrigins as string[] | undefined) ?? [])];
  const vtSample = typeof p.vaultTemplate === "string" ? p.vaultTemplate.replace("{name}", "x") : "";
  if (typeof p.vaultTemplate !== "string" || !fixedHost(p.vaultTemplate) || !isSafeHttp(vtSample)) return false;
  if (!mayHold(vtSample, issuer, listed)) return false;
  if (p.door !== undefined && p.door !== "cloud" && p.door !== "personal") return false;
  if (p.undescribed !== undefined && p.undescribed !== true) return false;
  if (p.unanswered !== undefined && p.unanswered !== true) return false;
  if (!isOptStr(p.appClientId) || (p.mcp !== undefined && !isSafeHttp(p.mcp))) return false;
  if (!isOptBool(p.accountMcpListed) || !isOptBool(p.accountMcpBrief)) return false;
  if (!isOptStr(v.back) || !isOptStr(v.applet) || !isOptStr(v.say)) return false;
  if (v.level !== undefined && v.level !== "read" && v.level !== "write") return false;
  if (v.whose !== undefined && v.whose !== "mine" && v.whose !== "theirs") return false;
  if (!isOptBool(v.home)) return false;
  if (v.marks !== undefined && !isMarks(v.marks)) return false;
  if (v.make !== undefined && !isMake(v.make)) return false;
  if (v.move !== undefined && !isMove(v.move)) return false;
  if (v.allow !== undefined && !isAllow(v.allow)) return false;
  if (v.iss !== undefined && v.iss !== true) return false;
  if (v.reserved !== undefined && v.reserved !== true) return false;
  if (v.clientOk !== undefined && v.clientOk !== true) return false;
  return true;
}

function parsePending(raw: string | null, expectedState?: string): Pending | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    return isPending(v, expectedState) ? v : null;
  } catch {
    return null;
  }
}

function sweepPending(now = Date.now()) {
  clearShellLegacyPending();
  const store = pendingStore();
  if (!store) return;
  try {
    for (const k of pendingKeys(store)) {
      if (k === PENDING_LEGACY_KEY) {
        store.removeItem(k);
        continue;
      }
      const keyState = k.slice(PENDING_PREFIX.length);
      const p = parsePending(store.getItem(k), keyState);
      if (!p || isExpired(p, now)) store.removeItem(k);
    }
  } catch { /* storage off */ }
}

/** Check (before sweeping expired flows) whether a prior unproven fresh sign-in to `issuer` with `cachedClientId`
 *  stopped at its first step, even if older than PENDING_TTL_MS, so a dead cached registration is dropped on retry. */
function hasStaleFirstStep(issuer: string, cachedClientId: string): boolean {
  const store = pendingStore();
  if (!store) return false;
  try {
    for (const k of pendingKeys(store)) {
      const keyState = k === PENDING_LEGACY_KEY ? undefined : k.slice(PENDING_PREFIX.length);
      const p = parsePending(store.getItem(k), keyState);
      if (p && !p.clientOk && !p.reserved && p.issuer === issuer && p.clientId === cachedClientId && (p.step === "list" || (p.step === "open" && p.why === "signin" && p.how === "key"))) {
        return true;
      }
    }
  } catch { /* storage off */ }
  return false;
}

/** Mark waiting flows for the same `issuer` and `clientId` as having a confirmed registration once a sign-in
 *  succeeds (and drop already-expired ones for that same registration), leaving live concurrent flows completable. */
function markClientConfirmed(issuer: string, clientId: string, now = Date.now()) {
  const store = pendingStore();
  if (!store) return;
  try {
    for (const k of pendingKeys(store)) {
      if (k === PENDING_LEGACY_KEY) continue;
      const p = parsePending(store.getItem(k), k.slice(PENDING_PREFIX.length));
      if (!p || p.issuer !== issuer || p.clientId !== clientId) continue;
      if (isExpired(p, now)) store.removeItem(k);
      else if (!p.clientOk) store.setItem(k, JSON.stringify({ ...p, clientOk: true }));
    }
  } catch { /* storage off */ }
}

clearShellLegacyPending();

function readPendingByState(state: string | null, now = Date.now()): Pending | null {
  clearShellLegacyPending();
  if (!isValidState(state)) return null;
  const store = pendingStore();
  if (!store) return null;
  const key = pendingKey(state);
  try {
    const raw = store.getItem(key);
    if (!raw) return null;
    const p = parsePending(raw, state);
    if (!p || isExpired(p, now)) {
      store.removeItem(key);
      return null;
    }
    return p;
  } catch {
    try { store.removeItem(key); } catch { /* storage off */ }
    return null;
  }
}

function hasOtherPending(now = Date.now()): boolean {
  const store = pendingStore();
  if (!store) return false;
  try {
    for (const k of pendingKeys(store)) {
      if (k === PENDING_LEGACY_KEY) continue;
      const p = parsePending(store.getItem(k), k.slice(PENDING_PREFIX.length));
      if (p && !isExpired(p, now)) return true;
    }
  } catch { /* storage off */ }
  return false;
}

function writePending(pending: Pending) {
  sweepPending();
  const store = pendingStore();
  if (!store) return;
  store.setItem(pendingKey(pending.state), JSON.stringify(pending));
  clearShellLegacyPending();
}

function clearPending(state: string) {
  if (!isValidState(state)) return;
  const key = pendingKey(state);
  try { if (typeof sessionStorage !== "undefined") sessionStorage.removeItem(key); } catch { /* storage off */ }
  try { if (typeof localStorage !== "undefined") localStorage.removeItem(key); } catch { /* storage off */ }
}

/** A registration is kept per hub and return address, and on Parachute Cloud per name too (`as`): a device that
 *  registered there as plain "Vault app" registers once more under its device's name (cloudClientName). */
const clientKey = (issuer: string, redirect: string, as?: string) => (as ? `${issuer} ${redirect} ${as}` : `${issuer} ${redirect}`);
function cachedClient(issuer: string, redirect: string, as?: string): string | null {
  const all = readJson<Record<string, string>>(CLIENTS_KEY) ?? {};
  const k = clientKey(issuer, redirect, as);
  return typeof all[k] === "string" ? all[k] : null;
}
function cacheClient(issuer: string, redirect: string, clientId: string, as?: string) {
  const all = readJson<Record<string, string>>(CLIENTS_KEY) ?? {};
  all[clientKey(issuer, redirect, as)] = clientId;
  try { localStorage.setItem(CLIENTS_KEY, JSON.stringify(all)); } catch { /* registers again next time */ }
}
function dropClient(issuer: string, redirect: string) {
  const all = readJson<Record<string, string>>(CLIENTS_KEY) ?? {};
  if (!(clientKey(issuer, redirect) in all)) return;
  delete all[clientKey(issuer, redirect)];
  try { localStorage.setItem(CLIENTS_KEY, JSON.stringify(all)); } catch { /* nothing to do */ }
}
/** Forget this app's registration on a hub (the hub refused it as unknown, or the last vault on it signed out). */
export function forgetClient(issuer: string) {
  const all = readJson<Record<string, string>>(CLIENTS_KEY) ?? {};
  for (const k of Object.keys(all)) if (k.startsWith(`${issuer} `)) delete all[k];
  if (Object.keys(all).length) localStorage.setItem(CLIENTS_KEY, JSON.stringify(all));
  else localStorage.removeItem(CLIENTS_KEY);
}

registerVaultForgetter("oauth", (scope) => {
  if (scope.isLastVaultOnHub && typeof localStorage !== "undefined") {
    forgetClient(scope.origin);
    forgetReservedRefused(scope.origin);
  }
  clearShellLegacyPending();
  const store = pendingStore();
  if (!store) return;
  try {
    for (const k of pendingKeys(store)) {
      if (k === PENDING_LEGACY_KEY) {
        store.removeItem(k);
        continue;
      }
      const p = parsePending(store.getItem(k), k.slice(PENDING_PREFIX.length));
      if (!p) {
        store.removeItem(k);
        continue;
      }
      let pOrigin = p.issuer;
      try { pOrigin = new URL(p.issuer).origin; } catch { /* as-is */ }
      if (pOrigin === scope.origin && (scope.isLastVaultOnHub || p.vault === scope.vaultName)) {
        store.removeItem(k);
      }
    }
  } catch { /* storage off */ }
});

export type Begin = { parachute: Parachute; step: "list" | "open" | "manage"; vault?: string; level?: Level; why?: Why; back?: string; allow?: AllowAfter; home?: boolean; marks?: Pending["marks"]; whose?: "mine" | "theirs"; how: "key" | "page"; applet?: string;
  /** New vault: make this vault with the listing's token (step "list"); then say its line once it is open (step "open") */
  make?: Pending["make"]; say?: string; move?: Pending["move"];
  /** a new sign-in (not the next step of one): a registration a sign-in that never came back used is dropped */
  fresh?: boolean };

/** Start a step of signing in to a Parachute (or of asking it for one vault): returns the hub's authorize address to go to. The flow's secrets wait in
 *  this app's storage. */
export async function beginSignIn(b: Begin, fetchImpl: typeof fetch = fetch.bind(globalThis)): Promise<string> {
  const { parachute } = b;
  if ((b.step === "open" || b.step === "manage") && !b.vault) throw new Error("No vault to sign in to.");
  const scope = b.step === "list" ? LIST_SCOPE : b.step === "manage" ? manageScope(b.vault!) : scopeFor(b.vault!, b.level ?? "read");
  const redirect = redirectUri();
  const meta = await discoverAuthServer(parachute.issuer, fetchImpl);
  // the hub must name itself as its own issuer (RFC 8414 3.3), and keep its sign-in on that origin
  let named = "";
  try { named = new URL(String(meta.issuer)).origin; } catch { /* not an address: refused below */ }
  if (named !== parachute.issuer) throw new Error(`That Parachute calls itself ${String(meta.issuer).slice(0, 80)}, not ${parachute.issuer}. Nothing was added.`);
  if (![meta.authorization_endpoint, meta.token_endpoint, meta.registration_endpoint].every((e) => onOrigin(e, parachute.issuer))) throw new Error("That Parachute's sign-in addresses aren't on the same site. Nothing was added.");
  // the hub's reserved id for this app (Parachute Cloud's `parachute-app`, cloud #421), for the return only the shell
  // catches: its pages name it Parachute, not an app that registered itself. Only where the hub says who sent each
  // return (RFC 9207): every hub returns to that one loopback, so a code from another hub under this public id must be
  // told apart (an authorization server mix-up); and not where the hub refused it before
  const iss = (meta as { authorization_response_iss_parameter_supported?: unknown }).authorization_response_iss_parameter_supported === true;
  const reserved = !!parachute.appClientId && redirect === SHELL_RETURN && iss && !reservedRefused(parachute.issuer);
  // on Parachute Cloud the app registers under another name (cloudClientName), except where Cloud itself serves this
  // page (vault/hosted.ts): the return address is then one of Cloud's own, which may keep the name Parachute
  // (a personal door runs Cloud's workers, which keep the name the same way: store.ts runsCloudWorkers)
  const cloudy = runsCloudWorkers(parachute.door);
  const own = cloudy && !inShell() && servedBy(parachute.issuer);
  let as = cloudy ? (own ? cloudOwnName() : cloudClientName()) : undefined;
  // (a registration kept under the other name, from a Cloud that refused this one, is used as it is)
  const cached = reserved ? null : cachedClient(parachute.issuer, redirect, as) ?? (own ? cachedClient(parachute.issuer, redirect, cloudClientName()) : null);
  // a sign-in that never came back may have died on a registration the hub no longer knows: register again (only at
  // a new sign-in: its next steps follow at once, with the registration the hub just took). Check before sweeping
  // expired records so retries after PENDING_TTL_MS still recover from a dead registration.
  // (only one that stopped at its first step with the same cached clientId, and before a later sign-in confirmed it)
  const dropped = !!(b.fresh && cached && hasStaleFirstStep(parachute.issuer, cached));
  if (dropped) forgetClient(parachute.issuer);
  sweepPending();
  let clientId = reserved ? parachute.appClientId! : (dropped ? null : cached);
  if (!clientId) {
    try {
      clientId = (await registerClient(meta.registration_endpoint, { clientName: as ?? CLIENT_NAME, redirectUri: redirect }, fetchImpl)).client_id;
    } catch (e) {
      // a Cloud that doesn't count this page's address as its own refuses the name: the other name, as anywhere else
      if (!own || !/reserved/i.test(e instanceof Error ? e.message : String(e))) throw e;
      as = cloudClientName();
      clientId = (await registerClient(meta.registration_endpoint, { clientName: as, redirectUri: redirect }, fetchImpl)).client_id;
    }
    cacheClient(parachute.issuer, redirect, clientId, as);
    // the registration an earlier build kept under the plain name goes: it is never used again
    if (as) dropClient(parachute.issuer, redirect);
  }
  const codeVerifier = generateCodeVerifier();
  const state = generateState();
  const revocation = (meta as { revocation_endpoint?: unknown }).revocation_endpoint;
  const pending: Pending = { parachute, step: b.step, ...(b.step === "open" ? { vault: b.vault, level: b.level ?? "read" } : b.step === "manage" ? { vault: b.vault } : {}), why: b.why ?? "signin",
    ...(b.back ? { back: b.back } : {}), ...(b.allow ? { allow: b.allow } : {}), ...(b.step === "manage" && b.applet ? { applet: b.applet } : {}), ...(b.home ? { home: true } : {}), ...(b.marks ? { marks: b.marks } : {}),
    ...(b.step === "list" && b.make ? { make: b.make } : {}), ...(b.step === "open" && b.say ? { say: b.say } : {}), ...(b.step === "open" && b.move ? { move: b.move } : {}),
    issuer: parachute.issuer, tokenEndpoint: meta.token_endpoint, ...(onOrigin(revocation, parachute.issuer) ? { revocationEndpoint: revocation } : {}),
    clientId, codeVerifier, state, redirectUri: redirect, startedAt: Date.now(), how: b.how, ...(b.whose ? { whose: b.whose } : {}), ...(iss ? { iss: true as const } : {}), ...(reserved ? { reserved: true as const } : {}) };
  writePending(pending);
  const url = new URL(meta.authorization_endpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirect);
  url.searchParams.set("code_challenge", await deriveCodeChallenge(codeVerifier));
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("state", state);
  url.searchParams.set("scope", scope);
  if (b.step === "open" || b.step === "manage") url.searchParams.set("vault", b.vault!);
  return url.toString();
}

/** The flow this app started, if `state` is its state, without using it up (what a sign-in kept so far, before a step
 *  that may fail). */
export function peekPending(state: string | null): Pending | null {
  return readPendingByState(state);
}

/** Drop only the pending sign-in flow identified by `state` (a key sign-in that the hub refused, or a denied callback). */
export function dropPending(state: string | null | undefined) {
  if (state) clearPending(state);
}

/** The flow this app started for `state`, used up once. A missing/unknown state leaves every other flow waiting (a stray link can't cancel it). */
export function takePending(state: string, now = Date.now()): Pending | "mismatch" | null {
  sweepPending(now);
  const p = readPendingByState(state, now);
  if (!p) return hasOtherPending(now) ? "mismatch" : null;
  clearPending(state);
  return p;
}

/** A finished step: its token, and for an `open` step the vault it reads and what the hub gave of it. */
export type SignedIn = { pending: Pending; token: TokenResponse; vault: string | null; level: Level | null };

/** The vault a token is for: its audience (`vault.<name>`), when it says. */
export function audienceVault(accessToken: string): string | null {
  try {
    const claims = JSON.parse(atob(accessToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))) as { aud?: unknown };
    const aud = Array.isArray(claims.aud) ? claims.aud[0] : claims.aud;
    return typeof aud === "string" && aud.startsWith("vault.") ? aud.slice(6) : null;
  } catch { return null; }
}

/** Finish a step of signing in: check the state, trade the code for a token. Used once: the flow's secrets are gone
 *  after. For an `open` step, the token must be for the vault asked for, and hold at least read of it. */
export async function completeSignIn(code: string, state: string, fetchImpl?: typeof fetch, iss?: string | null): Promise<SignedIn> {
  const pending = takePending(state);
  if (!pending) throw new Error("This sign-in has expired or was already used. Start again.");
  if (pending === "mismatch") throw new Error("This sign-in doesn't match the one this app started. Start again.");
  // who sent this return (RFC 9207 `iss`): a return that names any other issuer is refused whatever the hub said of
  // itself (a stranger's hub that sent the person on to another), and one that names none is refused where the hub said
  // it always names itself. Never sent on to a token address
  const named = typeof iss === "string" ? iss : null;
  if ((named !== null && named !== pending.issuer && named !== `${pending.issuer}/`) || (pending.iss && named === null)) throw new Error("This sign-in came back from somewhere other than the Parachute it went to. Nothing was added. Start again.");
  if (!onOrigin(pending.tokenEndpoint, pending.issuer)) throw new Error("The token address isn't on the Parachute's own site.");
  // someone else's hub is read up to a limit (limited.ts); the person's own (or one they didn't say) as before
  const f = fetchImpl ?? (pending.whose === "theirs" ? limitedFetch() : fetch.bind(globalThis));
  const res = await f(pending.tokenEndpoint, {
    method: "POST",
    redirect: "error",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, code_verifier: pending.codeVerifier, client_id: pending.clientId, redirect_uri: pending.redirectUri }).toString(),
  });
  const text = await res.text();
  if (!res.ok) {
    let body: Record<string, unknown> = {};
    try { body = JSON.parse(text) as Record<string, unknown>; } catch { /* not JSON */ }
    if (body.error === "invalid_client" && onOrigin(body.approve_url, pending.issuer)) throw new PendingApprovalError(body.approve_url);
    if (body.error === "invalid_client") forgetClient(pending.issuer);
    // the hub doesn't take its reserved id from this app: the next sign-in there registers, as before
    if (pending.reserved && (body.error === "invalid_client" || body.error === "unauthorized_client")) refuseReserved(pending.issuer);
    throw new Error(body.error === "invalid_grant"
      ? "Your Parachute refused the sign-in because it expired or was already used. Start again."
      : "Your Parachute refused the sign-in. Try signing in again.");
  }
  let token: TokenResponse;
  try { token = JSON.parse(text) as TokenResponse; } catch { throw new Error("Your Parachute's answer couldn't be read."); }
  if (!token.access_token) throw new Error("Your Parachute's answer didn't finish the sign-in.");
  // a token refused below is ended at the hub first: nothing on this device holds it
  const endIt = () => revoke({ issuer: pending.issuer, clientId: pending.clientId, refreshToken: token.refresh_token, revocationEndpoint: pending.revocationEndpoint });
  const finish = (out: SignedIn): SignedIn => {
    markClientConfirmed(out.pending.issuer, out.pending.clientId);
    return out;
  };
  if (pending.step === "list") {
    if (!canList(token.scope)) { await endIt(); throw new Error("Your Parachute didn't let this app see which vaults are yours. Nothing was added."); }
    return finish({ pending, token, vault: null, level: null });
  }
  if (pending.step === "manage") {
    // one vault's admin and nothing else of the hub: anything more (or less) is ended at once, never held
    const vault = pending.vault!;
    const words = (token.scope ?? "").split(/\s+/).filter(Boolean);
    const mine = new Set([`vault:${vault}:read`, `vault:${vault}:write`, `vault:${vault}:admin`]);
    const aud = audienceVault(token.access_token) ?? token.vault ?? vault;
    if (!words.includes(manageScope(vault)) || words.some((w) => !mine.has(w)) || aud !== vault) {
      await endIt();
      throw new Error(pending.applet === MAKE_MINE_MANAGE && !words.includes(manageScope(vault))
        ? `Your Parachute didn't give admin of ${vault}, so nothing was copied. Try Make it mine again, and tick admin on your Parachute's page.`
        : pending.applet === ADD_TO_HOME_MANAGE && !words.includes(manageScope(vault))
          ? `Your Parachute didn't give admin of ${vault}, so nothing was added to your home. Try Add to home again, and tick admin on your Parachute's page.`
          : `Your Parachute didn't let this app manage who reaches ${vault}. Nothing changed.`);
    }
    return finish({ pending, token, vault, level: null });
  }
  // what the token holds of the vault asked for: the hub's word (its scope); a token for something else (account-wide,
  // or another vault) is refused, not stored
  const vault = pending.vault!;
  const level = levelIn(token.scope, vault);
  if (!level) { await endIt(); throw new Error(`Your Parachute didn't give this app the ${vault} vault. Nothing was added.`); }
  // more than was asked (the hub's page lets the person tick extra access): not kept; the app holds only what it asked
  const extra = (token.scope ?? "").split(/\s+/).filter((w) => w && !scopeFor(vault, pending.level ?? "read").split(" ").includes(w));
  // (the token it gave is ended at once: nothing holds it)
  if (extra.length) { await endIt(); throw new Error("Your Parachute gave more access than this app asked for. Nothing was added: sign in again and leave the extra access unticked."); }
  const aud = audienceVault(token.access_token) ?? token.vault ?? vault;
  if (aud !== vault) { await endIt(); throw new Error("Your Parachute answered for a vault it wasn't asked for. Nothing was added."); }
  return finish({ pending, token, vault, level });
}

/** The manage step Make it mine asks for (shell/makeMine.ts): the shell's own, never an applet's. */
export const MAKE_MINE_MANAGE = "shell:make-mine";

/** The manage step Add to home asks for (applet/addToHome.ts): the shell's own, never an applet's. */
export const ADD_TO_HOME_MANAGE = "shell:add-to-home";

/** The scope that lets the app manage who reaches one vault (its keys and AIs): that vault's admin, and only for as
 *  long as the person is managing it (vault/manage.ts). */
export const manageScope = (vault: string) => `vault:${vault}:admin`;

/** Error thrown when a token refresh fails; preserves `status` and any hub `code` (`error` / `error_type`). */
export class RefreshError extends Error {
  status: number;
  code?: string;
  constructor(status: number, code?: string) {
    super(`refresh failed (${status})`);
    this.name = "RefreshError";
    this.status = status;
    if (code) this.code = code;
  }
}

/** A fresh access token (and the rotated refresh token) for a record. */
export async function refresh(tokenEndpoint: string, clientId: string, refreshToken: string, fetchImpl: typeof fetch = fetch.bind(globalThis), issuer?: string): Promise<TokenResponse> {
  let expected = issuer;
  if (!expected) {
    try { expected = new URL(tokenEndpoint).origin; } catch { expected = ""; }
  }
  if (!expected || !onOrigin(tokenEndpoint, expected)) throw new Error("The token address isn't on the Parachute's own site.");
  const res = await fetchImpl(tokenEndpoint, {
    method: "POST",
    redirect: "error",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken, client_id: clientId }).toString(),
  });
  if (!res.ok) {
    let code: string | undefined;
    try {
      const b = (await res.json()) as { error?: unknown; error_type?: unknown; code?: unknown } | null;
      if (b && typeof b === "object") {
        const raw = typeof b.error === "string" ? b.error : typeof b.error_type === "string" ? b.error_type : typeof b.code === "string" ? b.code : undefined;
        if (raw) code = raw;
      }
    } catch { /* not JSON */ }
    throw new RefreshError(res.status, code);
  }
  const token = (await res.json()) as TokenResponse;
  if (!token.access_token) throw new Error("refresh gave no token");
  return token;
}

/** Tell the hub to end this app's sign-in (best effort: the record goes from this device either way). */
export async function revoke(rec: { issuer: string; clientId: string; refreshToken?: string; revocationEndpoint?: string }, fetchImpl: typeof fetch = fetch.bind(globalThis)): Promise<void> {
  if (!rec.refreshToken || !onOrigin(rec.revocationEndpoint, rec.issuer)) return;
  try {
    // keepalive: a revoke made as the page moves on (the sign-in's next step) still reaches the hub
    await fetchImpl(rec.revocationEndpoint, { method: "POST", redirect: "error", keepalive: true, signal: AbortSignal.timeout(5000), headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: rec.refreshToken, token_type_hint: "refresh_token", client_id: rec.clientId }).toString() });
  } catch { /* offline or refused: the local record still goes */ }
}
