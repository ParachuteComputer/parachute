// The receiver's side in Node's own crypto, written apart from @openparachute/push (it was the gateway's webpush.ts):
// what the gateway seals with the package must open here too, as it does on the phone.
import { createDecipheriv, createECDH, hkdfSync } from "node:crypto";

const enc = (s: string) => new TextEncoder().encode(s);

export function decrypt(message: Uint8Array, receiverPrivate: Uint8Array, authSecret: Uint8Array): Uint8Array {
  const salt = message.slice(0, 16), idlen = message[20], asPublic = message.slice(21, 21 + idlen), body = message.slice(21 + idlen);
  const receiver = createECDH("prime256v1");
  receiver.setPrivateKey(receiverPrivate);
  const uaPublic = new Uint8Array(receiver.getPublicKey());
  const ikm = new Uint8Array(hkdfSync("sha256", receiver.computeSecret(asPublic), authSecret, Buffer.concat([enc("WebPush: info\0"), uaPublic, asPublic]), 32));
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
