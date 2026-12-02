// A dry call to Techne's real program sign-in, with a key made up on the spot (it is on no account, so the door must
// refuse it at the last step). It proves our challenge request, kind-27237 proof and DPoP proof are well formed for the
// real server: a malformed proof answers 400 invalid_grant, a well-formed one from an unknown key 403 access_denied.
// Nothing is written to Techne: one challenge (spent by the refusal) and no token.
//   node tools/techne-dry-signin.ts [client metadata URL]      (Node 22+)
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { makeDpopKey, programSignIn, ProgramRefused, type Fetch, type ProofTemplate, type SignedProof } from "../src/services/programSignIn.ts";

const PDS = process.env.PDS ?? "https://pds.techne.town/";
// an app whose metadata is hosted today; Parachute's own isn't yet (src/applet/techne.ts PARACHUTE_CLIENT_ID)
const CLIENT_ID = process.argv[2] ?? "https://regenhub.xyz/techne/client-metadata.json";
const sk = generateSecretKey();
const seen: string[] = [];
const f: Fetch = async (u, init) => { const r = await fetch(u, init as RequestInit); seen.push(`${init.method} ${u} -> ${r.status}`); return r; };
const attempt = async (name: string, sign: (t: ProofTemplate) => Promise<SignedProof>) => {
  try {
    await programSignIn({ pds: PDS, clientId: CLIENT_ID, scope: "atproto", pubkey: getPublicKey(sk), sign, fetch: f, dpop: await makeDpopKey() });
    return `${name}: SIGNED IN (unexpected: a made-up key has no account)`;
  } catch (e) { if (e instanceof ProgramRefused) return `${name}: ${e.step} ${e.status} ${e.code}${e.detail ? ` (${e.detail})` : ""}`; throw e; }
};
// 1. as the app does it; 2. the same with NIP-98's kind, which the door must refuse differently
const good = await attempt("well-formed proof, unknown key", async (t) => finalizeEvent(t, sk) as unknown as SignedProof);
const bad = await attempt("the same as a NIP-98 event (kind 27235)", async (t) => finalizeEvent({ ...t, kind: 27235 }, sk) as unknown as SignedProof);
console.log(seen.join("\n"));
console.log(good);
console.log(bad);
const ok = /token 403 access_denied/.test(good) && /token 400 invalid_grant/.test(bad);
console.log(ok ? "PASS: the real door took our proof's shape and refused only the unknown key" : "FAIL: not the answers the docs give");
process.exit(ok ? 0 : 1);
