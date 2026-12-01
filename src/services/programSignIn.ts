// Techne's program sign-in (techne.computer/docs/program-sign-in.html, read 12-01): a program that holds a Nostr key
// signs in to that key's account for one app, with no browser. It asks the PDS for a challenge, signs it (kind 27237,
// never NIP-98's 27235), and gets an OAuth token bound to a DPoP key it made. The person's consent is the switch
// "Programs can sign in with this key" on their Techne account page.
//
// Pure: the Nostr signature is `sign` (the native side's: the key never comes here), the network is `fetch`, and the
// DPoP key is WebCrypto's, made here and never exportable. The same code runs in the web build's test signer
// (e2eNative.ts), in a Node test against the stand-in PDS (programSignIn.test.ts) and in the dry call to the real PDS
// (tools/techne-dry-signin.ts). The app on a device needs this in Rust (docs/design/TECHNE.md, Next).

export type ProofTemplate = { kind: 27237; content: ""; created_at: number; tags: string[][] };
export type SignedProof = ProofTemplate & { id: string; pubkey: string; sig: string };
export type ProgramToken = { access_token: string; scope: string; sub: string; expires_at: number };
/** How the door refuses: its own `{error, error_description}`, with the step and the status. */
export class ProgramRefused extends Error {
  readonly step: "challenge" | "token"; readonly status: number; readonly code: string; readonly detail: string;
  constructor(step: "challenge" | "token", status: number, code: string, detail: string) {
    super(`Techne refused the ${step} (${status} ${code})${detail ? `: ${detail}` : ""}`);
    this.step = step; this.status = status; this.code = code; this.detail = detail;
  }
}
export type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string | Uint8Array }) => Promise<{ status: number; headers: { get(name: string): string | null }; text(): Promise<string>; arrayBuffer(): Promise<ArrayBuffer> }>;

const b64u = (b: ArrayBuffer | Uint8Array) => { const u = b instanceof Uint8Array ? b : new Uint8Array(b); let s = ""; for (const x of u) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
const utf8 = (s: string) => new TextEncoder().encode(s);
const sha256 = async (b: Uint8Array) => new Uint8Array(await crypto.subtle.digest("SHA-256", b as BufferSource));

export type DpopKey = { jwk: { kty: "EC"; crv: "P-256"; x: string; y: string }; jkt: string; proof(htm: string, htu: string, o?: { nonce?: string; token?: string }): Promise<string> };

/** A DPoP key (ES256): made here, its private half not exportable. `jkt` is its JWK thumbprint (RFC 7638). */
export async function makeDpopKey(): Promise<DpopKey> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
  const pub = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const jwk = { kty: "EC" as const, crv: "P-256" as const, x: pub.x!, y: pub.y! };
  // RFC 7638: the required members, in this order, no spaces
  const jkt = b64u(await sha256(utf8(`{"crv":"P-256","kty":"EC","x":"${jwk.x}","y":"${jwk.y}"}`)));
  return {
    jwk, jkt,
    /** One proof for one request (RFC 9449): `htu` without query or fragment; `ath` when a token goes with it. */
    async proof(htm, htu, o = {}) {
      const u = new URL(htu); u.search = ""; u.hash = "";
      const head = b64u(utf8(JSON.stringify({ typ: "dpop+jwt", alg: "ES256", jwk })));
      const body = b64u(utf8(JSON.stringify({ jti: crypto.randomUUID(), htm, htu: u.href, iat: Math.floor(Date.now() / 1000),
        ...(o.nonce ? { nonce: o.nonce } : {}), ...(o.token ? { ath: b64u(await sha256(utf8(o.token))) } : {}) })));
      const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, utf8(`${head}.${body}`) as BufferSource);
      return `${head}.${body}.${b64u(sig)}`;
    },
  };
}

/** The proof a key signs for a challenge: every tag exactly once. */
export const proofTemplate = (c: { challenge: string; htu: string; host: string }, clientId: string, jkt: string, now = Date.now()): ProofTemplate => ({
  kind: 27237, content: "", created_at: Math.floor(now / 1000),
  tags: [["u", c.htu], ["method", "POST"], ["challenge", c.challenge], ["client_id", clientId], ["host", c.host], ["purpose", "program"], ["jkt", jkt]],
});

const refusal = async (step: "challenge" | "token", r: Awaited<ReturnType<Fetch>>) => {
  let j: { error?: unknown; error_description?: unknown } = {};
  try { j = JSON.parse(await r.text()) as typeof j; } catch { /* not JSON */ }
  return new ProgramRefused(step, r.status, typeof j.error === "string" ? j.error : "unknown", typeof j.error_description === "string" ? j.error_description.slice(0, 200) : "");
};

export type SignIn = {
  /** The PDS's origin, with a trailing slash. */
  pds: string;
  /** The app's hosted client metadata URL. */
  clientId: string;
  /** Ask for less than the app's own scope (never more). */
  scope?: string;
  /** The key, 64 hex characters. */
  pubkey: string;
  /** Sign the proof with that key (on the native side). */
  sign(t: ProofTemplate): Promise<SignedProof>;
  fetch: Fetch;
  dpop: DpopKey;
};

/** Sign in: challenge, proof, token. Throws ProgramRefused with the door's own error. */
export async function programSignIn(o: SignIn): Promise<ProgramToken & { nonce: string | null }> {
  const json = { "content-type": "application/json" };
  const r1 = await o.fetch(`${o.pds}oauth/program/challenge`, { method: "POST", headers: json, body: JSON.stringify({ client_id: o.clientId, key: o.pubkey, ...(o.scope ? { scope: o.scope } : {}) }) });
  if (r1.status !== 200) throw await refusal("challenge", r1);
  const c = JSON.parse(await r1.text()) as { challenge?: unknown; htu?: unknown; host?: unknown; kind?: unknown; purpose?: unknown };
  if (typeof c.challenge !== "string" || typeof c.htu !== "string" || typeof c.host !== "string" || c.kind !== 27237 || c.purpose !== "program") throw new ProgramRefused("challenge", 200, "unexpected", "not a program challenge");
  // the token is asked for where we asked for the challenge, never somewhere the answer names
  if (new URL(c.htu).origin !== new URL(o.pds).origin || c.host !== new URL(o.pds).host) throw new ProgramRefused("challenge", 200, "unexpected", "the challenge names another server");
  const proof = await o.sign(proofTemplate({ challenge: c.challenge, htu: c.htu, host: c.host }, o.clientId, o.dpop.jkt));
  const body = JSON.stringify({ challenge: c.challenge, proof });
  const ask = async (nonce?: string) => o.fetch(c.htu as string, { method: "POST", headers: { ...json, DPoP: await o.dpop.proof("POST", c.htu as string, { nonce }) }, body });
  let r2 = await ask();
  let nonce = r2.headers.get("dpop-nonce");
  // the first answer usually asks for a nonce; asking again with it does not spend the challenge
  if (r2.status === 400 && nonce && /use_dpop_nonce/.test(await r2.text().catch(() => ""))) { r2 = await ask(nonce); nonce = r2.headers.get("dpop-nonce") ?? nonce; }
  if (r2.status !== 200) throw await refusal("token", r2);
  const t = JSON.parse(await r2.text()) as { access_token?: unknown; token_type?: unknown; expires_in?: unknown; scope?: unknown; sub?: unknown };
  if (typeof t.access_token !== "string" || t.token_type !== "DPoP" || typeof t.sub !== "string" || !t.sub.startsWith("did:")) throw new ProgramRefused("token", 200, "unexpected", "not a DPoP token");
  return { access_token: t.access_token, scope: typeof t.scope === "string" ? t.scope : "", sub: t.sub, expires_at: Date.now() + (typeof t.expires_in === "number" ? t.expires_in : 3600) * 1000, nonce };
}

/** A signed-in program: requests to the PDS with its token, a new DPoP proof each time, the latest nonce. Signs in
 *  when it has no token or the token ran out, and once more when the PDS says the token no longer holds. */
export function programSession(o: Omit<SignIn, "dpop"> & { dpop?: DpopKey }) {
  let dpop = o.dpop, token: ProgramToken | null = null, nonce: string | null = null;
  let signing: Promise<ProgramToken> | null = null;
  const signIn = () => (signing ??= (async () => {
    dpop ??= await makeDpopKey();
    const t = await programSignIn({ ...o, dpop });
    nonce = t.nonce ?? nonce; token = t;
    return t;
  })().finally(() => { signing = null; }));
  const live = async () => (token && token.expires_at - Date.now() > 30_000 ? token : signIn());
  return {
    /** Who it signed in as (the account's DID), and with what scope. */
    async who() { const t = await live(); return { did: t.sub, scope: t.scope }; },
    async request(method: string, url: string, headers: Record<string, string>, body?: Uint8Array) {
      const go = async (t: ProgramToken) => o.fetch(url, { method, headers: { ...headers, authorization: `DPoP ${t.access_token}`, DPoP: await dpop!.proof(method, url, { nonce: nonce ?? undefined, token: t.access_token }) }, body });
      let t = await live();
      let r = await go(t);
      for (let i = 0; i < 2 && r.status === 401; i++) {
        const fresh = r.headers.get("dpop-nonce");
        if (fresh && fresh !== nonce) { nonce = fresh; r = await go(t); continue; }
        // the token no longer holds (an hour passed there, or the person turned the switch off): sign in once more;
        // a refusal there (the switch is off) is thrown as it is
        token = null; t = await signIn(); r = await go(t);
        break;
      }
      const fresh = r.headers.get("dpop-nonce"); if (fresh) nonce = fresh;
      return r;
    },
  };
}
