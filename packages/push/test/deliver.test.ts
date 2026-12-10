// Endpoint rules (as the gateway's urls.ts) and delivery: the Web Push headers, no redirect followed, outcomes sorted.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { isPrivateIp, postPush, validateEndpoint } from "../src/index.ts";

test("validateEndpoint: https to a public host; http only to this machine and only when asked; no names, fragments or private addresses", () => {
  const good = ["https://push.example/x", "https://fcm.googleapis.com/wp/abc", "https://8.8.8.8/x", "https://[2606:4700::1111]/x"];
  for (const g of good) assert.ok(validateEndpoint(g).ok, g);
  const bad = ["http://push.example/x", "https://u:p@push.example/x", "https://push.example/x#f", "ftp://push.example/x", "https://10.0.0.1/x",
    "https://127.0.0.1/x", "https://[::1]/x", "https://localhost/x", "https://[::ffff:10.0.0.1]/x", "https://[fd00::1]/x", "https://169.254.169.254/x",
    "https://0x7f.1/x", "https://100.64.0.1/x", "https://[64:ff9b::a00:1]/x", `https://push.example/${"x".repeat(1024)}`, "https://push.example/ x", "not a url", 5];
  for (const b of bad) assert.equal(validateEndpoint(b).ok, false, String(b));
  assert.ok(validateEndpoint("http://127.0.0.1:8080/x", { allowLoopback: true }).ok);
  assert.ok(validateEndpoint("http://localhost:8080/x", { allowLoopback: true }).ok);
  assert.equal(validateEndpoint("http://push.example/x", { allowLoopback: true }).ok, false);
  // the guard hook: a door's own rules on top (an operator's trusted push server, a host it never reaches)
  assert.ok(validateEndpoint("https://10.0.0.5/up/x", { guard: (u) => (u.hostname === "10.0.0.5" ? "allow" : undefined) }).ok);
  assert.equal(validateEndpoint("https://push.example/x", { guard: () => "refuse" }).ok, false);
});

test("isPrivateIp: the gateway's ranges", () => {
  for (const ip of ["0.1.2.3", "10.1.1.1", "100.127.0.1", "127.0.0.1", "169.254.1.1", "172.31.0.1", "192.0.0.8", "192.168.1.1", "198.19.0.1", "224.0.0.1", "255.255.255.255",
    "::", "::1", "::ffff:7f00:1", "::a00:1", "64:ff9b::1", "64:ff9b:1::1", "100::1", "2001::1", "2002::1", "fc00::1", "fdff::1", "fe80::1", "fec0::1", "ff02::1"]) assert.ok(isPrivateIp(ip), ip);
  for (const ip of ["8.8.8.8", "100.128.0.1", "172.32.0.1", "192.0.1.1", "198.20.0.1", "2606:4700::1111", "2001:db8::1".replace("db8", "4860"), "::ffff:808:808"]) assert.equal(isPrivateIp(ip), false, ip);
  // leading zeros aren't an address here (nor to Node's isIP): one an octal reading would put on 10.0.0.1
  for (const ip of ["012.0.0.1", "8.8.8.08", "::ffff:012.0.0.1"]) assert.ok(isPrivateIp(ip), ip);
});

test("postPush: aes128gcm, TTL, Urgency, Topic and VAPID headers; no redirect followed; outcomes sorted", async () => {
  const seen: { headers: Record<string, string | string[] | undefined>; body: Buffer }[] = [];
  let answer = 201;
  const srv = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      seen.push({ headers: req.headers, body: Buffer.concat(chunks) });
      // a redirect to this same server, which would answer 201 there: followed, it would count as delivered
      if (req.url === "/elsewhere") res.writeHead(201);
      else if (answer === 302) res.writeHead(302, { location: `http://127.0.0.1:${(srv.address() as { port: number }).port}/elsewhere` });
      else res.writeHead(answer);
      res.end();
    });
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const port = (srv.address() as { port: number }).port, endpoint = `http://127.0.0.1:${port}/push/abc`;
  try {
    const body = new Uint8Array(1638).fill(7);
    const out = await postPush({ endpoint, body, ttl: 60, urgency: "high", topic: "room-1", vapid: "vapid t=a.b.c, k=K", allowLoopback: true });
    assert.deepEqual(out, { outcome: "delivered", status: 201 });
    const h = seen[0].headers;
    assert.equal(h["content-encoding"], "aes128gcm");
    assert.equal(h["content-type"], "application/octet-stream");
    assert.equal(h.ttl, "60");
    assert.equal(h.urgency, "high");
    assert.equal(h.topic, "room-1");
    assert.equal(h.authorization, "vapid t=a.b.c, k=K");
    assert.equal(seen[0].body.length, 1638);
    for (const [status, outcome] of [[404, "gone"], [410, "gone"], [429, "retryable"], [500, "retryable"], [503, "retryable"], [400, "rejected"], [413, "rejected"], [403, "rejected"]] as const) {
      answer = status;
      assert.deepEqual(await postPush({ endpoint, body, allowLoopback: true }), { outcome, status }, String(status));
    }
    // no answer at all: retryable
    assert.deepEqual(await postPush({ endpoint: "http://127.0.0.1:1/x", body, allowLoopback: true }), { outcome: "retryable", status: 0 });
    answer = 302;
    const n = seen.length;
    const r = await postPush({ endpoint, body, allowLoopback: true });
    assert.deepEqual(r, { outcome: "rejected", status: 302, error: "redirected" }, "a redirect is refused, not retried");
    assert.equal(seen.length, n + 1, "the redirect's target is never asked");
    // refused before any request: a bad endpoint, topic, urgency or TTL
    assert.equal((await postPush({ endpoint, body })).outcome, "rejected", "http without allowLoopback");
    for (const bad of [{ topic: "x".repeat(33) }, { topic: "a b" }, { urgency: "now" }, { ttl: -1 }, { ttl: 1.5 }] as const) {
      await assert.rejects(postPush({ endpoint, body, allowLoopback: true, ...(bad as object) }), JSON.stringify(bad));
    }
    assert.equal(seen.length, n + 1);
  } finally {
    srv.close();
  }
});
