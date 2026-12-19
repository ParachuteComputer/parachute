// Sealing (RFC 8291 with RFC 8188's aes128gcm): RFC 8291's own example byte for byte, one fixed size by default, and
// what it seals opens only with the receiver's keys, here and with Node's own crypto (the gateway's old decryptor).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDecipheriv, createECDH, hkdfSync } from "node:crypto";
import { b64u, HEADER, keysOk, newReceiver, open, RECORD, seal, SEALED_BYTES, TAG } from "../src/index.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);

// RFC 8291, Appendix A
const RFC = {
  plaintext: "When I grow up, I want to be a watermelon",
  asPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  asPublic: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  uaPrivate: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
  uaPublic: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  message: "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

/** The receiver's side as the gateway did it before this package: Node's ECDH, HKDF and AES-GCM. */
function nodeOpen(message: Uint8Array, receiverPrivate: Uint8Array, authSecret: Uint8Array): Uint8Array {
  const salt = message.slice(0, 16), idlen = message[20], asPublic = message.slice(21, 21 + idlen), body = message.slice(21 + idlen);
  const r = createECDH("prime256v1");
  r.setPrivateKey(receiverPrivate);
  const uaPublic = new Uint8Array(r.getPublicKey());
  const ikm = new Uint8Array(hkdfSync("sha256", r.computeSecret(asPublic), authSecret, Buffer.concat([enc("WebPush: info\0"), uaPublic, asPublic]), 32));
  const cek = new Uint8Array(hkdfSync("sha256", ikm, salt, enc("Content-Encoding: aes128gcm\0"), 16));
  const nonce = new Uint8Array(hkdfSync("sha256", ikm, salt, enc("Content-Encoding: nonce\0"), 12));
  const d = createDecipheriv("aes-128-gcm", cek, nonce);
  d.setAuthTag(body.slice(body.length - 16));
  const padded = Buffer.concat([d.update(body.slice(0, body.length - 16)), d.final()]);
  let end = padded.length - 1;
  while (end >= 0 && padded[end] === 0) end--;
  if (padded[end] !== 2) throw new Error("not a last record");
  return new Uint8Array(padded.subarray(0, end));
}

test("RFC 8291's example, byte for byte (no padding, its salt and sender key), and it opens with its receiver's keys", async () => {
  const out = await seal(enc(RFC.plaintext), { p256dh: RFC.uaPublic, auth: RFC.auth },
    { pad: null, salt: b64u.decode(RFC.salt), sender: { privateKey: b64u.decode(RFC.asPrivate), publicKey: b64u.decode(RFC.asPublic) } });
  assert.equal(b64u.encode(out), RFC.message);
  const opened = await open(b64u.decode(RFC.message), { privateKey: b64u.decode(RFC.uaPrivate), publicKey: b64u.decode(RFC.uaPublic), auth: b64u.decode(RFC.auth) });
  assert.equal(dec(opened), RFC.plaintext);
});

test(`sealed by default to exactly ${SEALED_BYTES} bytes, whatever it carries, and opens here and with Node's crypto`, async () => {
  assert.equal(SEALED_BYTES, HEADER + RECORD + TAG);
  assert.equal(SEALED_BYTES, 1638);
  const r = await newReceiver();
  for (const text of ["", "{}", "x".repeat(RECORD - 1), "雪".repeat(Math.floor((RECORD - 1) / 3))]) {
    const sealed = await seal(enc(text), r.keys);
    assert.equal(sealed.byteLength, 1638, `${text.length} chars`);
    assert.equal(new DataView(sealed.buffer, sealed.byteOffset).getUint32(16), 4096, "rs as before");
    assert.equal(dec(await open(sealed, r.receiver)), text);
    assert.equal(dec(nodeOpen(sealed, r.privateRaw, b64u.decode(r.keys.auth))), text, "the gateway's old decryptor opens it");
  }
  await assert.rejects(seal(enc("x".repeat(RECORD)), r.keys), /too long/, "one byte over: refused, never a second size");
  // unpadded or padded wider, never past the 4,096 bytes a push service must take
  assert.equal((await seal(new Uint8Array(3993), r.keys, { pad: null })).byteLength, 4096);
  await assert.rejects(seal(new Uint8Array(3994), r.keys, { pad: null }), /too long/);
  assert.equal((await seal(enc("x"), r.keys, { pad: 3994 })).byteLength, 4096);
  await assert.rejects(seal(enc("x"), r.keys, { pad: 3995 }), /pad is/);
});

test("opens only with the receiver's own keys; a changed byte doesn't open", async () => {
  const a = await newReceiver(), b = await newReceiver();
  const sealed = await seal(enc("hello"), a.keys);
  await assert.rejects(open(sealed, b.receiver));
  const bent = sealed.slice();
  bent[200] ^= 1;
  await assert.rejects(open(bent, a.receiver));
  await assert.rejects(open(sealed.slice(0, 50), a.receiver), /short/);
});

test("keysOk: an uncompressed P-256 point on the curve and a 16-byte secret, base64url", async () => {
  const r = await newReceiver();
  assert.ok(keysOk(r.keys));
  assert.ok(keysOk({ p256dh: RFC.uaPublic, auth: RFC.auth }));
  const pub = b64u.decode(RFC.uaPublic);
  const off = pub.slice(); off[64] ^= 1;
  const nodeSays = (p: Uint8Array) => { try { const e = createECDH("prime256v1"); e.generateKeys(); e.computeSecret(p); return true; } catch { return false; } };
  assert.equal(nodeSays(off), false);
  for (const bad of [null, "x", {}, { p256dh: RFC.uaPublic }, { p256dh: b64u.encode(off), auth: RFC.auth }, { p256dh: RFC.uaPublic, auth: "AAAA" },
    { p256dh: RFC.uaPublic.slice(0, -2), auth: RFC.auth }, { p256dh: `${RFC.uaPublic}=`, auth: RFC.auth }, { p256dh: b64u.encode(new Uint8Array(65)), auth: RFC.auth }]) {
    assert.equal(keysOk(bad), false, JSON.stringify(bad));
  }
  // a point with x or y at or past the field's prime isn't one
  const big = new Uint8Array(65).fill(0xff); big[0] = 4;
  assert.equal(keysOk({ p256dh: b64u.encode(big), auth: RFC.auth }), false);
});

// (Node's createECDH().getPrivateKey() drops a scalar's leading zero bytes, about one key in 256: the gateway's test keys
// came out 31 bytes now and then, and importP256 refused them, T-601)
test("leading-zero P-256 scalars, 31 or 30 bytes, open and seal as their 32-byte form does", async () => {
  for (const leadingZeros of [1, 2]) {
    const padded = new Uint8Array(32);
    for (let i = leadingZeros; i < 32; i++) padded[i] = i + 1;
    const e = createECDH("prime256v1");
    e.setPrivateKey(padded);
    const short = padded.slice(leadingZeros);
    const pub = new Uint8Array(e.getPublicKey());
    const auth = b64u.decode(RFC.auth);
    const salt = b64u.decode(RFC.salt);
    const sealed = await seal(enc("leading zero"), { p256dh: pub, auth }, { salt, sender: { privateKey: short, publicKey: pub } });
    const sealedPadded = await seal(enc("leading zero"), { p256dh: pub, auth }, { salt, sender: { privateKey: padded, publicKey: pub } });
    assert.deepEqual(sealed, sealedPadded, "unpadded sender scalar seals identically to 32-byte padded");
    assert.equal(dec(await open(sealed, { privateKey: short, publicKey: pub, auth })), "leading zero");
    assert.equal(dec(await open(sealed, { privateKey: padded, publicKey: pub, auth })), "leading zero");
  }
  const r = await newReceiver();
  const sealed = await seal(enc("bad scalar"), r.keys);
  await assert.rejects(open(sealed, { privateKey: new Uint8Array(0), publicKey: r.receiver.publicKey, auth: r.receiver.auth }), TypeError);
  await assert.rejects(open(sealed, { privateKey: new Uint8Array(33), publicKey: r.receiver.publicKey, auth: r.receiver.auth }), TypeError);
});
