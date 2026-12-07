// Techne in applets (docs/design/TECHNE.md): an applet acts on Techne as the person, with the key the app holds, one
// permission at a time. It names Techne in `fields.techne` ({at, can}); the shell signs in to the person's Techne
// account for it with their key (Techne's program sign-in, services/programSignIn.ts: a challenge the key signs, for a
// token held to that capability's methods) and makes each call; the applet never sees the key or a token.
// `read` is granted on the card; each write capability is asked the first time it is used, and the person's yes is a
// signed approval naming exactly that capability (techneGrants.ts). Every method belongs to one capability in the table
// below, in the shell: a method that isn't in it is never signed, for any applet. Pure.
import { normalUrl, type HttpService } from "./services.ts";
import { hasHidden, hasOnly, plain } from "./contract.ts";

export const TECHNE_CAPS = ["read", "post", "follow"] as const;
export type TechneCap = (typeof TECHNE_CAPS)[number];
/** Granted on the card (Allow). Every other capability is a write, asked the first time. */
export const CARD_CAPS: readonly TechneCap[] = ["read"];
export const isWrite = (c: TechneCap) => !CARD_CAPS.includes(c);

/** A circle the applet works in: its collective's DID (enforced) and the applet's name for it (shown quoted, as its
 *  own word, like a room's). The person ticks which of them it may use, on its card. */
export type Circle = { id: string; name: string };
export type Techne = { at: string; can: TechneCap[]; circles?: Circle[] };
/** A collective's DID: did:plc (24 base32) or did:web. */
export const CIRCLE_DID = /^did:(?:plc:[a-z2-7]{24}|web:[a-z0-9.-]{1,253}(?:%3A[0-9]{1,5})?)$/;
export const MAX_CIRCLES = 8;

/** Each method the shell may sign for an applet, the capability it needs, and how it is called (an atproto query is a
 *  GET, a procedure a POST). Shapes are the AppView's lexicons (Techne MCP describe_method, 11-23 and 12-01). `circle`:
 *  it names one circle (`collective`), and goes only for a circle the person ticked, on a token that reaches circles. */
export const METHODS: Readonly<Record<string, { cap: TechneCap; http: "GET" | "POST"; circle?: true }>> = Object.freeze({
  "social.scenius.getProfile": { cap: "read", http: "GET" },
  "pub.techne.draft.query.listRecords": { cap: "read", http: "GET" },
  "pub.techne.draft.query.getRecords": { cap: "read", http: "GET" },
  "pub.techne.draft.query.countRecords": { cap: "read", http: "GET" },
  "social.scenius.listCirclePosts": { cap: "read", http: "GET", circle: true },
  "social.scenius.getCircleThread": { cap: "read", http: "GET", circle: true },
  "social.scenius.listCircleProfiles": { cap: "read", http: "GET", circle: true },
  "social.scenius.createCirclePost": { cap: "post", http: "POST", circle: true },
  // Techne deletes any of the person's posts here, not only this applet's (no session-held delete upstream, 12-01): the
  // shell (Rust) lets it go only for a post this applet made, with this key
  "social.scenius.deleteCirclePost": { cap: "post", http: "POST", circle: true },
  "social.scenius.offerConnection": { cap: "follow", http: "POST" },
});
/** The one `space:` word a token that reaches circles asks for (src-tauri/src/program.rs CIRCLE_SPACE): every circle,
 *  as Techne's program door takes scope words only as the client metadata lists them. The shell holds it to the circles
 *  ticked. */
export const CIRCLE_SPACE = "space:pub.techne.draft.space.circle?authority=*";
/** Who the shell signs in as (`techne.me()`): the shell's own call to the PDS, not the applet's. */
export const WHO_AM_I = "com.atproto.server.getSession";

/** Techne's own hosts: never an applet's plain service (it would get every call signed, past the capabilities). */
export const TECHNE_HOSTS = ["techne.computer", "techne.town", "pds.techne.town", "auth.pds.techne.town", "beacon-staging.gitcoin.co"];

const fail = (error: string) => ({ ok: false as const, error });

/** `fields.techne`: absent is none; anything wrong refuses it whole (the applet opens and reaches nothing on Techne).
 *  `isHub`: is this origin a Parachute hub (never Techne). */
export function parseTechne(raw: unknown, isHub: (origin: string) => boolean = () => false): { ok: true; techne: Techne | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, techne: null };
  if (!plain(raw) || !hasOnly(raw, ["at", "can", "circles"])) return fail("techne is {at, can, circles?}");
  const u = normalUrl(raw.at, ["https", "http"], false);
  if (!u.ok) return fail(`techne.at: ${u.error}`);
  if (u.value.pathname !== "/") return fail("techne.at is the AppView's origin, with no path");
  if (isHub(u.value.origin)) return fail("techne.at is a Parachute hub, not Techne");
  const can = raw.can;
  if (!Array.isArray(can) || !can.length || can.length > TECHNE_CAPS.length || new Set(can).size !== can.length
    || can.some((c) => typeof c !== "string" || hasHidden(c) || !(TECHNE_CAPS as readonly string[]).includes(c)))
    return fail(`techne.can is a list of ${TECHNE_CAPS.join(", ")}, each once`);
  let circles: Circle[] | undefined;
  if (raw.circles !== undefined) {
    const cs = raw.circles;
    if (!Array.isArray(cs) || !cs.length || cs.length > MAX_CIRCLES) return fail(`techne.circles is a list of 1 to ${MAX_CIRCLES} circles`);
    circles = [];
    for (const c of cs) {
      if (!plain(c) || !hasOnly(c, ["id", "name"]) || typeof c.id !== "string" || !CIRCLE_DID.test(c.id) || typeof c.name !== "string" || !c.name.trim() || c.name.length > 60 || hasHidden(c.name))
        return fail("each of techne.circles is {id: a collective's DID, name: a short name}");
      if (circles.some((x) => x.id === c.id)) return fail("techne.circles names a circle twice");
      circles.push({ id: c.id, name: c.name.trim() });
    }
    if (!can.some((c) => c === "read" || c === "post")) return fail("techne.circles goes with read or post");
  }
  return { ok: true, techne: { at: `${u.value.origin}/`, can: TECHNE_CAPS.filter((c) => can.includes(c)), ...(circles ? { circles } : {}) } };
}

/** Is `origin` Techne for this applet (its own `at`, or one of Techne's hosts)? A service there is refused. */
export function isTechneOrigin(origin: string, t: Techne | null): boolean {
  try {
    const u = new URL(origin);
    const host = u.hostname.replace(/\.$/, "");
    return (t !== null && new URL(t.at).origin === u.origin) || TECHNE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  } catch { return false; }
}

export const techneHost = (t: Techne) => new URL(t.at).host;
/** "a", "a, or b", "a, b, or c"; "a and b", "a, b, and c": the card's lists. */
const list = (xs: readonly string[], word: "or" | "and") => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")}${word === "or" || xs.length > 2 ? "," : ""} ${word} ${xs[xs.length - 1]}`);

/** What each write capability is, in the card's words (after "Will ask you once before it can …"). */
const WRITE_WORDS: Record<Exclude<TechneCap, "read">, string> = { post: "post as you in the circles you tick (and delete what it posted)", follow: "follow people as you (anyone can see who you follow)" };
const ASK_WORDS: Record<Exclude<TechneCap, "read">, { title: string; body: string; line: string }> = {
  post: { title: "post as you on Techne", body: "In the circles you ticked at {host}, using your Techne account. It can delete only what it posted.", line: "Posts as you on Techne" },
  follow: { title: "follow people as you on Techne", body: "At {host}, using your Techne account. Anyone can see who you follow.", line: "Follows people as you on Techne" },
};

/** The card's lines: reading is stressed (it is as you, private circles too); the writes it may ask for, on one. */
export function techneLines(t: Techne): { text: string; stress: boolean }[] {
  const host = techneHost(t);
  const out: { text: string; stress: boolean }[] = [];
  if (t.can.includes("read")) out.push({ text: `Read what you see on Techne at ${host} as you (with your key)${t.circles ? ", and the circles you tick below" : ", no private circles"}`, stress: true });
  const writes = t.can.filter(isWrite) as Exclude<TechneCap, "read">[];
  if (writes.length) {
    const w = writes.map((c) => WRITE_WORDS[c]);
    out.push({ text: `Will ask you once before it can ${list(w, "or")} at ${host}`, stress: true });
  }
  return out;
}

/** The card's line when what it reads on Techne could leave through a server it also declares (services.ts). */
export const techneOutLine = (hosts: readonly string[]) => ({ text: `What it reads on Techne, the circles you tick too, could reach ${list(hosts, "and")}`, stress: true });

/** The card's face for Techne (face.ts): what it does there as the person, the writes it asks for first, and where
 *  what it reads could go. Each keeps its host, as every stressed line does. */
export function techneFace(t: Techne, outHosts: readonly string[]): { lead: string; rest: string; risky: boolean }[] {
  const host = techneHost(t);
  const out: { lead: string; rest: string; risky: boolean }[] = [];
  if (t.can.includes("read")) out.push({ lead: `As you on Techne at ${host}`, rest: ` (your key): reads what you see there${t.circles ? ", and the circles you tick" : ", no private circles"}.`, risky: true });
  const writes = t.can.filter(isWrite) as Exclude<TechneCap, "read">[];
  if (writes.length) {
    const w = writes.map((c) => WRITE_WORDS[c]);
    out.push({ lead: "Asks you first", rest: `, once, before it can ${list(w, "or")} at ${host}.`, risky: true });
  }
  if (t.can.includes("read") && outHosts.length) out.push({ lead: "What it reads on Techne can leave", rest: `: the circles you tick too, to ${list(outHosts, "and")}.`, risky: true });
  return out;
}

/** The shell's sheet the first time a write capability is used: what Allow grants, and that it lasts. */
export function askOf(name: string, t: Techne, cap: Exclude<TechneCap, "read">): { title: string; body: string; act: string } {
  const a = ASK_WORDS[cap];
  return { title: `«${name}» wants to ${a.title}`, body: `${a.body.replace("{host}", techneHost(t))} Once you allow it, it does this without asking again. Take it back any time in Settings → Applets.`, act: "Allow from now on" };
}
/** A held capability's line in Settings. */
export const heldLine = (cap: Exclude<TechneCap, "read">) => ASK_WORDS[cap].line;

/** Its part of the grant's key: only when declared, so every other key stays as it was. */
export const techneKeyPart = (t: Techne | null | undefined) => (t ? { at: t.at, can: [...t.can].sort(), ...(t.circles ? { circles: t.circles.map((c) => `${c.id} ${c.name}`).sort() } : {}) } : undefined);

/** Parachute as an app on Techne: its hosted client metadata (the `client_id` every sign-in names), one per Techne
 *  instance, since each lists that instance's AppView DID in its scopes (parachute.computer#200). */
export const PARACHUTE_CLIENT_ID = "https://parachute.computer/techne/client-metadata.json";
export const PARACHUTE_STAGING_CLIENT_ID = "https://parachute.computer/techne/staging/client-metadata.json";
/** A Techne instance as a program reaches it: its PDS, its AppView's DID (what `atproto-proxy` and each `rpc:` scope's
 *  `aud` name) and Parachute's client metadata for it. Known instances by their AppView's origin (`at`); read from each
 *  AppView's own DID document, 12-01: techne.computer is did:web, its staging (Lucian, 12-01) a did:plc on its own PLC
 *  (plc.beacon-staging.gitcoin.co). Any other `at` (a test's stand-in) is its own PDS, with a did:web of its host and
 *  its metadata beside it. */
export type Instance = { pds: string; did: string; client: string };
const INSTANCES: Readonly<Record<string, Instance>> = Object.freeze({
  "https://techne.computer/": { pds: "https://pds.techne.town/", did: "did:web:techne.computer", client: PARACHUTE_CLIENT_ID },
  "https://beacon-staging.gitcoin.co/": { pds: "https://pds.beacon-staging.gitcoin.co/", did: "did:plc:3kq2zbktb5riq7mof3noi5n7", client: PARACHUTE_STAGING_CLIENT_ID },
});
/** Where the person adds their key and turns on "Programs can sign in with this key", for the instances whose page is
 *  known (techne.computer/docs/program-sign-in.html, read 12-07: "their account page (auth.pds.techne.town/me), under
 *  Ways to sign in"). Null elsewhere: the step then names the page in words. */
const ACCOUNT_PAGES: Readonly<Record<string, string>> = Object.freeze({ "https://techne.computer/": "https://auth.pds.techne.town/me" });
export const accountPageOf = (t: Pick<Techne, "at">): string | null => ACCOUNT_PAGES[t.at] ?? null;
export const instanceOf = (t: Techne): Instance =>
  INSTANCES[t.at] ?? { pds: t.at, did: `did:web:${new URL(t.at).host.replace(":", "%3A")}`, client: `${t.at}client-metadata.json` };
/** What one token may do on Techne: sign in, and these methods on this instance's AppView; with `circles`, every circle
 *  (`CIRCLE_SPACE`), which the shell holds to the ones ticked. Techne holds the token to its methods, so the shell's own
 *  check (`checkCall`) is the first gate of two. */
export const scopeOf = (t: Techne, cap: TechneCap, circles = false) =>
  ["atproto", ...Object.entries(METHODS).filter(([, m]) => m.cap === cap && !!m.circle === circles).map(([nsid]) => `rpc:${nsid}?aud=${instanceOf(t).did}%23atproto_appview`), ...(circles ? [CIRCLE_SPACE] : [])].join(" ");

/** Techne as the broker reaches it: one service per capability the card names, each signed in as a program with its
 *  own token (asked for only when a call of that capability goes), and one for who am I, whose token can only say who
 *  it is (`atproto`: no platform method). A capability's circle methods are a service of their own, with the circles
 *  ticked (`picked`), only when some were: so the token that reads public posts reaches no circle. Their ids aren't
 *  ones an applet can name: the shell opens them on a broker of its own, and only the techne module calls them. */
export const TECHNE_ME_ID = "techne-me";
export const techneServiceId = (cap: TechneCap, circle = false) => `techne-${cap}${circle ? "-circles" : ""}`;
/** The service a method goes through. */
export const serviceOf = (nsid: string) => (Object.prototype.hasOwnProperty.call(METHODS, nsid) ? techneServiceId(METHODS[nsid].cap, !!METHODS[nsid].circle) : TECHNE_ME_ID);
export const techneServices = (t: Techne, picked: readonly string[] = []): HttpService[] => {
  const i = instanceOf(t);
  const service = (id: string, scope: string, circles?: readonly string[]): HttpService =>
    ({ id, kind: "http", url: `${i.pds}xrpc/`, auth: "program", program: { client: i.client, scope, proxy: `${i.did}#atproto_appview`, ...(circles ? { circles: [...circles] } : {}) } });
  const ticked = (t.circles ?? []).map((c) => c.id).filter((id) => picked.includes(id));
  const out = [service(TECHNE_ME_ID, "atproto")];
  for (const cap of t.can) {
    const has = (circle: boolean) => Object.values(METHODS).some((m) => m.cap === cap && !!m.circle === circle);
    if (has(false)) out.push(service(techneServiceId(cap), scopeOf(t, cap)));
    if (has(true) && ticked.length) out.push(service(techneServiceId(cap, true), scopeOf(t, cap, true), ticked));
  }
  return out;
};

/** The circle a circle method names: its params' `collective` for a GET, its input's for a POST. */
export const collectiveOf = (http: "GET" | "POST", params: Record<string, unknown>, input: unknown): unknown =>
  (http === "GET" ? params.collective : plain(input) ? input.collective : undefined);

const NSID = /^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+\.[a-zA-Z][a-zA-Z0-9]{0,62}$/;

export type Check =
  | { ok: true; cap: TechneCap; http: "GET" | "POST" }
  /** a write capability it declared and doesn't hold yet: the shell asks (after a tap) */
  | { ok: false; ask: Exclude<TechneCap, "read"> }
  | { ok: false; refused: string };

/** May this applet call `nsid` now? `held`: the write capabilities it holds (read is the card's). The one check. */
export function checkCall(t: Techne, held: ReadonlySet<TechneCap>, nsid: unknown): Check {
  if (typeof nsid !== "string" || !NSID.test(nsid)) return { ok: false, refused: "that isn't a method name" };
  const m = Object.prototype.hasOwnProperty.call(METHODS, nsid) ? METHODS[nsid] : undefined;
  if (!m) return { ok: false, refused: `${nsid} isn't a method Parachute signs for an applet` };
  if (!t.can.includes(m.cap)) return { ok: false, refused: `its card doesn't ask to ${m.cap === "read" ? "read" : WRITE_WORDS[m.cap as Exclude<TechneCap, "read">]} on Techne` };
  if (isWrite(m.cap) && !held.has(m.cap)) return { ok: false, ask: m.cap as Exclude<TechneCap, "read"> };
  return { ok: true, cap: m.cap, http: m.http };
}

/** A capability's signed approval sits beside the applet's own (approvals.ts): its record and its scope name it. Its
 *  record reads as a name in the home vault (`<record id>/Posting on Techne`), as Vault shows it. The scope also names
 *  the applet's own approval it was given under (its number, `n`): Revoke then Allow again makes a new one, so a write
 *  given before the Revoke doesn't come back with it. */
const CAP_NAMES: Record<TechneCap, string> = { read: "Reading on Techne", post: "Posting on Techne", follow: "Following on Techne" };
export const capRecord = (record: string, cap: TechneCap) => `${record}/${CAP_NAMES[cap]}`;
export const capScope = (scope: string, cap: TechneCap, under: number) => `techne:${cap}:${under}:${scope}`;
