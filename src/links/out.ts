// Links out of the vault (T-1527): which a tap may open, and as what. Pure; shared by the kit's Link (an applet's frame)
// and anything else that draws a link out.
//
// Opened: an http, https or mailto address as written (the shell's own check, src-tauri/src/files.rs `checked_link`,
// is the same three), and a canonical Matrix URI (Matrix spec 1.2, `matrix:r/…`, `matrix:u/…`, `matrix:roomid/…[/e/…]`)
// turned into its https://matrix.to/#/… page: a raw `matrix:` never reaches the system. Anything else (`mid:`, `file:`,
// `javascript:`, `data:`, `smb:`, a malformed `matrix:`) opens nothing: it is drawn as its words.

/** No control character, space or DEL anywhere (a smuggled newline or tab is no address). */
const CLEAN = /^[^\u0000-\u0020\u007f]+$/;
/** Nothing invisible either (a bidi override, a zero-width space): applet/contract.ts `hasHidden`'s set. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Default_Ignorable_Code_Point}\u2800\u2028\u2029]/u;
const MAX = 2000;

/** An http, https or mailto address the shell will open: the same rule as applet/files.ts `linkOk` (out.test.ts holds
 *  the two to the same answers), so a link drawn is one a tap opens. */
function webOk(url: string): boolean {
  if (!/^(https?:\/\/|mailto:)/i.test(url)) return false;
  try {
    const u = new URL(url);
    return u.protocol === "mailto:" || ((u.protocol === "http:" || u.protocol === "https:") && !!u.hostname);
  } catch { return false; }
}

/** A server name: a DNS name or IPv4 address, or an IPv6 literal, with an optional port. */
const SERVER = /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*|\[[0-9A-Fa-f:.]{2,45}\])(?::[0-9]{1,5})?$/;
/** A room alias's or user's localpart (the spec's historical set, less `/`), and an opaque room or event id. */
const LOCAL = /^[A-Za-z0-9._=+-]{1,255}$/;
const OPAQUE = /^[A-Za-z0-9._=+-]{1,255}$/;
/** An event id: room versions 1 and 2 `opaque:server`, 3 standard base64 (`+`, `/`), 4 on URL-safe base64. */
const EVENT = /^[A-Za-z0-9._=+\/-]{1,255}$/;
const SIGIL = { r: "#", u: "@", roomid: "!" } as const;

const decode = (s: string): string | null => { try { return decodeURIComponent(s); } catch { return null; } };
/** `local:server`, each part checked; `serverOptional` for a room id (room version 12 has none). */
function idOk(id: string, local: RegExp, serverOptional: boolean): boolean {
  const colon = id.indexOf(":");
  if (colon < 0) return serverOptional && local.test(id);
  return local.test(id.slice(0, colon)) && SERVER.test(id.slice(colon + 1));
}

/** A Matrix URI's matrix.to page, or null when it isn't a canonical one. The identifiers are percent-encoded whole
 *  (sigil included), as the spec writes matrix.to links; only `via` servers are kept from the query. */
export function matrixTo(raw: string): string | null {
  if (typeof raw !== "string" || raw.length > MAX || !CLEAN.test(raw) || HIDDEN.test(raw) || raw.includes("..") || raw.includes("#")) return null;
  const m = /^matrix:([^?]*)(?:\?(.*))?$/i.exec(raw);
  if (!m) return null;
  const parts = m[1].split("/");
  const kind = parts[0] as keyof typeof SIGIL;
  if (!Object.hasOwn(SIGIL, kind) || (parts.length !== 2 && parts.length !== 4)) return null;
  const id = decode(parts[1]);
  if (!id || !idOk(id, kind === "roomid" ? OPAQUE : LOCAL, kind === "roomid")) return null;
  let path = encodeURIComponent(`${SIGIL[kind]}${id}`);
  if (parts.length === 4) {
    // an event, only in a room: written without its `$` (the spec), with one tolerated
    if (kind === "u" || parts[2] !== "e") return null;
    const ev = decode(parts[3])?.replace(/^\$/, "");
    if (!ev || ev.includes("..") || !idOk(ev, EVENT, true)) return null;
    path += `/${encodeURIComponent(`$${ev}`)}`;
  }
  const via: string[] = [];
  for (const kv of m[2] ? m[2].split("&") : []) {
    const eq = kv.indexOf("=");
    const k = eq < 0 ? kv : kv.slice(0, eq), v = decode(eq < 0 ? "" : kv.slice(eq + 1));
    if (v === null) return null;
    if (k === "via") { if (!SERVER.test(v)) return null; via.push(`via=${encodeURIComponent(v)}`); }
  }
  return `https://matrix.to/#/${path}${via.length ? `?${via.join("&")}` : ""}`;
}

/** What a tap on a link out opens, or null when it opens nothing (drawn as its words). */
export function openableOut(raw: string): string | null {
  if (typeof raw !== "string" || !raw || raw.length > MAX || !CLEAN.test(raw) || HIDDEN.test(raw)) return null;
  if (webOk(raw)) return raw;
  if (/^matrix:/i.test(raw)) return matrixTo(raw);
  return null;
}
