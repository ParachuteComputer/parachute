// VAPID (RFC 8292): an ES256 JWT that Node's own crypto verifies against the sender's public key, its claims held.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createECDH, createPublicKey, verify } from "node:crypto";
import { b64u, newVapidKeys, vapid, verifyVapid } from "../src/index.ts";

const endpoint = "https://push.example.net/wpush/v2/abc?x=1";

test("the JWT verifies with Node's crypto (P-256, IEEE P1363 signature) and carries aud, exp and sub", async () => {
  const keys = await newVapidKeys();
  const now = 1_765_000_000;
  const { header, token } = await vapid({ endpoint, subject: "mailto:ops@example.org", keys, now });
  const [h, p, s] = token.split(".");
  assert.equal(header, `vapid t=${token}, k=${keys.publicKey}`);
  assert.deepEqual(JSON.parse(new TextDecoder().decode(b64u.decode(h))), { typ: "JWT", alg: "ES256" });
  const claims = JSON.parse(new TextDecoder().decode(b64u.decode(p)));
  assert.deepEqual(claims, { aud: "https://push.example.net", exp: now + 12 * 3600, sub: "mailto:ops@example.org" });
  const pub = b64u.decode(keys.publicKey);
  const key = createPublicKey({ key: { kty: "EC", crv: "P-256", x: b64u.encode(pub.slice(1, 33)), y: b64u.encode(pub.slice(33)) }, format: "jwk" });
  assert.equal(b64u.decode(s).length, 64);
  assert.ok(verify("sha256", new TextEncoder().encode(`${h}.${p}`), { key, dsaEncoding: "ieee-p1363" }, b64u.decode(s)));
  const v = await verifyVapid(header, { endpoint, now });
  assert.ok(v.ok && v.claims.sub === "mailto:ops@example.org");
});

test("its claims are held: sub mailto: or https:, exp at most a day ahead, aud the endpoint's origin", async () => {
  const keys = await newVapidKeys(), now = 1_765_000_000;
  await assert.rejects(vapid({ endpoint, subject: "ops@example.org", keys, now }), /sub/);
  await assert.rejects(vapid({ endpoint, subject: "http://example.org", keys, now }), /sub/);
  await assert.rejects(vapid({ endpoint, subject: "mailto:a@b", keys, now, exp: now + 24 * 3600 + 1 }), /exp/);
  await assert.rejects(vapid({ endpoint, subject: "mailto:a@b", keys, now, exp: now }), /exp/);
  await assert.rejects(vapid({ endpoint: "http://push.example.net/x", subject: "mailto:a@b", keys, now }), /endpoint/);
  assert.ok(await vapid({ endpoint, subject: "https://example.org/contact", keys, now, exp: now + 24 * 3600 }));
  const { header } = await vapid({ endpoint, subject: "mailto:a@b", keys, now });
  assert.equal((await verifyVapid(header, { endpoint: "https://other.example/x", now })).ok, false, "another push service");
  assert.equal((await verifyVapid(header, { endpoint, now: now + 13 * 3600 })).ok, false, "expired");
  const other = await newVapidKeys();
  assert.equal((await verifyVapid(header.replace(keys.publicKey, other.publicKey), { endpoint, now })).ok, false, "another key");
  const [t] = header.slice(8).split(", ");
  const parts = t.split(".");
  const forged = `${parts[0]}.${b64u.encode(new TextEncoder().encode(JSON.stringify({ aud: "https://push.example.net", exp: now + 3600, sub: "mailto:x@y" })))}.${parts[2]}`;
  assert.equal((await verifyVapid(header.replace(t, forged), { endpoint, now })).ok, false, "claims changed after signing");
  assert.equal((await verifyVapid("Bearer x", { endpoint, now })).ok, false);
});

test("keys travel as base64url: the raw public point and the private scalar", async () => {
  const k = await newVapidKeys();
  assert.equal(b64u.decode(k.publicKey).length, 65);
  assert.equal(b64u.decode(k.privateKey).length, 32);
});

test("a 31-byte leading-zero VAPID private scalar signs and verifies", async () => {
  const padded = new Uint8Array(32);
  for (let i = 1; i < 32; i++) padded[i] = i + 1;
  const e = createECDH("prime256v1");
  e.setPrivateKey(padded);
  const short = padded.slice(1);
  const keys = { publicKey: b64u.encode(new Uint8Array(e.getPublicKey())), privateKey: b64u.encode(short) };
  const now = 1_765_000_000;
  const { header } = await vapid({ endpoint, subject: "mailto:ops@example.org", keys, now });
  const v = await verifyVapid(header, { endpoint, now });
  assert.ok(v.ok && v.publicKey === keys.publicKey);
});
