// A relay's sign-in on the shell's connection (relay.ts): a slow signature, a relay that keeps asking, one refused.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SignedEvent } from "./native";
import { RelayConn, type Status } from "./relay";

class FakeSocket {
  static all: FakeSocket[] = [];
  sent: unknown[][] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((m: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor() { FakeSocket.all.push(this); setTimeout(() => this.onopen?.(), 0); }
  send(s: string) { this.sent.push(JSON.parse(s) as unknown[]); }
  close() { this.closed = true; }
  from(m: unknown) { this.onmessage?.({ data: JSON.stringify(m) }); }
  of(kind: string) { return this.sent.filter((m) => m[0] === kind); }
}
const ev = (id: string): SignedEvent => ({ id, pubkey: "b".repeat(64), created_at: 1, kind: 9, tags: [], content: "", sig: "s" });

let conn: RelayConn;
let said: Status[];
/** Signatures asked for, each settled by the test. */
let asks: { challenge: string; sign: () => void; refuse: (why: string) => void }[];
const tick = (ms = 1) => vi.advanceTimersByTimeAsync(ms);

beforeEach(async () => {
  vi.useFakeTimers();
  FakeSocket.all = []; said = []; asks = [];
  conn = new RelayConn("wss://relay.example", (challenge) => new Promise((ok, no) => asks.push({ challenge, sign: () => ok(ev(`auth-${challenge}`)), refuse: (why) => no(new Error(why)) })),
    (s) => said.push(s), () => new FakeSocket() as unknown as WebSocket);
  await tick();
});
afterEach(() => { conn.close(); vi.useRealTimers(); });

describe("signing in to a relay", () => {
  it("a signature that comes after its socket dropped never goes out on the next one", async () => {
    const [first] = FakeSocket.all;
    first.from(["AUTH", "one"]);
    first.onclose?.();
    await tick(1100);
    const second = FakeSocket.all[1];
    second.from(["AUTH", "two"]);
    asks[0].sign();
    await tick();
    expect(second.of("AUTH")).toEqual([]);
    // nor does a late refusal close it
    asks[1].sign();
    await tick();
    expect(second.of("AUTH")).toEqual([["AUTH", ev("auth-two")]]);
    second.from(["OK", "auth-two", true, ""]);
    expect(said.at(-1)).toEqual({ status: "ready" });
  });

  it("a relay that asks anew each hour keeps its connection", async () => {
    const [sock] = FakeSocket.all;
    for (let n = 0; n < 8; n++) {
      sock.from(["AUTH", `c${n}`]);
      asks[n]!.sign();
      await tick();
      sock.from(["OK", `auth-c${n}`, true, ""]);
      await tick(3600_000);
    }
    expect(sock.of("AUTH")).toHaveLength(8);
    expect(sock.closed).toBe(false);
  });

  it("a late refusal for a dropped socket leaves the new one alone", async () => {
    FakeSocket.all[0].from(["AUTH", "one"]);
    FakeSocket.all[0].onclose?.();
    await tick(1100);
    asks[0].refuse("locked");
    await tick();
    expect(FakeSocket.all[1].closed).toBe(false);
    expect(said.at(-1)).toEqual({ status: "connecting" });
  });

  it("signs once at a time: the same challenge again is one sign-in, a newer one takes its place, and what is subscribed goes once", async () => {
    const [sock] = FakeSocket.all;
    conn.subscribe("a", [{ kinds: [9] }], () => {}, () => {}, () => {});
    for (const c of ["one", "one", "two", "three"]) sock.from(["AUTH", c]);
    expect(asks.map((a) => a.challenge)).toEqual(["one"]);
    asks[0].sign();
    await tick();
    expect(asks.map((a) => a.challenge)).toEqual(["one", "three"]);
    asks[1].sign();
    await tick();
    expect(sock.of("AUTH")).toEqual([["AUTH", ev("auth-three")]]);
    sock.from(["OK", "auth-three", true, ""]);
    sock.from(["AUTH", "three"]);
    sock.from(["AUTH", "four"]);
    asks[2].sign();
    await tick();
    sock.from(["OK", "auth-four", true, ""]);
    await tick();
    expect(sock.of("REQ")).toHaveLength(1);
  });

  it("a refusal of a sign-in a newer challenge has replaced leaves the socket to that one's", async () => {
    const [sock] = FakeSocket.all;
    const posted = conn.publish(ev("post"));
    sock.from(["AUTH", "one"]);
    asks[0].sign();
    await tick();
    sock.from(["AUTH", "two"]);
    sock.from(["OK", "auth-one", false, "auth-required: challenge expired"]);
    await tick();
    expect(sock.closed).toBe(false);
    asks[1].sign();
    await tick();
    expect(sock.of("AUTH")).toEqual([["AUTH", ev("auth-one")], ["AUTH", ev("auth-two")]]);
    sock.from(["OK", "auth-two", true, ""]);
    expect(said.at(-1)).toEqual({ status: "ready" });
    sock.from(["OK", "post", true, ""]);
    await expect(posted).resolves.toMatchObject({ ok: true });
  });

  it("the relay taking a sign-in a newer challenge replaced still signs the socket in", async () => {
    const [sock] = FakeSocket.all;
    sock.from(["AUTH", "one"]);
    asks[0].sign();
    await tick();
    sock.from(["AUTH", "two"]);
    asks[1].sign();
    await tick();
    sock.from(["AUTH", "three"]);
    sock.from(["OK", "auth-one", true, ""]);
    expect(said.at(-1)).toEqual({ status: "ready" });
    // (and the newer one refused then leaves the signed-in socket alone)
    asks[2].sign();
    await tick();
    sock.from(["OK", "auth-three", false, "auth-required: already signed in"]);
    expect(sock.closed).toBe(false);
  });

  it("a replaced sign-in taken after the newer one: a later sign-in refused still drops the socket", async () => {
    const [sock] = FakeSocket.all;
    sock.from(["AUTH", "one"]);
    asks[0].sign();
    await tick();
    sock.from(["AUTH", "two"]);
    asks[1].sign();
    await tick();
    sock.from(["OK", "auth-two", true, ""]);
    sock.from(["OK", "auth-one", true, ""]);
    sock.from(["AUTH", "three"]);
    asks[2].sign();
    await tick();
    sock.from(["OK", "auth-three", false, "restricted"]);
    expect(sock.closed).toBe(true);
  });

  it("a relay that keeps on asking is left after a few, not signed for without end", async () => {
    const [sock] = FakeSocket.all;
    for (let n = 0; n < 20; n++) { sock.from(["AUTH", `c${n}`]); asks.at(-1)?.sign(); await tick(); }
    expect(asks.length).toBeLessThanOrEqual(5);
    expect(sock.closed).toBe(true);
  });

  it.each(["the key refuses", "the relay refuses"])("%s: the post waiting is told at once, the socket is closed, and it is tried again after a pause", async (who) => {
    const [sock] = FakeSocket.all;
    const posted = conn.publish(ev("post"));
    sock.from(["AUTH", "one"]);
    if (who === "the key refuses") asks[0].refuse("locked"); else { asks[0].sign(); await tick(); sock.from(["OK", "auth-one", false, "restricted"]); }
    await tick();
    await expect(Promise.race([posted, Promise.resolve("still waiting")])).resolves.toMatchObject({ ok: false, message: expect.stringMatching(/locked|restricted/) });
    expect(sock.closed).toBe(true);
    expect(said.at(-1)).toMatchObject({ status: "closed", why: expect.stringMatching(/locked|restricted/) });
    expect(FakeSocket.all).toHaveLength(1);
    await tick(1100);
    // the next connection signs in, and the post told it failed never goes out
    const next = FakeSocket.all[1];
    next.from(["AUTH", "one"]);
    asks[1].sign();
    await tick();
    next.from(["OK", "auth-one", true, ""]);
    await tick();
    expect(said.at(-1)).toEqual({ status: "ready" });
    expect(next.of("EVENT")).toEqual([]);
  });
});
