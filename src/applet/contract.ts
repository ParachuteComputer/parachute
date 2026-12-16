// The frame contract, version 1: the only way between the app and a sealed applet's frame. Pure data in, data out:
// no React, no Tauri, no imports from the app. Copied from the Uni app (src/interface/contract.ts), so one applet note
// runs in both apps; chat is left out (this app has no rooms).
//
// Two envelopes cross the frame boundary, both validated here:
//   {uni:1, id, ns, method, params?}  → {uni:1, id, result} | {uni:1, id, error:{code,message}}
//   {pfr:1, channel:"vault", id, method, path, headers, body}  (frame-fetch; see modules/frameFetch.ts)
// and the host pushes events: {uni:1, event, data}.

import { settingsRecordPath, stripKnownExt } from "./tiers.ts";

export const CONTRACT_VERSION = 1;
export const NAMESPACES = ["vault", "theme", "app", "page", "services"] as const;
export type Namespace = (typeof NAMESPACES)[number];

/** What an applet can be granted, each scoped to folders of the vault its note lives in: read, add notes, change notes. */
export const CAPABILITIES = ["vault.read", "vault.create", "vault.update"] as const;
/** The capabilities that change a note: their scope is a folder, like vault.read's. */
export const WRITE_CAPS = ["vault.create", "vault.update"] as const;
export type Capability = (typeof CAPABILITIES)[number];

export const ERROR_CODES = {
  badRequest: "bad_request", badVersion: "bad_version", badParams: "bad_params", tooLarge: "too_large",
  unknownNamespace: "unknown_namespace", unknownMethod: "unknown_method", notGranted: "not_granted", outOfScope: "out_of_scope",
  rateLimited: "rate_limited", tooManyPending: "too_many_pending", failed: "failed",
} as const;
export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export class ContractError extends Error {
  code: ErrorCode;
  constructor(code: ErrorCode, message?: string) { super(message ?? code); this.code = code; }
}

export const LIMITS = {
  /** Largest request, measured as a budgeted walk (no stringify of attacker data). */
  maxRequestBytes: 8 * 1024,
  maxPending: 8,
  maxRequests: 60,
  rateWindowMs: 10_000,
  /** Calls only a person's fresh tap can make (TAP_CALLS), past the 60: a room busy with its own reads and posts
   *  mustn't make a tap on Record or Save wait until the tap has gone stale (T-476). Each is refused at once without a
   *  fresh tap, so these few can't be spent on anything else. */
  maxTapRequests: 10,
  /** What an applet keeps on this device itself (`storage.*`: drafts, unsent messages) has 60 per 10 s of its own: a room
   *  busy with its relay's reads must not starve them until the kit gives them up (T-476: next refused storage.set ten
   *  times in one run of the Rooms spec, and on CI a draft was lost). The kit's own `saved.*` stays on the shared 60: it puts a
   *  refused save back in line itself. */
  maxDeviceRequests: 60,
  /** The kit's own word to the shell about its screen (`back.hold`, `editing.now`) has 60 per 10 s of its own: it reaches
   *  no vault and grants nothing, and Vault's screens as steps send one with each screen, so a person moving quickly
   *  through Vault spent the shared 60 on them and the next read or write waited in the kit's line for seconds (T-476:
   *  CI's viewer.spec, Make on Types and tables stayed busy). */
  maxKitRequests: 60,
  /** Most notes a tag or content request reads; each read is charged to the limiter. */
  maxScan: 20,
  maxRecent: 30,
  /** Most records a page with bodies or links returns, and the default page size when `limit` is omitted. */
  maxNotes: 50,
  /** Most records a field- or path-only listing (no bodies or links) may ask for in one page (T-476). */
  maxListNotes: 500,
  /** Most records in one batch write (`createRecords` / `updateRecords`), matching core's MAX_BATCH_SIZE (T-476). */
  maxBatch: 500,
  maxPath: 2000,
  maxHeaders: 20,
  /** A frame-fetch body: a written note's content rides in it, so it is most of the request (7 KB of the 8). */
  maxFetchBody: 7 * 1024,
  /** A frame-fetch body sent as bytes beside the request (a long note's write or a batch of up to 500 records, T-476),
   *  as a `vaults.create` carries one: under the 2 MB a read answers (modules/vault.ts), so what is written can be read back. */
  maxWriteBytes: 2 * 1024 * 1024,
  /** Bytes a `services.fetch`, `app.save` or `vault.attach` call may carry beside its 8 KB (a request's body, a
   *  file): docs/design/SERVICES.md, KEYRING.md. */
  maxBytes: 25 * 1024 * 1024,
  /** Bytes a relay-media call (`services.upload`, `services.cleanImage`) may carry beside its 8 KB: up to 200 MB
   *  (covers 3 hours of 128 kbps AAC at ~173 MB while staying within WebView IPC limits). */
  maxMediaBytes: 200 * 1024 * 1024,
};

export type UniRequest = { uni: 1; id: string; ns: string; method: string; params: Record<string, unknown> };
export type FrameFetchRequest = { pfr: 1; channel: "vault"; id: string; method: string; path: string; headers: Record<string, string>; body: string | null };
export type Envelope =
  | ({ kind: "uni" } & UniRequest)
  | ({ kind: "pfr" } & FrameFetchRequest)
  | { kind: "bad"; id: string | null; error: ErrorCode };

export type HostMessage =
  | { uni: 1; id: string; result: unknown }
  | { uni: 1; id: string; error: { code: ErrorCode; message: string } }
  | { uni: 1; event: string; data: unknown }
  | { pfr: 1; channel: "vault"; id: string; status: number; statusText: string; headers: Record<string, string>; body: string };

export const plain = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x) && Object.getPrototypeOf(x) === Object.prototype;
export const hasOnly = (o: Record<string, unknown>, keys: readonly string[]) => Object.keys(o).every((k) => keys.includes(k));

/**
 * A cheap upper bound on the JSON size of a request, walked with a budget so a
 * huge array or string is refused without being stringified. Anything that is
 * not plain JSON data (class instances, Maps, functions) or nests deeper than
 * a request ever does is refused too.
 */
export function withinBudget(x: unknown, budget: { left: number }, depth = 0): boolean {
  // deep enough for a services call with several subscriptions (params.subs[i].filters[j]["#h"][k]: 7 levels)
  if (depth > 8) return false;
  switch (typeof x) {
    case "string": budget.left -= x.length + 2; return budget.left >= 0;
    case "number": case "boolean": budget.left -= 8; return budget.left >= 0;
    case "undefined": return true;
    case "object": {
      if (x === null) return true;
      if (Array.isArray(x)) {
        for (let i = 0; i < x.length; i++) { budget.left -= 1; if (budget.left < 0 || !withinBudget(x[i], budget, depth + 1)) return false; }
        return true;
      }
      if (!plain(x)) return false;
      for (const k in x) { budget.left -= k.length + 3; if (budget.left < 0 || !withinBudget(x[k], budget, depth + 1)) return false; }
      return true;
    }
    default: return false;
  }
}

const UNI_KEYS = ["uni", "id", "ns", "method", "params"];
const PFR_KEYS = ["pfr", "channel", "id", "method", "path", "headers", "body", "bytes"];
const idOf = (x: unknown) => (typeof x === "string" && x.length >= 1 && x.length <= 64 ? x : null);

/** Validate the envelope of one message from the frame. Never throws. */
export function parseEnvelope(raw: unknown): Envelope {
  if (!plain(raw)) return { kind: "bad", id: null, error: ERROR_CODES.badRequest };
  const id = idOf(raw.id);
  const bad = (error: ErrorCode): Envelope => ({ kind: "bad", id, error });
  // a services call, a file it saves (app.save) or attaches to a note (vault.attach), or a value it keeps on the device
  // (storage.set, which caps it at its 256 KB; storage.setFile, a file it holds until it is sent), or what the kit saves (saved.put, the same cap) may carry bytes (an ArrayBuffer at params.bytes), outside the request's
  // budget and capped on their own
  const params = "uni" in raw && (raw.ns === "services" || raw.ns === "app" || raw.ns === "vault" || raw.ns === "storage" || raw.ns === "saved" || raw.ns === "vaults") && plain(raw.params) ? raw.params : null;
  const bytes = params && params.bytes instanceof ArrayBuffer ? params.bytes : null;
  const isServiceMedia = "uni" in raw && raw.ns === "services" && (raw.method === "upload" || raw.method === "cleanImage");
  if (bytes && bytes.byteLength > (isServiceMedia ? LIMITS.maxMediaBytes : LIMITS.maxBytes)) return bad(ERROR_CODES.tooLarge);
  // a frame fetch's body may come as bytes (UTF-8 text) instead, outside the budget and capped on its own
  // (an ArrayBuffer by its tag, as vaults.ts reads one: one made in the frame's realm is still one)
  const pfrBytes = "pfr" in raw && raw.bytes !== undefined ? raw.bytes : undefined;
  const isBuffer = Object.prototype.toString.call(pfrBytes) === "[object ArrayBuffer]";
  // only a write carries a body
  if (pfrBytes !== undefined && (!isBuffer || raw.body !== null || (raw.method !== "POST" && raw.method !== "PATCH"))) return bad(ERROR_CODES.badRequest);
  if (isBuffer && (pfrBytes as ArrayBuffer).byteLength > LIMITS.maxWriteBytes) return bad(ERROR_CODES.tooLarge);
  const measured = bytes ? { ...raw, params: { ...params, bytes: null } } : pfrBytes !== undefined ? { ...raw, bytes: null } : raw;
  if (!withinBudget(measured, { left: LIMITS.maxRequestBytes })) return bad(ERROR_CODES.tooLarge);
  if ("uni" in raw) {
    if (raw.uni !== CONTRACT_VERSION) return bad(ERROR_CODES.badVersion);
    if (id === null || !hasOnly(raw, UNI_KEYS) || typeof raw.ns !== "string" || typeof raw.method !== "string") return bad(ERROR_CODES.badRequest);
    if (raw.params !== undefined && !plain(raw.params)) return bad(ERROR_CODES.badParams);
    return { kind: "uni", uni: 1, id, ns: raw.ns, method: raw.method, params: (raw.params ?? {}) as Record<string, unknown> };
  }
  if ("pfr" in raw) {
    if (raw.pfr !== 1) return bad(ERROR_CODES.badVersion);
    if (id === null || !hasOnly(raw, PFR_KEYS) || raw.channel !== "vault" || typeof raw.method !== "string" || raw.method.length > 16) return bad(ERROR_CODES.badRequest);
    if (typeof raw.path !== "string" || !raw.path.startsWith("/") || raw.path.length > LIMITS.maxPath) return bad(ERROR_CODES.badRequest);
    if (!plain(raw.headers) || Object.keys(raw.headers).length > LIMITS.maxHeaders || !Object.values(raw.headers).every((v) => typeof v === "string")) return bad(ERROR_CODES.badRequest);
    if (raw.body !== null && (typeof raw.body !== "string" || raw.body.length > LIMITS.maxFetchBody)) return bad(ERROR_CODES.badRequest);
    let body = raw.body as string | null;
    if (isBuffer) {
      try { body = new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(pfrBytes as ArrayBuffer)); } catch { return bad(ERROR_CODES.badRequest); }
    }
    return { kind: "pfr", pfr: 1, channel: "vault", id, method: raw.method, path: raw.path, headers: raw.headers as Record<string, string>, body };
  }
  return bad(ERROR_CODES.badRequest);
}

/** The calls a person's tap in the frame pays for (the kit's FIRST lane, but for posts and layout): they may go past a
 *  spent request bucket, on LIMITS.maxTapRequests of their own. */
export const TAP_CALLS = new Set(["app.openLink", "app.follow", "app.save", "app.pick", "app.open", "voice.record", "services.answer", "services.trust", "services.secret", "services.forgetSecret"]);

/** Sliding-window limiter: at most `max` hits per `windowMs`. */
export class RateLimiter {
  private hits: number[] = [];
  private max: number;
  private windowMs: number;
  constructor(max: number = LIMITS.maxRequests, windowMs: number = LIMITS.rateWindowMs) { this.max = max; this.windowMs = windowMs; }
  /** Charge `cost` tokens (default 1); false when that would pass `max` in the window. */
  take(now: number, cost = 1): boolean {
    this.hits = this.hits.filter((t) => now - t < this.windowMs);
    if (this.hits.length + cost > this.max) return false;
    for (let i = 0; i < cost; i++) this.hits.push(now);
    return true;
  }
}

/**
 * Anything a reader cannot see: Unicode categories Cc (controls), Cf (format: bidi, zero-width, the tag
 * block U+E0000-E007F, ...), Co (private use), Cn (unassigned) and Cs (lone surrogates), every
 * Default_Ignorable_Code_Point (variation selectors, Mongolian and Khmer invisibles, the Hangul fillers,
 * ZWJ and VS16 ...), and the braille blank, which is a symbol and not ignorable.
 */
const INVISIBLE = /(?![\n\t])[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Default_Ignorable_Code_Point}\u2800]/gu;

/** Remove every invisible code point except \n and \t. ZWJ and VS16 go too: combined emoji degrade to their parts. */
export const stripHidden = (s: string): string => s.replace(INVISIBLE, "");
/** True when `s` holds anything stripHidden would remove (or a Unicode line separator). */
export const hasHidden = (s: string) => stripHidden(s) !== s || /[\u2028\u2029]/.test(s);

/**
 * The one text transform for anything the host shows and then inserts: CRLF, CR, U+2028/2029 and NEL
 * become \n, invisible characters are stripped (see `stripHidden`), and a run of whitespace-only lines
 * (any Unicode space) collapses to one blank line, so nothing can be pushed out of view.
 */
export function cleanText(s: string): string {
  return stripHidden(s.replace(/\r\n?|[\u2028\u2029\u0085]/g, "\n")).replace(/\n(?:[^\S\n]*\n){2,}/g, "\n\n");
}
/** Number of lines in cleaned text. */
export const lineCount = (s: string) => s.split("\n").length;

/** Notes at `Areas/Foo.md` and `Areas/Foo` are the same note (also recognizes yaml, yml, json, csv, txt, html, tsx, jsx). */
export const stripExt = stripKnownExt;
/** The path an approval's or a grant's hash is taken over (approvals.ts asksHash, grant.ts grantKey): the 0.9.0 strip,
 *  never widened, or every approval signed for a note ending in another extension would stop matching (T-625). */
export const stripHashExt = (path: string) => path.replace(/\.(md|html|tsx|jsx)$/i, "");

/**
 * A folder prefix that ends in `/`, with plain segments only: no `..`, `.`,
 * empty segments, backslashes, control characters or encoded separators/dots.
 */
export function safePrefix(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length < 2 || raw.length > 300 || !raw.endsWith("/")) return null;
  if (/[\u0000-\u001f\\]/.test(raw) || raw.startsWith("/") || /%/.test(raw)) return null;
  const segments = raw.slice(0, -1).split("/");
  return segments.some((s) => s === ".." || s === "." || s === "") ? null : raw;
}

/** The one settings record an applet keeps its choices in (docs/WRITE-AN-APPLET.md "Its settings", T-568 / T-625):
 *  `Parachute/Settings/<Name>` (or legacy alias `Settings/<Name>`), one plain name and no folder. */
export const settingsRecord = settingsRecordPath;
/** A rule's path is a folder (ends in /; "" is the whole vault, for the path checks), or else one record. */
export const isFolder = (prefix: string) => prefix === "" || prefix.endsWith("/");
/** Is the folder `prefix` one of the folder rules `granted`, or inside one? (A record rule holds no folder.) */
export const folderWithin = (granted: readonly string[], prefix: string) => granted.some((g) => isFolder(g) && prefix.startsWith(g));

/** Is `path` (extension ignored) strictly inside one of the folder `prefixes`, or the record one of them names? */
export function inScope(prefixes: readonly string[], path: string | null | undefined): boolean {
  if (typeof path !== "string" || !path || /[\u0000-\u001f\\]/.test(path)) return false;
  const p = stripExt(path);
  if (p.split("/").some((s) => s === ".." || s === "." || s === "")) return false;
  return prefixes.some((x) => (isFolder(x) ? p.startsWith(x) && p.length > x.length : p === x));
}
