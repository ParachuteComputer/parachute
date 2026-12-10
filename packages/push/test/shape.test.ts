// The v2 envelope: its shape held, what each detail level lets through, and words cut to fit one record by their UTF-8
// bytes (never refused, never split inside a character), sealed to the same 1,638 bytes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { newReceiver, open, RECORD, seal, shape, shapeWebPush, SEALED_BYTES, type Envelope } from "../src/index.ts";

const base: Envelope = { v: 2, kind: "notice", subject: "garden-applet", to: "a".repeat(64), thread: "room-1", id: "msg_1", ts: 1765000000 };
const bytes = (s: string) => new TextEncoder().encode(s).length;
const words = { from: { name: "Bob Gardener", vault: "bob" }, title: "Tomatoes are in", body: "The first ripe ones are on the back bed." };

function ok<T>(r: { ok: true; value: T } | { ok: false; error: string }): T {
  if (!r.ok) assert.fail(r.error);
  return r.value;
}

test('detail "none" puts no words on the wire: no from, title or body', () => {
  const { envelope, json } = ok(shape({ ...base, ...words }, { detail: "none" }));
  assert.equal(envelope.from, undefined);
  assert.equal(envelope.title, undefined);
  assert.equal(envelope.body, undefined);
  const text = new TextDecoder().decode(json);
  for (const w of ["Bob", "Gardener", "Tomatoes", "ripe", "bob\""]) assert.ok(!text.includes(w), `${w} leaked: ${text}`);
});

test('detail "sender" keeps who and the title, never the body; "preview" keeps the body, capped', () => {
  const s = ok(shape({ ...base, ...words }, { detail: "sender" })).envelope;
  assert.deepEqual(s.from, words.from);
  assert.equal(s.title, words.title);
  assert.equal(s.body, undefined);
  const long = { ...base, ...words, title: "t".repeat(300), body: "b".repeat(900) };
  const p = ok(shape(long, { detail: "preview" })).envelope;
  assert.ok([...p.title!].length <= 80 && [...p.body!].length <= 200, `${p.title!.length} ${p.body!.length}`);
  assert.ok(p.body!.startsWith("bbbb") && p.title!.startsWith("tttt"));
});

test("its shape is held: kinds, ids, thread, at, signal and counts", () => {
  assert.ok(shape(base, { detail: "none" }).ok);
  assert.ok(shape({ ...base, kind: "read" }, { detail: "none" }).ok);
  assert.ok(shape({ ...base, kind: "signal", signal: "unread", count: 3, badge: 3 }, { detail: "none" }).ok);
  assert.ok(shape({ ...base, at: "x".repeat(200) }, { detail: "none" }).ok);
  const bad: unknown[] = [
    { ...base, v: 1 }, { ...base, kind: "chat" }, { ...base, thread: "a b" }, { ...base, thread: "x".repeat(65) }, { ...base, thread: "" },
    { ...base, id: "é" }, { ...base, at: "x".repeat(201) }, { ...base, ts: -1 }, { ...base, ts: 1.5 }, { ...base, subject: "" }, { ...base, subject: "Taxes 2026" }, { ...base, to: "a key" },
    { ...base, to: 5 }, { ...base, kind: "signal" }, { ...base, count: -1 }, { ...base, badge: "2" }, { ...base, from: { vault: "x" } },
    { ...base, extra: 1 }, null, "notice",
  ];
  for (const b of bad) assert.equal(shape(b, { detail: "preview" }).ok, false, JSON.stringify(b));
  assert.equal(shape(base, { detail: "all" as never }).ok, false);
});

test("worst-case CJK and emoji words are cut by UTF-8 bytes to fit one record, whole characters only, and seal to 1,638 bytes", async () => {
  const r = await newReceiver();
  const family = "👨‍👩‍👧‍👦"; // one character a person sees, 25 bytes
  const cjk = "雪".repeat(2000), emoji = family.repeat(400);
  for (const [name, title, body] of [[cjk, cjk, emoji], [emoji, emoji, cjk], [`${emoji}${cjk}`, `a${emoji}`, `\u0000"\\${cjk}`], ["\ud800lone", "x\udfff", "\ud83d"]] as const) {
    const env = { ...base, at: "z".repeat(200), from: { name, vault: "v".repeat(64) }, title, body };
    for (const detail of ["sender", "preview"] as const) {
      const { envelope, json } = ok(shape(env, { detail, limits: { title: 10_000, body: 10_000, name: 10_000 } }));
      assert.ok(json.length <= RECORD - 1, `${json.length} bytes`);
      const text = new TextDecoder("utf-8", { fatal: true }).decode(json); // throws on a split character
      assert.ok(!text.includes("\\ud8") && !text.includes("\\udf") && !text.includes("\\udb"), "no lone surrogate");
      for (const w of [envelope.title, envelope.body, envelope.from?.name]) {
        if (w === undefined) continue;
        assert.ok(!w.includes("‍…") && !/[\ud800-\udbff](?![\udc00-\udfff])/.test(w), "no half character");
        // emoji kept whole: every family left in it is all of its 25 bytes
        if (w.includes("👨")) assert.equal(w.split(family).join("").includes("👨"), false, "a family cut in half");
      }
      const sealed = await seal(json, r.keys);
      assert.equal(sealed.byteLength, SEALED_BYTES);
      assert.deepEqual(JSON.parse(new TextDecoder().decode(await open(sealed, r.receiver))), envelope);
    }
  }
  // the body goes first, then the title, then the name
  const big = ok(shape({ ...base, from: { name: "N".repeat(600) }, title: "T".repeat(600), body: "B".repeat(600) }, { detail: "preview", limits: { title: 1000, body: 1000, name: 1000 } })).envelope;
  assert.equal(big.title, "T".repeat(600));
  assert.equal(big.from!.name, "N".repeat(600));
  assert.ok(big.body!.length < 600 && big.body!.endsWith("…"));
  const bigger = ok(shape({ ...base, from: { name: "N".repeat(1000) }, title: "T".repeat(1000), body: "B".repeat(1000) }, { detail: "preview", limits: { title: 1000, body: 1000, name: 1000 } })).envelope;
  assert.equal(bigger.body, undefined);
  assert.ok(bigger.title!.length < 1000 && bigger.from!.name === "N".repeat(1000));
  assert.ok(bytes(JSON.stringify(bigger)) <= RECORD - 1);
});

test("browser pushes: declarative Web Push, the frame as title and the writer's title as the body's first line; no silent kinds when visibleOnly", () => {
  const navigate = "https://app.example/thread/room-1";
  const w = ok(shapeWebPush({ ...base, ...words, badge: 2 }, { detail: "preview", frame: "Garden", navigate }));
  assert.ok(w);
  assert.deepEqual(w.message, { web_push: 8030, notification: { title: "Garden", body: `${words.title}\n${words.body}`, navigate, tag: "room-1" }, app_badge: 2 });
  const none = ok(shapeWebPush({ ...base, ...words }, { detail: "none", frame: "Garden", navigate }))!;
  assert.deepEqual(none.message.notification, { title: "Garden", navigate, tag: "room-1" });
  for (const kind of ["read", "signal"] as const) {
    const env = { ...base, kind, ...(kind === "signal" ? { signal: "unread", count: 1 } : {}) };
    assert.equal(ok(shapeWebPush(env, { detail: "preview", frame: "Garden", navigate, visibleOnly: true })), null, kind);
    assert.equal(ok(shapeWebPush(env, { detail: "preview", frame: "Garden", navigate }))!.message.notification.silent, true);
  }
  assert.equal(shapeWebPush(base, { detail: "preview", frame: "Garden", navigate: "javascript:alert(1)" }).ok, false);
  const huge = ok(shapeWebPush({ ...base, title: "雪".repeat(900), body: "雪".repeat(900) }, { detail: "preview", frame: "Garden", navigate, limits: { title: 900, body: 900, name: 900 } }))!;
  assert.ok(huge.json.length <= RECORD - 1);
  new TextDecoder("utf-8", { fatal: true }).decode(huge.json);
});
