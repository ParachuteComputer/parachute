// @vitest-environment node
// Techne's program sign-in against the stand-in PDS (e2e/services/techne.ts), over real HTTP on loopback: the same
// code the web build's test signer runs, with a made-up key. What must hold: the token is bound and scoped, a NIP-98
// event is never taken, and the person's switch ends it.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { startTechne, rpcScope, CIRCLE_SPACE, METHODS as APP_METHODS, type Account } from "../../e2e/services/techne";
const CIRCLE = "did:plc:garden2circle2aaaaaaaaaa";
import { METHODS, parseTechne, scopeOf, TECHNE_ME_ID, techneServices } from "../applet/techne";
import { makeDpopKey, programSession, programSignIn, ProgramRefused, type Fetch, type ProofTemplate, type SignedProof } from "./programSignIn";

const sk = generateSecretKey(), ME = getPublicKey(sk);
const stranger = generateSecretKey();
// made up
const maya: Account = { did: "did:plc:e2emaya", handle: "maya.techne.example", displayName: "Maya Example", bio: "Gardener.", programs: true };
const sign = (key = sk) => async (t: ProofTemplate) => finalizeEvent(t, key) as unknown as SignedProof;
const f: Fetch = (u, init) => fetch(u, init as RequestInit);

let ap: Awaited<ReturnType<typeof startTechne>>;
beforeAll(async () => { ap = await startTechne({ [ME]: maya }); });
afterAll(async () => { await ap.close(); });
const base = () => ({ pds: `${ap.origin}/`, clientId: ap.clientId, pubkey: ME, sign: sign(), fetch: f });
const read = () => `atproto ${rpcScope("social.scenius.getProfile", ap.did)}`;
const proxy = () => ({ "atproto-proxy": `${ap.did}#atproto_appview` });
const refused = async (p: Promise<unknown>) => { try { await p; } catch (e) { if (e instanceof ProgramRefused) return `${e.step} ${e.status} ${e.code}`; throw e; } return "signed in"; };

describe("program sign-in", () => {
  it("who am I has a token that can only say who it is, even for a card that only posts", async () => {
    const t = parseTechne({ at: `${ap.origin}/`, can: ["post"] });
    if (!t.ok || !t.techne) throw new Error("not parsed");
    const me = techneServices(t.techne).find((x) => x.id === TECHNE_ME_ID)!.program!;
    expect(me.scope).toBe("atproto");
    const s = programSession({ ...base(), clientId: me.client, scope: me.scope });
    expect(JSON.parse(await (await s.request("GET", `${ap.origin}/xrpc/com.atproto.server.getSession`, {})).text())).toMatchObject({ did: maya.did });
    const post = await s.request("POST", `${ap.origin}/xrpc/social.scenius.createCirclePost`, { ...proxy(), "content-type": "application/json" }, new TextEncoder().encode(JSON.stringify({ collective: "did:plc:c", post: { text: "from who am I", createdAt: new Date().toISOString() } })));
    expect(post.status).toBe(403);
    expect(ap.posts.some((p) => p.value.text === "from who am I")).toBe(false);
  });

  it("goes on when the server moves to a new DPoP nonce: the same call again, and a later sign-in", async () => {
    const s = programSession({ ...base(), scope: read() });
    await s.who();
    ap.rotate();
    const before = ap.proofs.length;
    expect((await s.request("GET", `${ap.origin}/xrpc/social.scenius.getProfile?did=${maya.did}`, proxy())).status).toBe(200);
    // by the new nonce, not by signing in again
    expect(ap.proofs.length).toBe(before);
    // two calls at once that both meet a new nonce: each goes again with it, neither signs in
    ap.rotate();
    const url = `${ap.origin}/xrpc/social.scenius.getProfile?did=${maya.did}`;
    expect((await Promise.all([s.request("GET", url, proxy()), s.request("GET", url, proxy())])).map((r) => r.status)).toEqual([200, 200]);
    expect(ap.proofs.length).toBe(before);
    ap.rotate();
    expect((await programSignIn({ ...base(), scope: read(), dpop: await makeDpopKey(), nonce: "an old one" })).sub).toBe(maya.did);
  });

  it("says the door's own refusal when it comes with a nonce header (each answer is read once)", async () => {
    // the door, faked for one answer the stand-in never gives: a 400 that isn't about the nonce, with a nonce header
    let n = 0;
    const odd: Fetch = async (u, init) => (u.endsWith("/oauth/program/token") && ++n === 1
      ? new Response(JSON.stringify({ error: "invalid_request", error_description: "challenge is missing" }), { status: 400, headers: { "dpop-nonce": "n1" } })
      : f(u, init));
    expect(await refused(programSignIn({ ...base(), fetch: odd, dpop: await makeDpopKey() }))).toBe("token 400 invalid_request");
    expect(n).toBe(1);
  });

  it("two calls that find the token ended sign in once between them", async () => {
    // the second call's refusal is held back until the first has signed in again and finished
    let n = 0, release = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const held: Fetch = async (u, init) => { const r = await f(u, init); if (u.includes("getProfile") && ++n === 2) await gate; return r; };
    const s = programSession({ ...base(), scope: read(), fetch: held });
    await s.who();
    ap.endTokens();
    const before = ap.proofs.length;
    const url = `${ap.origin}/xrpc/social.scenius.getProfile?did=${maya.did}`;
    const a = s.request("GET", url, proxy()), b = s.request("GET", url, proxy());
    expect((await Promise.race([a, b])).status).toBe(200);
    release();
    expect((await Promise.all([a, b])).map((r) => r.status)).toEqual([200, 200]);
    expect(ap.proofs.length - before).toBe(1);
  });

  it("each capability's token asks only for that capability's methods, all of them in the app's metadata", async () => {
    const t = parseTechne({ at: `${ap.origin}/`, can: ["read", "post", "follow"] });
    if (!t.ok || !t.techne) throw new Error("not parsed");
    expect(Object.keys(METHODS).filter((m) => !APP_METHODS.includes(m))).toEqual([]);
    expect(scopeOf(t.techne, "post", true)).toBe(`atproto ${rpcScope("social.scenius.createCirclePost", ap.did)} ${rpcScope("social.scenius.deleteCirclePost", ap.did)} ${CIRCLE_SPACE}`);
    const services = techneServices(t.techne);
    // the shell's own services, as the web build's signer runs them: read signs in and reads; it can't post
    const read = services.find((x) => x.id === "techne-read")!.program!;
    const s = programSession({ ...base(), clientId: read.client, scope: read.scope });
    expect((await s.request("GET", `${ap.origin}/xrpc/social.scenius.getProfile?did=${maya.did}`, { "atproto-proxy": read.proxy })).status).toBe(200);
    expect((await s.request("POST", `${ap.origin}/xrpc/social.scenius.offerConnection`, { "atproto-proxy": read.proxy }, new TextEncoder().encode(JSON.stringify({ subject: "did:plc:someone" })))).status).toBe(403);
  });

  it("a circle is reached only with the circles' space: the public read token is refused there; the circles token reads it", async () => {
    const t = parseTechne({ at: `${ap.origin}/`, can: ["read"], circles: [{ id: CIRCLE, name: "Garden" }] });
    if (!t.ok || !t.techne) throw new Error("not parsed");
    const services = techneServices(t.techne, [CIRCLE]);
    const plainRead = services.find((x) => x.id === "techne-read")!.program!, circles = services.find((x) => x.id === "techne-read-circles")!.program!;
    const url = `${ap.origin}/xrpc/social.scenius.listCirclePosts?collective=${CIRCLE}`;
    // the public token doesn't list the method at all; a token with the method but no space is refused by the door too
    const noSpace = programSession({ ...base(), scope: `atproto ${rpcScope("social.scenius.listCirclePosts", ap.did)}` });
    expect((await noSpace.request("GET", url, { "atproto-proxy": plainRead.proxy })).status).toBe(403);
    const s = programSession({ ...base(), clientId: circles.client, scope: circles.scope });
    expect((await s.request("GET", url, { "atproto-proxy": circles.proxy })).status).toBe(200);
  });

  it("signs in with the key and reads its own profile", async () => {
    const before = ap.seen.length;
    const s = programSession({ ...base(), scope: read() });
    const who = await s.who();
    expect(who).toEqual({ did: maya.did, scope: read() });
    const session = await s.request("GET", `${ap.origin}/xrpc/com.atproto.server.getSession`, {});
    expect(JSON.parse(await session.text())).toEqual({ did: maya.did, handle: maya.handle });
    const profile = await s.request("GET", `${ap.origin}/xrpc/social.scenius.getProfile?did=${maya.did}`, proxy());
    expect(profile.status).toBe(200);
    expect(JSON.parse(await profile.text())).toMatchObject({ displayName: "Maya Example" });
    // one proof, of the door's own kind, every tag once
    const proof = ap.proofs.at(-1)!;
    expect(proof.kind).toBe(27237);
    expect(proof.tags.map((t) => t[0]).sort()).toEqual(["challenge", "client_id", "host", "jkt", "method", "purpose", "u"]);
    expect(ap.seen.slice(before).filter((x) => x.nsid === "social.scenius.getProfile" && x.pubkey === ME && !x.error)).toHaveLength(1);
  });

  it("a token asked for reading can't post: Techne holds it to its scope", async () => {
    const s = programSession({ ...base(), scope: read() });
    const r = await s.request("POST", `${ap.origin}/xrpc/social.scenius.createCirclePost`, { ...proxy(), "content-type": "application/json" }, new TextEncoder().encode(JSON.stringify({ collective: "did:plc:c", post: { text: "x", createdAt: new Date().toISOString() } })));
    expect(r.status).toBe(403);
    expect(ap.posts.some((p) => p.value.text === "x")).toBe(false);
  });

  it("refuses a key that is on no account, and a scope the app doesn't have", async () => {
    expect(await refused(programSignIn({ ...base(), pubkey: getPublicKey(stranger), sign: sign(stranger), dpop: await makeDpopKey() }))).toBe("token 403 access_denied");
    expect(await refused(programSignIn({ ...base(), scope: "atproto repo:com.example.note", dpop: await makeDpopKey() }))).toBe("challenge 400 invalid_scope");
  });

  it("refuses a NIP-98 event, another key's signature, and a proof for another DPoP key", async () => {
    const nip98 = async (t: ProofTemplate) => finalizeEvent({ ...t, kind: 27235 }, sk) as unknown as SignedProof;
    expect(await refused(programSignIn({ ...base(), sign: nip98, dpop: await makeDpopKey() }))).toBe("token 400 invalid_grant");
    expect(await refused(programSignIn({ ...base(), sign: sign(stranger), dpop: await makeDpopKey() }))).toBe("token 400 invalid_grant");
    const other = await makeDpopKey();
    const wrongJkt = async (t: ProofTemplate) => finalizeEvent({ ...t, tags: t.tags.map((x) => (x[0] === "jkt" ? ["jkt", other.jkt] : x)) }, sk) as unknown as SignedProof;
    expect(await refused(programSignIn({ ...base(), sign: wrongJkt, dpop: await makeDpopKey() }))).toBe("token 400 invalid_grant");
  });

  it("a token lifted to another DPoP key is refused", async () => {
    const t = await programSignIn({ ...base(), scope: read(), dpop: await makeDpopKey() });
    const thief = await makeDpopKey();
    const url = `${ap.origin}/xrpc/social.scenius.getProfile?did=${maya.did}`;
    const r = await fetch(url, { headers: { ...proxy(), authorization: `DPoP ${t.access_token}`, DPoP: await thief.proof("GET", url, { nonce: t.nonce ?? undefined, token: t.access_token }) } });
    expect(r.status).toBe(401);
  });

  it("turning the switch off ends it: the next call is refused, and so is signing in again", async () => {
    const s = programSession({ ...base(), scope: read() });
    expect((await s.who()).did).toBe(maya.did);
    maya.programs = false;
    try {
      expect(await refused(s.request("GET", `${ap.origin}/xrpc/social.scenius.getProfile?did=${maya.did}`, proxy()))).toBe("token 403 access_denied");
    } finally { maya.programs = true; }
  });
});
