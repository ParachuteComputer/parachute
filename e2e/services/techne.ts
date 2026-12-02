// A stand-in for Techne's AppView, for the Techne applet tests (docs/design/TECHNE.md): on loopback, with the real
// methods' shapes (social.scenius.getProfile, pub.techne.draft.query.listRecords, social.scenius.createCirclePost,
// social.scenius.offerConnection, as Techne's MCP describes them, 11-23) and made-up people and posts.
//
// It is the PDS and the AppView in one, as a program meets them (techne.computer/docs/program-sign-in.html, read 12-01):
//   POST /oauth/program/challenge   {client_id, key, scope?} -> {challenge, htu, expires_in, kind 27237, host, purpose}
//   POST /oauth/program/token       DPoP header + {challenge, proof}: 400 use_dpop_nonce first, then the token, bound
//                                   to the DPoP key the proof names (jkt). 403 unless the key is on an account with
//                                   "Programs can sign in with this key" on.
//   /xrpc/<method>                  Authorization: DPoP <token> + a DPoP proof (ath, nonce). A platform method needs
//                                   `atproto-proxy` naming this AppView and its `rpc:<method>` in the token's scope.
// A NIP-98 request (kind 27235) is refused, as the real door refuses it. Every request is recorded.
import { createServer } from "node:http";
import { createHash, randomBytes, webcrypto } from "node:crypto";
import { verifyEvent } from "nostr-tools/pure";
import type { Event } from "nostr-tools/pure";
import { listen, read } from "./servers";

export type Account = { did: string; handle: string; displayName: string; bio: string; programs: boolean };
/** `pubkey`: the key whose token the request carried, when everything checked. `scope`: that token's. */
export type TechneSeen = { method: string; nsid: string; pubkey: string | null; error: string | null; body: string; scope?: string };
type Jwk = { kty: string; crv: string; x: string; y: string };
const b64u = (b: Buffer | string) => Buffer.from(b).toString("base64url");
const thumb = (j: Jwk) => b64u(createHash("sha256").update(`{"crv":"${j.crv}","kty":"${j.kty}","x":"${j.x}","y":"${j.y}"}`).digest());
/** The scope of one platform method, as an app asks for it. */
export const rpcScope = (nsid: string, did: string) => `rpc:${nsid}?aud=${did}%23atproto_appview`;
type Post = { uri: string; cid: string; author: string; collection: string; value: Record<string, unknown>; time: string; collective?: string };

/** What the app's client metadata asks for: every method the shell may call for an applet (src/applet/techne.ts
 *  METHODS; programSignIn.test.ts holds the two lists together), as Parachute's own hosted metadata must. A scope outside it is refused at the challenge. */
export const METHODS = ["social.scenius.getProfile", "pub.techne.draft.query.listRecords", "pub.techne.draft.query.getRecords", "pub.techne.draft.query.countRecords",
  "social.scenius.listCirclePosts", "social.scenius.getCircleThread", "social.scenius.listCircleProfiles", "social.scenius.createCirclePost", "social.scenius.deleteCirclePost", "social.scenius.offerConnection"];
/** The circles' space, as Parachute's metadata registers it: a token reaches a circle only with it (Techne's private
 *  spaces doc: an OAuth grant that names no `space:` scope reaches no space). The door takes scope words only as
 *  listed, as the real one did on staging (12-01). */
export const CIRCLE_SPACE = "space:pub.techne.draft.space.circle?authority=*";
const CIRCLE_METHODS = ["social.scenius.listCirclePosts", "social.scenius.getCircleThread", "social.scenius.listCircleProfiles", "social.scenius.createCirclePost", "social.scenius.deleteCirclePost"];

/** `circle`: the collective the made-up posts are in (listCirclePosts answers them there). */
export async function startTechne(accounts: Record<string, Account>, o: { circle?: string } = {}) {
  const seen: TechneSeen[] = [];
  /** Every proof that got a token. */
  const proofs: Event[] = [];
  const challenges = new Map<string, { key: string; scope: string; at: number }>();
  const tokens = new Map<string, { key: string; jkt: string; scope: string; until: number }>();
  const jtis = new Set<string>();
  // the DPoP nonce a proof must carry; `rotate` moves on to a new one, as a real server does from time to time
  let nonce = randomBytes(12).toString("base64url");
  let did = "";
  const clientId = () => `${origin}/client-metadata.json`;
  /** What the app's metadata asks for: sign-in, and each platform method the app may call. */
  const appScope = () => ["atproto", ...METHODS.map((m) => rpcScope(m, did)), CIRCLE_SPACE].join(" ");
  /** A DPoP proof (RFC 9449): an ES256 JWT carrying its own key, for this method and URL, used once, with our nonce. */
  const checkDpop = async (h: string | string[] | undefined, htm: string, htu: string): Promise<{ ok: true; jkt: string; ath?: string } | { ok: false; error: string }> => {
    if (typeof h !== "string") return { ok: false, error: "no DPoP proof" };
    try {
      const [a, b, c] = h.split(".");
      const head = JSON.parse(Buffer.from(a, "base64url").toString()) as { typ?: string; alg?: string; jwk?: Jwk };
      const claims = JSON.parse(Buffer.from(b, "base64url").toString()) as { htm?: string; htu?: string; iat?: number; jti?: string; nonce?: string; ath?: string };
      if (head.typ !== "dpop+jwt" || head.alg !== "ES256" || !head.jwk) return { ok: false, error: "not a DPoP proof" };
      const key = await webcrypto.subtle.importKey("jwk", head.jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
      if (!(await webcrypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, Buffer.from(c, "base64url"), Buffer.from(`${a}.${b}`)))) return { ok: false, error: "the DPoP proof's signature doesn't check" };
      if (claims.htm !== htm || claims.htu !== htu) return { ok: false, error: `the DPoP proof is for ${claims.htm} ${claims.htu}` };
      if (typeof claims.iat !== "number" || Math.abs(claims.iat - Date.now() / 1000) > 60) return { ok: false, error: "the DPoP proof is old" };
      if (typeof claims.jti !== "string" || jtis.has(claims.jti)) return { ok: false, error: "the DPoP proof was used before" };
      if (claims.nonce !== nonce) return { ok: false, error: "use_dpop_nonce" };
      jtis.add(claims.jti);
      return { ok: true, jkt: thumb(head.jwk), ath: claims.ath };
    } catch { return { ok: false, error: "the DPoP proof can't be read" }; }
  };
  const posts: Post[] = [];
  const connections: { from: string; subject: string }[] = [];
  let origin = "", n = 0;
  const cid = () => `bafyrei${randomBytes(20).toString("hex").slice(0, 40)}`;
  const tid = () => `3m${(Date.now() + n++).toString(36)}`;
  // made up: two earlier posts of each account's, so "recent posts" has something to show
  for (const a of Object.values(accounts))
    for (const [i, text] of ["Seed swap at the library on Saturday. Bring what you saved.", "The bike co-op needs two more volunteers for Thursday."].entries())
      posts.push({ uri: `at://${a.did}/pub.techne.draft.post/${tid()}`, cid: cid(), author: a.did, collection: "pub.techne.draft.post", value: { $type: "pub.techne.draft.post", text, createdAt: new Date(Date.now() - (i + 1) * 3_600_000).toISOString() }, time: new Date(Date.now() - (i + 1) * 3_600_000).toISOString(), ...(o.circle ? { collective: o.circle } : {}) });

  const server = createServer(async (req, res) => {
    // the test signer runs in the browser: answer CORS, with the DPoP headers
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("access-control-allow-headers", "authorization, content-type, accept, dpop, atproto-proxy");
    res.setHeader("access-control-expose-headers", "dpop-nonce, www-authenticate");
    res.setHeader("access-control-allow-methods", "GET, POST");
    if (req.method === "OPTIONS") { res.writeHead(204).end(); return; }
    const body = await read(req);
    const url = `${origin}${req.url}`;
    const u = new URL(url);
    const nsid = u.pathname.startsWith("/xrpc/") ? u.pathname.slice(6) : u.pathname;
    const json = (status: number, x: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(x));
    // not a hub: the shell asks before its first signed request (docs/design/SERVICES.md "Hubs are not services")
    if (u.pathname.startsWith("/.well-known/")) { res.writeHead(404).end(); return; }
    const oauth = (status: number, error: string, error_description = "", headers: Record<string, string> = {}) => res.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify({ error, error_description }));
    const input = (() => { try { return JSON.parse(body.toString("utf8") || "{}") as Record<string, unknown>; } catch { return null; } })();
    const htu = `${origin}${u.pathname}`;
    if (u.pathname === "/client-metadata.json") { json(200, { client_id: clientId(), client_name: "Parachute (test)", scope: appScope(), dpop_bound_access_tokens: true }); return; }
    if (u.pathname === "/oauth/program/challenge") {
      seen.push({ method: req.method ?? "", nsid, pubkey: null, error: null, body: body.toString("utf8") });
      if (typeof input?.client_id !== "string" || typeof input.key !== "string" || !/^[0-9a-f]{64}$/.test(input.key)) { oauth(400, "invalid_request", "client_id and key (64 hex characters)"); return; }
      if (input.client_id !== clientId()) { oauth(400, "invalid_client", "its metadata can't be fetched"); return; }
      const scope = typeof input.scope === "string" ? input.scope : appScope();
      if (scope.split(" ").some((x) => !appScope().split(" ").includes(x))) { oauth(400, "invalid_scope", "a scope the app's metadata doesn't have"); return; }
      const c = randomBytes(24).toString("base64url");
      challenges.set(c, { key: input.key, scope, at: Date.now() });
      json(200, { challenge: c, htu: `${origin}/oauth/program/token`, expires_in: 300, kind: 27237, host: new URL(origin).host, purpose: "program" });
      return;
    }
    const dpop = await checkDpop(req.headers.dpop, req.method ?? "", htu);
    if (u.pathname === "/oauth/program/token") {
      const proof = input?.proof as Event | undefined;
      const note = (error: string | null) => seen.push({ method: "POST", nsid, pubkey: proof?.pubkey ?? null, error, body: body.toString("utf8") });
      if (!dpop.ok) { note(dpop.error); if (dpop.error === "use_dpop_nonce") oauth(400, "use_dpop_nonce", "send it again with the nonce", { "dpop-nonce": nonce }); else oauth(401, "invalid_dpop_proof", dpop.error); return; }
      if (typeof input?.challenge !== "string") { note("no challenge"); oauth(400, "invalid_request", "challenge is missing"); return; }
      const ch = challenges.get(input.challenge);
      // any answer from here on spends the challenge
      challenges.delete(input.challenge);
      const once = (n: string) => { const t = proof?.tags?.filter((x) => x[0] === n) ?? []; return t.length === 1 ? t[0][1] : undefined; };
      const bad = !ch || Date.now() - ch.at > 300_000 ? "the challenge is unknown, used or old"
        : !proof || proof.kind !== 27237 ? "wrong kind (a NIP-98 event is refused)"
        : !verifyEvent(proof) ? "bad signature"
        : proof.pubkey !== ch.key ? "signed by another key"
        : proof.content !== "" ? "content"
        : Math.abs(proof.created_at - Date.now() / 1000) > 60 ? "created_at off by more than 60 seconds"
        : once("u") !== htu || once("method") !== "POST" || once("challenge") !== input.challenge || once("client_id") !== clientId() || once("host") !== new URL(origin).host || once("purpose") !== "program" ? "a tag missing, twice or wrong"
        : once("jkt") !== dpop.jkt ? "jkt is not your DPoP key's" : null;
      if (bad) { note(bad); oauth(400, "invalid_grant", bad); return; }
      const acct = accounts[proof!.pubkey];
      if (!acct || !acct.programs) { note(acct ? "programs can't sign in with this key" : "no account has this key"); oauth(403, "access_denied", "the key isn't on an account here, or programs can't sign in with it"); return; }
      const token = randomBytes(32).toString("base64url");
      tokens.set(token, { key: proof!.pubkey, jkt: dpop.jkt, scope: ch!.scope, until: Date.now() + 3_600_000 });
      note(null);
      proofs.push(proof!);
      json(200, { access_token: token, token_type: "DPoP", expires_in: 3600, scope: ch!.scope, sub: acct.did });
      return;
    }
    // a platform or PDS call: the program's token, bound to its DPoP key
    const auth = req.headers.authorization ?? "";
    const t = auth.startsWith("DPoP ") ? tokens.get(auth.slice(5)) : undefined;
    const proxied = req.headers["atproto-proxy"] === `${did}#atproto_appview`;
    const own = nsid.startsWith("com.atproto.");
    let error: string | null = null, status = 401;
    if (auth.startsWith("Nostr ")) error = "a NIP-98 request is refused: sign in as a program";
    else if (!t) error = "no token";
    else if (!dpop.ok) error = dpop.error;
    else if (dpop.jkt !== t.jkt) error = "the token is bound to another DPoP key";
    else if (dpop.ath !== b64u(createHash("sha256").update(auth.slice(5)).digest())) error = "the DPoP proof is for another token";
    else if (t.until < Date.now()) error = "the token ran out";
    // within a minute of the switch going off, the token stops (here: at once)
    else if (!accounts[t.key]?.programs) error = "programs can't sign in with this key";
    else if (!own && !proxied) { error = "a platform method goes through atproto-proxy"; status = 400; }
    else if (!own && !t.scope.split(" ").includes(rpcScope(nsid, did))) { error = `the token's scope doesn't have ${nsid}`; status = 403; }
    else if (CIRCLE_METHODS.includes(nsid) && !t.scope.split(" ").includes(CIRCLE_SPACE)) { error = "the token reaches no circle (no space: scope)"; status = 403; }
    const who = !error && t ? accounts[t.key] : undefined;
    seen.push({ method: req.method ?? "", nsid, pubkey: who && t ? t.key : null, error, body: body.toString("utf8"), ...(t ? { scope: t.scope } : {}) });
    if (error) { res.writeHead(status, { "content-type": "application/json", ...(error === "use_dpop_nonce" ? { "dpop-nonce": nonce, "www-authenticate": 'DPoP error="use_dpop_nonce"' } : {}) }).end(JSON.stringify({ error: status === 403 ? "InsufficientScope" : status === 400 ? "InvalidRequest" : error === "use_dpop_nonce" ? "use_dpop_nonce" : "AuthenticationRequired", message: error })); return; }
    const me = who!;
    const want = (m: string) => { if (req.method !== m) { json(400, { error: "InvalidRequest", message: `${nsid} is a ${m}` }); return false; } return true; };
    switch (nsid) {
      case "com.atproto.server.getSession":
        if (want("GET")) json(200, { did: me.did, handle: me.handle });
        return;
      case "social.scenius.getProfile": {
        if (!want("GET")) return;
        const a = Object.values(accounts).find((x) => x.did === u.searchParams.get("did"));
        if (!a) { json(404, { error: "NotFound" }); return; }
        json(200, { did: a.did, handle: a.handle, kind: "person", displayName: a.displayName, bio: a.bio, publicContacts: [] });
        return;
      }
      case "pub.techne.draft.query.listRecords": {
        if (!want("GET")) return;
        let q: { where?: { all?: Record<string, { is?: string }>[] } };
        try { q = JSON.parse(u.searchParams.get("query") ?? ""); } catch { json(400, { error: "InvalidRequest", message: "query is a pub.techne.draft.query as JSON" }); return; }
        const leaves = q.where?.all ?? [];
        const type = leaves.find((l) => l.type)?.type?.is, author = leaves.find((l) => l.author)?.author?.is;
        const limit = Math.min(Number(u.searchParams.get("limit") ?? 50) || 50, 100);
        const records = posts.filter((p) => (!type || p.collection === type) && (!author || p.author === (author === "$viewer" ? me.did : author)))
          .sort((a, b) => b.time.localeCompare(a.time) || a.uri.localeCompare(b.uri)).slice(0, limit);
        json(200, { records });
        return;
      }
      case "social.scenius.createCirclePost": {
        if (!want("POST")) return;
        const post = input?.post as { text?: unknown; createdAt?: unknown } | undefined;
        if (typeof input?.collective !== "string" || !input.collective.startsWith("did:") || !post || typeof post.text !== "string" || !post.text.trim() || typeof post.createdAt !== "string") {
          json(400, { error: "InvalidRequest", message: "collective (a DID) and post {text, createdAt}" }); return;
        }
        const p: Post = { uri: `at://${me.did}/pub.techne.draft.post/${tid()}`, cid: cid(), author: me.did, collection: "pub.techne.draft.post", value: { $type: "pub.techne.draft.post", text: post.text, createdAt: post.createdAt }, time: new Date().toISOString(), collective: input.collective };
        posts.push(p);
        json(200, { uri: p.uri, cid: p.cid });
        return;
      }
      case "social.scenius.listCirclePosts": {
        if (!want("GET")) return;
        const c = u.searchParams.get("collective");
        if (!c) { json(400, { error: "InvalidRequest", message: "collective" }); return; }
        // the lexicon's shape (social.scenius.listCirclePosts, read 12-02): `records`, each with its space
        // as staging answered it (12-02): the same author and rkey as the create's uri, under another collection
        // (coop.lexicon.post here, pub.techne.draft.post there), so a post is matched by author and rkey, never by uri
        json(200, { records: posts.filter((p) => p.collective === c).map((p) => ({ uri: p.uri.replace("/pub.techne.draft.post/", "/coop.lexicon.post/"), cid: p.cid, author: p.author, spaceUri: `at://${p.author}/pub.techne.draft.space.circle/${c}`, record: p.value })) });
        return;
      }
      case "social.scenius.deleteCirclePost": {
        if (!want("POST")) return;
        if (typeof input?.collective !== "string" || typeof input.rkey !== "string") { json(400, { error: "InvalidRequest", message: "collective and rkey" }); return; }
        const i = posts.findIndex((p) => p.author === me.did && p.collective === input.collective && p.uri.endsWith(`/${input.rkey}`));
        if (i >= 0) posts.splice(i, 1);
        json(200, { deleted: i >= 0 });
        return;
      }
      case "social.scenius.offerConnection": {
        if (!want("POST")) return;
        if (typeof input?.subject !== "string") { json(400, { error: "InvalidRequest" }); return; }
        connections.push({ from: me.did, subject: input.subject });
        json(200, { uri: `at://${me.did}/pub.techne.draft.connection/${tid()}`, cid: cid() });
        return;
      }
      default:
        json(501, { error: "MethodNotImplemented" });
    }
  });
  const port = await listen(server);
  origin = `http://127.0.0.1:${port}`;
  did = `did:web:127.0.0.1%3A${port}`;
  return { origin, did, clientId: clientId(), seen, proofs, posts, connections, rotate: () => { nonce = randomBytes(12).toString("base64url"); },
    /** Every token ends now, as after its hour. */
    endTokens: () => tokens.clear(), close: () => new Promise<void>((r) => server.close(() => r())) };
}
