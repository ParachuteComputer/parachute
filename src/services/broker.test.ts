// The broker over a relay that asks for sign-in, with a stand-in socket and a stand-in native side (the real ones are
// tested in e2e/services.spec.ts and src-tauri/tests). What is held here: a subscription made before the sign-in goes
// out once; a live subscription stays open however many events pass through it; nothing connects after close.
import { describe, expect, it, vi } from "vitest";
import { APPROVAL_GOES_AT_ONCE, createBroker, NEEDS_PRESS, NOT_APPROVED, ONE_AT_A_TIME, TAP_AGAIN, type Allowance, type ApprovalAsk, type Shell } from "./broker";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools/pure";
import type { CardRow, Native, SignedEvent } from "./native";
import type { Service } from "../applet/services";

class FakeSocket {
  static all: FakeSocket[] = [];
  /** the network away: a new socket closes without opening; `hang`: it neither opens nor closes */
  static refuse = false;
  static hang = false;
  sent: unknown[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((m: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  opened = false;
  constructor(public url: string) { FakeSocket.all.push(this); if (!FakeSocket.hang) setTimeout(() => { if (FakeSocket.refuse) this.onclose?.(); else { this.opened = true; this.onopen?.(); } }, 0); }
  send(s: string) { this.sent.push(JSON.parse(s)); }
  close() { setTimeout(() => this.onclose?.(), 0); }
  from(m: unknown) { this.onmessage?.({ data: JSON.stringify(m) }); }
  reqs() { return this.sent.filter((m) => Array.isArray(m) && m[0] === "REQ") as unknown[][]; }
}
const ev = (id: string): SignedEvent => ({ id, pubkey: "b".repeat(64), created_at: 1, kind: 9, tags: [["h", "r"]], content: "x", sig: "s" });
const native = (): Native => ({
  open: async () => ({ pubkey: "a".repeat(64) }), close: async () => {},
  relayAuth: async () => ({ ...ev("auth"), kind: 22242 }), signEvent: async (_s, _v, t) => ({ ...ev("e"), ...t, pubkey: "a".repeat(64) }),
  http: async () => ({ status: 200, headers: {}, body: "" }), upload: async () => ({}), cleanImage: async (b) => b, media: async () => ({ type: "", body: "" }),
  privateOpen: async () => "", privateSave: async () => ev("p"), tokenSet: async () => {}, tokenHas: async () => false, log: async () => [],
  oauthBegin: async () => "", oauthFinish: async () => ({ state: null, ok: false, code: null, message: null }), oauthStop: async () => {}, oauthStatus: async () => false, oauthRevoke: async () => ({ held: false, remote: true, host: "" }), oauthForget: async () => [],
  cardView: async (_s, _v, e) => ({ kind: null, event_id: e.id, refused: "no", rows: [] }), cardAnswer: async () => ({ wraps: [], graced: false, summary: "" }), cardSent: async () => {},
  cardSummary: async () => ({ title: "Approve a credential", reason: "Uni: x." }), cardQueue: async () => [], cardAnswerAll: async () => { throw new Error("no"); },
  secretView: async () => { throw new Error("no"); }, secretSend: async () => ev("w"), secretForget: async () => ev("w"), cardTrust: async () => {},
  keyring: async () => ({ everyday: "", approval: "", same: true, seal_pub: "", approvers: [] }),
  approvalSign: async () => { throw new Error("no"); }, passcodeSet: async () => {}, pinConfirmWith: async () => {}, pinReset: async () => {},
  levelsStatus: async () => { throw new Error("no"); }, levelsRaise: async () => { throw new Error("no"); }, levelsLower: async () => { throw new Error("no"); },
  levelsAdopt: async () => { throw new Error("no"); }, idleTouch: async () => { throw new Error("no"); }, idleUnlock: async () => { throw new Error("no"); }, idleLockNow: async () => { throw new Error("no"); },
});
const relay: Service = { id: "rooms", kind: "nostr-relay", url: "wss://relay.example", publish: [9], media: false, private: [] };
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** every broker a test made: closed before the next test's, so none of them reconnects into another test */
const made: { close(): void }[] = [];
function setup(n: Native = native(), services: Service[] = [relay]) {
  made.splice(0).forEach((x) => x.close());
  FakeSocket.all = []; FakeSocket.refuse = false; FakeSocket.hang = false;
  const emitted: { event: string; data: any }[] = [];
  const b = createBroker({ native: n, session: "s", applet: { name: "Rooms", subject: "v\u0000n" }, services, hubs: [], emit: (event, data) => emitted.push({ event, data }), socket: (u) => new FakeSocket(u) as unknown as WebSocket });
  made.push(b);
  return { b, emitted };
}
async function signIn(sock: FakeSocket, wait: () => Promise<unknown> = () => tick()) {
  sock.from(["AUTH", "challenge"]);
  await wait();
  sock.from(["OK", "auth", true, ""]);
}

describe("what the broker asks the shell to sign", () => {
  it("refuses a bot's /approve in any kind it declared, without the approvals grant, before anything is signed", async () => {
    const n = native();
    const signEvent = vi.spyOn(n, "signEvent");
    const { b } = setup(n, [{ ...relay, publish: [1, 9, 40003] } as Service]);
    for (const kind of [9, 40003, 1]) {
      await expect(b.publish({ service: "rooms", event: { kind, content: "/approve", tags: [["h", "r"]] } }), `kind ${kind}`).rejects.toMatchObject({ code: "not_granted" });
    }
    await expect(b.publish({ service: "rooms", event: { kind: 27235, content: "", tags: [] } })).rejects.toMatchObject({ code: "out_of_scope" });
    expect(signEvent).not.toHaveBeenCalled();
  });
});

describe("a post signed before, sent as it is (a retry keeps its id: T-476)", () => {
  const sk = generateSecretKey();
  const real = (): Native => ({ ...native(), open: async () => ({ pubkey: getPublicKey(sk) }), signEvent: async (_s, _v, t) => finalizeEvent({ ...t, created_at: Math.floor(Date.now() / 1000) }, sk) as SignedEvent });
  const sent = (sock: FakeSocket) => sock.sent.filter((m) => Array.isArray(m) && m[0] === "EVENT").map((m) => (m as [string, SignedEvent])[1]);

  it("signs without sending; publishing that event sends it whole, and again on a retry, the same id each time", async () => {
    const { b } = setup(real());
    b.subscribe({ service: "rooms", sub: "a", filters: [{ kinds: [9] }] });
    await tick();
    const sock = FakeSocket.all[0];
    await signIn(sock);
    const ev = await b.sign({ service: "rooms", event: { kind: 9, content: "kept", tags: [["h", "r"]] } });
    await tick(5);
    expect(sent(sock)).toHaveLength(0);
    const first = b.publish({ service: "rooms", event: { ...ev } });
    await tick(5);
    sock.from(["OK", ev.id, false, "error: try later"]);
    await expect(first).resolves.toMatchObject({ ok: false });
    const second = b.publish({ service: "rooms", event: { ...ev } });
    await tick(5);
    sock.from(["OK", ev.id, true, "duplicate:"]);
    await expect(second).resolves.toMatchObject({ ok: true, id: ev.id });
    expect(sent(sock).map((e) => e.id)).toEqual([ev.id, ev.id]);
    expect(sent(sock)[1]).toMatchObject({ id: ev.id, pubkey: ev.pubkey, created_at: ev.created_at, kind: 9, content: "kept", tags: ev.tags, sig: ev.sig });
  });

  it("refuses one changed after signing, another key's, one outside its kinds, or one with more than an event's fields", async () => {
    const { b } = setup(real());
    const ev = await b.sign({ service: "rooms", event: { kind: 9, content: "kept", tags: [["h", "r"]] } });
    await expect(b.publish({ service: "rooms", event: { ...ev, content: "changed" } })).rejects.toMatchObject({ code: "out_of_scope" });
    const other = finalizeEvent({ kind: 9, created_at: Math.floor(Date.now() / 1000), content: "theirs", tags: [["h", "r"]] }, generateSecretKey());
    await expect(b.publish({ service: "rooms", event: other })).rejects.toMatchObject({ code: "out_of_scope" });
    const reaction = finalizeEvent({ kind: 7, created_at: Math.floor(Date.now() / 1000), content: "+", tags: [["h", "r"]] }, sk);
    await expect(b.publish({ service: "rooms", event: reaction })).rejects.toMatchObject({ code: "out_of_scope" });
    await expect(b.publish({ service: "rooms", event: { ...ev, extra: 1 } })).rejects.toMatchObject({ code: "bad_params" });
  });

  it("deletes the person's own message, never their room admin: a room they made, a member added, a room changed", async () => {
    const { b } = setup(real(), [{ ...relay, publish: [5, 9, 9000, 9002, 9007] } as Service]);
    b.subscribe({ service: "rooms", sub: "a", filters: [{ kinds: [9] }] });
    await tick();
    const sock = FakeSocket.all[0];
    await signIn(sock);
    for (const kind of [9007, 9000, 9002, 9]) {
      const mine = finalizeEvent({ kind, created_at: Math.floor(Date.now() / 1000), content: "", tags: [["h", "r"]] }, sk);
      const deletion = b.sign({ service: "rooms", event: { kind: 5, content: "", tags: [["e", mine.id]] } });
      await tick(5);
      const req = sock.reqs().at(-1)!;
      expect(req[2], `kind ${kind}`).toEqual({ ids: [mine.id] });
      sock.from(["EVENT", req[1], mine]);
      sock.from(["EOSE", req[1]]);
      if (kind === 9) await expect(deletion).resolves.toMatchObject({ kind: 5, tags: [["e", mine.id]] });
      else await expect(deletion, `kind ${kind}`).rejects.toMatchObject({ code: "out_of_scope" });
    }
  });

  it("a bot's /approve is never signed to keep (it could go later, untapped); one handed back signed needs a tap every time", async () => {
    const svc: Service = { ...relay, approvals: { from: ["c".repeat(64)] } } as Service;
    let taps = 0;
    const shell: Shell = { tap: () => (taps-- > 0 ? true as const : false), secret: async () => null, say: () => {}, trust: async () => null, passcode: async () => null, approve: async () => "busy", cancelled: () => {} };
    FakeSocket.all = []; FakeSocket.refuse = false;
    const b = createBroker({ native: real(), session: "s", applet: { name: "Rooms", subject: "v\u0000n" }, services: [svc], hubs: [], emit: () => {}, socket: (u) => new FakeSocket(u) as unknown as WebSocket, shell });
    made.push(b);
    taps = 1;
    await expect(b.sign({ service: "rooms", event: { kind: 9, content: "/approve", tags: [["h", "r"]] } })).rejects.toMatchObject({ code: "not_granted", message: APPROVAL_GOES_AT_ONCE });
    await expect(b.sign({ service: "rooms", event: { kind: 9, content: "@Uni /deny", tags: [["h", "r"]] } })).rejects.toMatchObject({ code: "not_granted" });
    // signed and sent at its tap, as before
    taps = 1;
    const first = b.publish({ service: "rooms", event: { kind: 9, content: "/approve", tags: [["h", "r"]] } });
    await tick(5);
    const sock = FakeSocket.all[0];
    await signIn(sock);
    await tick(5);
    const ev = sent(sock)[0];
    sock.from(["OK", ev.id, false, "error: try later"]);
    await expect(first).resolves.toMatchObject({ ok: false });
    // that event handed back to go again: a tap again, each time
    await expect(b.publish({ service: "rooms", event: { ...ev } })).rejects.toMatchObject({ code: "not_granted" });
    taps = 1;
    void b.publish({ service: "rooms", event: { ...ev } });
    await tick(5);
    expect(sent(sock).map((e) => e.id)).toEqual([ev.id, ev.id]);
  });
});

describe("the broker's relay connection", () => {
  it("sends a subscription made before the sign-in once, after it", async () => {
    const { b } = setup();
    b.subscribe({ service: "rooms", subs: [{ sub: "a", filters: [{ kinds: [9], "#h": ["r"] }] }, { sub: "b", filters: [{ kinds: [9], "#h": ["q"] }] }] });
    await tick();
    const sock = FakeSocket.all[0];
    expect(sock.reqs()).toHaveLength(0);
    await signIn(sock);
    expect(sock.reqs().map((r) => r[1])).toEqual(["a:a", "a:b"]);
  });

  it("keeps a live subscription open however many events pass, the frame getting them in batches", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { b, emitted } = setup();
      b.subscribe({ service: "rooms", sub: "live", filters: [{ kinds: [9], "#h": ["r"] }] });
      await vi.advanceTimersByTimeAsync(1);
      const sock = FakeSocket.all[0];
      await signIn(sock, () => vi.advanceTimersByTimeAsync(1));
      await vi.advanceTimersByTimeAsync(1);
      sock.from(["EOSE", "a:live"]);
      for (let i = 0; i < 12_000; i++) { sock.from(["EVENT", "a:live", ev(`e${i}`)]); if (i % 100 === 0) await vi.advanceTimersByTimeAsync(60); }
      await vi.advanceTimersByTimeAsync(60);
      const got = emitted.filter((x) => x.event === "services.events").flatMap((x) => x.data.events);
      expect(got).toHaveLength(12_000);
      expect(emitted.some((x) => x.event === "services.status" && x.data.status === "closed")).toBe(false);
      expect(sock.sent.some((m) => Array.isArray(m) && m[0] === "CLOSE")).toBe(false);
      expect(Math.max(...emitted.filter((x) => x.event === "services.events").map((x) => x.data.events.length))).toBeLessThanOrEqual(200);
    } finally { vi.useRealTimers(); }
  });

  it("makes no connection after close, for a call that was on its way", async () => {
    const { b } = setup();
    const query = b.query({ service: "rooms", filters: [{ kinds: [9] }] });
    await tick();
    b.close();
    await expect(b.publish({ service: "rooms", event: { kind: 9, content: "late", tags: [["h", "r"]] } })).rejects.toThrow(/closed/);
    const before = FakeSocket.all.length;
    await tick(5);
    expect(FakeSocket.all.length).toBe(before);
    void query;
  });

  it("sends nothing before a slow sign-in finishes (the relay asked for one)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const slow = native();
      slow.relayAuth = () => new Promise((r) => setTimeout(() => r({ ...ev("auth"), kind: 22242 }), 6000));
      const { b } = setup(slow);
      b.subscribe({ service: "rooms", sub: "a", filters: [{ kinds: [9] }] });
      await vi.advanceTimersByTimeAsync(1);
      const sock = FakeSocket.all[0];
      sock.from(["AUTH", "challenge"]);
      await vi.advanceTimersByTimeAsync(5000);
      expect(sock.reqs()).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(1500);
      sock.from(["OK", "auth", true, ""]);
      expect(sock.reqs()).toHaveLength(1);
    } finally { vi.useRealTimers(); }
  });

  it("sends a post in flight again, the same event, when a dropped connection comes back, and resolves it on that OK (T-476)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { b } = setup();
      b.subscribe({ service: "rooms", sub: "a", filters: [{ kinds: [9] }] });
      await vi.advanceTimersByTimeAsync(1);
      const first = FakeSocket.all[0];
      await signIn(first, () => vi.advanceTimersByTimeAsync(1));
      const posted = b.publish({ service: "rooms", event: { kind: 9, content: "hello", tags: [["h", "r"]] } });
      await vi.advanceTimersByTimeAsync(1);
      const sent = first.sent.find((m) => Array.isArray(m) && m[0] === "EVENT") as [string, SignedEvent];
      expect(sent).toBeTruthy();
      // the connection drops before the relay's OK (Aaron's "connection closed"): not told it failed
      first.onclose?.();
      let told: unknown = null;
      void posted.then((r) => { told = r; });
      await vi.advanceTimersByTimeAsync(1100);
      expect(told).toBeNull();
      const second = FakeSocket.all[1];
      await signIn(second, () => vi.advanceTimersByTimeAsync(1));
      await vi.advanceTimersByTimeAsync(1);
      const again = second.sent.filter((m) => Array.isArray(m) && m[0] === "EVENT") as [string, SignedEvent][];
      expect(again).toHaveLength(1);
      expect(JSON.stringify(again[0][1])).toBe(JSON.stringify(sent[1]));
      // the relay had it from the first time
      second.from(["OK", sent[1].id, true, "duplicate:"]);
      await expect(posted).resolves.toMatchObject({ ok: true, id: sent[1].id });
    } finally { vi.useRealTimers(); }
  });

  it("the same event published twice while it waits: one send, and both are told its answer (a second tap)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const n = native();
      n.signEvent = async (_s, _v, t) => ({ ...ev("same"), ...t, pubkey: "a".repeat(64) });
      const { b } = setup(n);
      const one = b.publish({ service: "rooms", event: { kind: 9, content: "hi", tags: [["h", "r"]] } });
      const two = b.publish({ service: "rooms", event: { kind: 9, content: "hi", tags: [["h", "r"]] } });
      await vi.advanceTimersByTimeAsync(1);
      FakeSocket.refuse = true;
      FakeSocket.all[0].onclose?.();
      await vi.advanceTimersByTimeAsync(15_500);
      await expect(one).resolves.toMatchObject({ ok: false });
      await expect(two).resolves.toMatchObject({ ok: false });
      FakeSocket.refuse = false;
      const three = b.publish({ service: "rooms", event: { kind: 9, content: "hi", tags: [["h", "r"]] } });
      const four = b.publish({ service: "rooms", event: { kind: 9, content: "hi", tags: [["h", "r"]] } });
      await vi.advanceTimersByTimeAsync(10);
      const sock = FakeSocket.all[FakeSocket.all.length - 1];
      await signIn(sock, () => vi.advanceTimersByTimeAsync(1));
      await vi.advanceTimersByTimeAsync(1);
      expect(sock.sent.filter((m) => Array.isArray(m) && m[0] === "EVENT")).toHaveLength(1);
      sock.from(["OK", "same", true, ""]);
      await expect(three).resolves.toMatchObject({ ok: true });
      await expect(four).resolves.toMatchObject({ ok: true });
    } finally { vi.useRealTimers(); }
  });

  it("doesn't send later a post told it failed: the connection didn't come back within its wait", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { b } = setup();
      const posted = b.publish({ service: "rooms", event: { kind: 9, content: "hello", tags: [["h", "r"]] } });
      await vi.advanceTimersByTimeAsync(1);
      FakeSocket.refuse = true;
      FakeSocket.all[0].onclose?.();
      await vi.advanceTimersByTimeAsync(15_500);
      await expect(posted).resolves.toMatchObject({ ok: false, message: "can't reach the relay" });
      FakeSocket.refuse = false;
      await vi.advanceTimersByTimeAsync(31_000);
      const back = FakeSocket.all[FakeSocket.all.length - 1];
      await signIn(back, () => vi.advanceTimersByTimeAsync(1));
      await vi.advanceTimersByTimeAsync(1);
      expect(back.sent.some((m) => Array.isArray(m) && m[0] === "EVENT")).toBe(false);
    } finally { vi.useRealTimers(); }
  });

  it("woken (the network back, the app in front), connects at once instead of waiting out its pause; a post does too", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { b } = setup();
      b.subscribe({ service: "rooms", sub: "a", filters: [{ kinds: [9] }] });
      await vi.advanceTimersByTimeAsync(1);
      FakeSocket.refuse = true;
      FakeSocket.all[0].onclose?.();
      // a few tries while away: the pause grows to 8 s
      await vi.advanceTimersByTimeAsync(1000 + 2000 + 4000 + 10);
      const tries = FakeSocket.all.length;
      FakeSocket.refuse = false;
      window.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(1);
      expect(FakeSocket.all.length).toBe(tries + 1);
      await signIn(FakeSocket.all[tries], () => vi.advanceTimersByTimeAsync(1));
      expect(FakeSocket.all[tries].reqs().map((r) => r[1])).toEqual(["a:a"]);
      // away again, then a post: it doesn't wait for the pause either
      FakeSocket.refuse = true;
      FakeSocket.all[tries].onclose?.();
      await vi.advanceTimersByTimeAsync(1000 + 2000 + 10);
      FakeSocket.refuse = false;
      const n = FakeSocket.all.length;
      void b.publish({ service: "rooms", event: { kind: 9, content: "now", tags: [["h", "r"]] } });
      await vi.advanceTimersByTimeAsync(1);
      expect(FakeSocket.all.length).toBe(n + 1);
    } finally { vi.useRealTimers(); }
  });

  it("back in front after a while, an open connection that gives no sign of life is dropped for a new one; the post goes on it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const vis = vi.spyOn(document, "visibilityState", "get");
    try {
      const { b } = setup();
      b.subscribe({ service: "rooms", sub: "a", filters: [{ kinds: [9] }] });
      await vi.advanceTimersByTimeAsync(1);
      const first = FakeSocket.all[0];
      await signIn(first, () => vi.advanceTimersByTimeAsync(1));
      vis.mockReturnValue("hidden"); document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(60_000);
      // the socket died while the phone slept: it says nothing, and sending on it goes nowhere
      vis.mockReturnValue("visible"); document.dispatchEvent(new Event("visibilitychange"));
      const probe = first.reqs().at(-1)!;
      expect(probe[2]).toMatchObject({ limit: 1 });
      const posted = b.publish({ service: "rooms", event: { kind: 9, content: "after waking", tags: [["h", "r"]] } });
      await vi.advanceTimersByTimeAsync(4010);
      const second = FakeSocket.all[1];
      expect(second).toBeTruthy();
      await vi.advanceTimersByTimeAsync(1);
      await signIn(second, () => vi.advanceTimersByTimeAsync(1));
      await vi.advanceTimersByTimeAsync(1);
      const ev = second.sent.find((m) => Array.isArray(m) && m[0] === "EVENT") as [string, SignedEvent];
      expect(ev[1].content).toBe("after waking");
      second.from(["OK", ev[1].id, true, ""]);
      await expect(posted).resolves.toMatchObject({ ok: true });
    } finally { vis.mockRestore(); vi.useRealTimers(); }
  });

  it("a socket that never opens (the network changed under it) is given up after 10 s and tried again; the network back gives it up at once", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { b } = setup();
      FakeSocket.hang = true;
      b.subscribe({ service: "rooms", sub: "a", filters: [{ kinds: [9] }] });
      await vi.advanceTimersByTimeAsync(9000);
      expect(FakeSocket.all).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1000 + 1000 + 10);
      expect(FakeSocket.all).toHaveLength(2);
      FakeSocket.hang = false;
      window.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(5);
      expect(FakeSocket.all).toHaveLength(3);
      await signIn(FakeSocket.all[2], () => vi.advanceTimersByTimeAsync(1));
      expect(FakeSocket.all[2].reqs().map((r) => r[1])).toContain("a:a");
    } finally { vi.useRealTimers(); }
  });

  it("a post with no answer on an open socket asks it for a sign of life; a busy relay's CLOSED to that ask counts as one", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { b } = setup();
      b.subscribe({ service: "rooms", sub: "a", filters: [{ kinds: [9] }] });
      await vi.advanceTimersByTimeAsync(1);
      const sock = FakeSocket.all[0];
      await signIn(sock, () => vi.advanceTimersByTimeAsync(1));
      const posted = b.publish({ service: "rooms", event: { kind: 9, content: "into the void", tags: [["h", "r"]] } });
      await vi.advanceTimersByTimeAsync(15_100);
      await expect(posted).resolves.toMatchObject({ ok: false, message: "no answer from the relay" });
      const probe = sock.reqs().at(-1)!;
      expect(probe[2]).toMatchObject({ limit: 1 });
      sock.from(["CLOSED", probe[1], "rate-limited: slow down"]);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(FakeSocket.all).toHaveLength(1);
    } finally { vi.useRealTimers(); }
  });

  it("a relay that lets the socket open and then closes it before any sign-in is asked less and less often, not each second", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      const { b } = setup();
      b.subscribe({ service: "rooms", sub: "a", filters: [{ kinds: [9] }] });
      // each socket opens, then the relay closes it at once
      for (let t = 0; t < 31_000; t += 100) {
        await vi.advanceTimersByTimeAsync(100);
        const last = FakeSocket.all[FakeSocket.all.length - 1];
        if (last?.opened && !(last as unknown as { shut?: boolean }).shut) { (last as unknown as { shut: boolean }).shut = true; last.onclose?.(); }
      }
      // 1 + 2 + 4 + 8 + 16 s of pauses: six sockets in 31 s, where resetting at each open would make about thirty
      expect(FakeSocket.all.length).toBeLessThanOrEqual(6);
    } finally { vi.useRealTimers(); }
  });

  it("an open connection that answers the sign-of-life is kept", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const vis = vi.spyOn(document, "visibilityState", "get");
    try {
      const { b } = setup();
      b.subscribe({ service: "rooms", sub: "a", filters: [{ kinds: [9] }] });
      await vi.advanceTimersByTimeAsync(1);
      const first = FakeSocket.all[0];
      await signIn(first, () => vi.advanceTimersByTimeAsync(1));
      vis.mockReturnValue("hidden"); document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(60_000);
      vis.mockReturnValue("visible"); document.dispatchEvent(new Event("visibilitychange"));
      first.from(["EOSE", first.reqs().at(-1)![1]]);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(FakeSocket.all).toHaveLength(1);
    } finally { vis.mockRestore(); vi.useRealTimers(); }
  });

  it("doesn't send a post queued behind a sign-in the relay refused, nor one it said had timed out", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const slow = native();
      slow.relayAuth = () => new Promise((r) => setTimeout(() => r({ ...ev("auth"), kind: 22242 }), 17_000));
      const { b } = setup(slow);
      const late = b.publish({ service: "rooms", event: { kind: 9, content: "late", tags: [["h", "r"]] } });
      await vi.advanceTimersByTimeAsync(1);
      const sock = FakeSocket.all[0];
      sock.from(["AUTH", "challenge"]);
      // the sign-in takes longer than a post waits: it is told it failed
      await vi.advanceTimersByTimeAsync(15_500);
      await expect(late).resolves.toMatchObject({ ok: false });
      await vi.advanceTimersByTimeAsync(2000);
      const refused = b.publish({ service: "rooms", event: { kind: 9, content: "refused", tags: [["h", "r"]] } });
      await vi.advanceTimersByTimeAsync(1);
      sock.from(["OK", "auth", false, "restricted: not a member"]);
      await expect(refused).resolves.toMatchObject({ ok: false });
      // a later sign-in on this connection sends neither
      sock.from(["OK", "auth", true, ""]);
      expect(sock.sent.some((m) => Array.isArray(m) && m[0] === "EVENT")).toBe(false);
    } finally { vi.useRealTimers(); }
  });

  it("keeps under a relay's rate: a burst, then paced; a post goes before waiting subscriptions", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      const { b } = setup();
      b.subscribe({ service: "rooms", subs: Array.from({ length: 40 }, (_, i) => ({ sub: `r${i}`, filters: [{ kinds: [9], "#h": [`room-${i}`] }] })) });
      b.subscribe({ service: "rooms", subs: Array.from({ length: 30 }, (_, i) => ({ sub: `q${i}`, filters: [{ kinds: [9], "#h": [`more-${i}`] }] })) });
      await vi.advanceTimersByTimeAsync(1);
      const sock = FakeSocket.all[0];
      await signIn(sock, () => vi.advanceTimersByTimeAsync(1));
      expect(sock.reqs()).toHaveLength(10);
      const posted = b.publish({ service: "rooms", event: { kind: 9, content: "now", tags: [["h", "room-0"]] } });
      await vi.advanceTimersByTimeAsync(200);
      // the next message out is the post, ahead of the 40 subscriptions still waiting
      const after = sock.sent.slice(sock.sent.findIndex((m) => Array.isArray(m) && m[0] === "REQ") + 10);
      expect(after[0]).toMatchObject(["EVENT", { content: "now" }]);
      sock.from(["OK", (after[0] as unknown[] as [string, { id: string }])[1].id, true, ""]);
      await expect(posted).resolves.toMatchObject({ ok: true });
      // at most 45 counted messages in any 5 s (Buzz allows 50 a person, in a fixed window): checked over the whole run
      const at: number[] = [];
      const send = sock.send.bind(sock);
      sock.send = (x: string) => { if (/^\["(REQ|EVENT)"/.test(x)) at.push(Date.now()); send(x); };
      await vi.advanceTimersByTimeAsync(15_000);
      expect(sock.reqs()).toHaveLength(70);
      const all = [...Array(10 + 1).fill(0), ...at]; // the burst and the post went out at the start
      for (const t0 of at) expect(all.filter((t) => t >= t0 - 5000 && t <= t0).length).toBeLessThanOrEqual(45);
    } finally { vi.useRealTimers(); }
  });

  it("never closes a subscription the relay hasn't been sent yet (its CLOSE would overtake its REQ)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      const { b } = setup();
      b.subscribe({ service: "rooms", subs: Array.from({ length: 20 }, (_, i) => ({ sub: `r${i}`, filters: [{ kinds: [9], "#h": [`room-${i}`] }] })) });
      await vi.advanceTimersByTimeAsync(1);
      const sock = FakeSocket.all[0];
      await signIn(sock, () => vi.advanceTimersByTimeAsync(1));
      b.unsubscribe({ service: "rooms", subs: ["r0", "r19"] });
      await vi.advanceTimersByTimeAsync(5000);
      const ids = (t: string) => sock.sent.filter((m) => Array.isArray(m) && m[0] === t).map((m) => (m as string[])[1]);
      expect(ids("CLOSE")).toEqual(["a:r0"]);
      expect(ids("REQ")).not.toContain("a:r19");
      expect(ids("REQ")).toHaveLength(19);
    } finally { vi.useRealTimers(); }
  });

  it("sends a one-time read ahead of live subscriptions still waiting to go out", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      const { b } = setup();
      b.subscribe({ service: "rooms", subs: Array.from({ length: 40 }, (_, i) => ({ sub: `r${i}`, filters: [{ kinds: [9], "#h": [`room-${i}`] }] })) });
      await vi.advanceTimersByTimeAsync(1);
      const sock = FakeSocket.all[0];
      await signIn(sock, () => vi.advanceTimersByTimeAsync(1));
      void b.query({ service: "rooms", filters: [{ kinds: [9], "#h": ["opened-room"], limit: 150 }] });
      await vi.advanceTimersByTimeAsync(200);
      const reqs = sock.reqs();
      expect(reqs.findIndex((r) => JSON.stringify(r).includes("opened-room"))).toBe(10);
    } finally { vi.useRealTimers(); }
  });
});

describe("a tap that already paid (T-765)", () => {
  // The shell's taps, as views/ShellSheets.tsx `useTaps` keeps them, on a clock the test moves: one live tap, good for
  // one approve and one deny; spent, the shell's own sheet asks (`answers`: what the person presses on it, in turn);
  // a press on a sheet or a cancelled unlock restarts the tap's 5 seconds, and a no shuts the sheet for them.
  const shellOf = (answers: ("yes" | "all" | "no")[] = []) => {
    let now = 0;
    const spent: Record<Allowance, number> = { approve: -Infinity, deny: -Infinity };
    let shut = -Infinity, open = false;
    const asked: ApprovalAsk[] = [];
    const pressed = (no: boolean) => { spent.approve = spent.deny = now; if (no) shut = now; };
    const shell: Shell = {
      tap: (a = "approve") => { if (now - spent[a] >= 5000) { spent[a] = now; return true; } return now - shut < 5000 ? "again" : "spent"; },
      approve: async (v) => {
        if (open) return "busy";
        open = true; asked.push(v);
        await new Promise((r) => setTimeout(r, 0));
        open = false;
        const x = answers.shift() ?? "no";
        pressed(x === "no");
        return x;
      },
      cancelled: () => pressed(true),
      secret: async () => null, say: () => {}, trust: async () => null, passcode: async () => null,
    };
    return { shell, asked, wait: (ms: number) => { now += ms; } };
  };
  const mail: Service = { id: "mail", kind: "http", url: "https://mail.example/mail/", auth: "nip98", approve: { field: "op", ops: ["send.approve"] } };
  const approve = { service: "mail", path: "op", method: "POST", body: JSON.stringify({ op: "send.approve", opId: "x" }) };
  const mailBroker = (n: Native, shell: Shell) => createBroker({ native: n, session: "s", applet: { name: "Mail", subject: "v\u0000m" }, services: [mail], hubs: [], emit: () => {}, shell });

  it("a second approve inside the tap's 5 seconds asks on the shell's own sheet, and its Approve pays: no wait", async () => {
    let calls = 0;
    const s = shellOf(["yes", "yes"]);
    const b = mailBroker({ ...native(), http: async () => { calls++; return { status: 200, headers: {}, body: "" }; } }, s.shell);
    await b.fetch(approve);
    expect(s.asked).toEqual([]);
    await b.fetch(approve);
    // the shell's words: the applet's name, the op as it named it and the host; never anything else the applet sent
    expect(s.asked).toEqual([{ applet: "Mail", act: "Approve", what: "Approve send.approve at mail.example, signed with your approval key." }]);
    // and the one after that asks again: every approval has its own press
    await b.fetch(approve);
    expect(s.asked).toHaveLength(2);
    expect(calls).toBe(3);
  });

  it("Cancel on that sheet sends nothing, and nothing asks again for 5 seconds (the old refusal)", async () => {
    let calls = 0;
    const s = shellOf(["no", "yes"]);
    const b = mailBroker({ ...native(), http: async () => { calls++; return { status: 200, headers: {}, body: "" }; } }, s.shell);
    await b.fetch(approve);
    await expect(b.fetch(approve)).rejects.toThrow(NOT_APPROVED);
    await expect(b.fetch(approve)).rejects.toThrow(TAP_AGAIN);
    s.wait(4900);
    await expect(b.fetch(approve)).rejects.toThrow(TAP_AGAIN);
    expect(s.asked).toHaveLength(1);
    expect(calls).toBe(1);
    // the 5 seconds over, a tap is a tap again
    s.wait(200);
    await b.fetch(approve);
    expect(calls).toBe(2);
  });

  it("a retry at once after a cancelled unlock says to tap again in a moment, and asks nothing", async () => {
    let calls = 0;
    const s = shellOf(["yes"]);
    const http: Native["http"] = async () => { calls++; throw { code: "unlock", message: "The device unlock was cancelled or failed." }; };
    const b = mailBroker({ ...native(), http }, s.shell);
    await expect(b.fetch(approve)).rejects.toMatchObject({ code: "unlock" });
    await expect(b.fetch(approve)).rejects.toThrow(TAP_AGAIN);
    expect(s.asked).toEqual([]);
    expect(calls).toBe(1);
  });

  it("a second call while the sheet is open is refused: one sheet at a time", async () => {
    let calls = 0;
    const s = shellOf(["yes"]);
    const b = mailBroker({ ...native(), http: async () => { calls++; return { status: 200, headers: {}, body: "" }; } }, s.shell);
    await b.fetch(approve);
    const [one, two] = await Promise.allSettled([b.fetch(approve), b.fetch(approve)]);
    expect(one.status).toBe("fulfilled");
    expect(two).toMatchObject({ status: "rejected", reason: { code: "not_granted", message: ONE_AT_A_TIME } });
    expect(s.asked).toHaveLength(1);
    expect(calls).toBe(2);
  });

  it("no tap at all still says it needs one", async () => {
    const s = shellOf(["yes"]);
    const b = mailBroker(native(), { ...s.shell, tap: () => false });
    await expect(b.fetch(approve)).rejects.toThrow("an approval needs your tap in the applet");
    expect(s.asked).toEqual([]);
  });

  describe("a card's answers", () => {
    const uni = generateSecretKey();
    const svc: Service = { ...relay, approvals: { from: [getPublicKey(uni)] } } as Service;
    const cardOf = (n: number) => finalizeEvent({ kind: 9, created_at: 1_700_000_000 + n, tags: [["h", "r"]], content: `card ${n}` }, uni) as SignedEvent;
    const rids = ["a".repeat(32)];
    const cards = (shell: Shell) => {
      const answers: string[] = [], summaries: string[] = [];
      const n: Native = { ...native(),
        cardAnswer: async (_s, _v, e, decision) => { answers.push(`${decision} ${e.content}`); return { wraps: [], graced: false, summary: "" }; },
        // Rust's words for the checked card (cards.rs svc_card_summary): the test's stand-in says which card and answer
        cardSummary: async (_s, _v, e, decision) => { summaries.push(`${decision} ${e.content}`); return { title: `${decision === "deny" ? "Deny" : "Approve"} a powerful credential`, reason: `Uni: ${e.content}.` }; } };
      const b = createBroker({ native: n, session: "s", applet: { name: "Rooms", subject: "v\u0000n" }, services: [svc], hubs: [], emit: () => {}, socket: (u) => new FakeSocket(u) as unknown as WebSocket, shell });
      made.push(b);
      return { b, answers, summaries };
    };
    const answer = (b: ReturnType<typeof cards>["b"], n: number, decision: "approve" | "deny") => b.answer({ service: "rooms", event: cardOf(n), decision, rids });

    it("a deny has its own allowance: it neither waits on an approve a moment ago nor uses the tap's approve up", async () => {
      const s = shellOf();
      const { b, answers } = cards(s.shell);
      await answer(b, 1, "approve");
      await answer(b, 2, "deny");
      expect(s.asked).toEqual([]);
      // and the other way round, on a later tap
      s.wait(5000);
      await answer(b, 3, "deny");
      await answer(b, 4, "approve");
      expect(s.asked).toEqual([]);
      expect(answers).toEqual(["approve card 1", "deny card 2", "deny card 3", "approve card 4"]);
    });

    it("a second approve, or a second deny, asks on the shell's sheet with Rust's summary of that card", async () => {
      const s = shellOf(["yes", "yes"]);
      const { b, answers, summaries } = cards(s.shell);
      await answer(b, 1, "approve");
      expect(summaries).toEqual([]); // a fresh tap reads no summary: the unlock prompt says it
      await answer(b, 2, "approve");
      expect(s.asked).toEqual([{ applet: "Rooms", act: "Approve", lead: "Approve a powerful credential", what: "Uni: card 2." }]);
      s.wait(5000);
      await answer(b, 3, "deny");
      await answer(b, 4, "deny");
      expect(s.asked[1]).toEqual({ applet: "Rooms", act: "Deny", lead: "Deny a powerful credential", what: "Uni: card 4." });
      expect(answers).toEqual(["approve card 1", "approve card 2", "deny card 3", "deny card 4"]);
    });

    it("a card Rust refuses to sum up is not asked about, and not answered", async () => {
      const s = shellOf(["yes"]);
      const b = createBroker({ native: { ...native(), cardSummary: async () => { throw { code: "refused", message: "Not signed by Uni." }; }, cardAnswer: async () => { throw new Error("must not answer"); } }, session: "s", applet: { name: "Rooms", subject: "v\u0000n" }, services: [svc], hubs: [], emit: () => {}, shell: { ...s.shell, tap: () => "spent" } });
      made.push(b);
      await expect(answer(b, 1, "approve")).rejects.toMatchObject({ code: "refused" });
      expect(s.asked).toEqual([]);
    });

    it("a spent tap goes straight to the shell's own sheet for trusting a key and for a secret", async () => {
      const s = shellOf();
      let trusts = 0, secrets = 0;
      const key = cardOf(9);
      const n: Native = { ...native(), cardView: async (_s, _v, e) => ({ kind: null, event_id: e.id, refused: "not trusted here", trust: e.pubkey, rows: [] }),
        secretView: async () => ({ requester: "Uni", rid: "r", name: "n", label: "l", purpose: "", store: "s", keep_days: 1, expires: 0 }) };
      const shell: Shell = { ...s.shell, trust: async () => { trusts++; return null; }, secret: async () => { secrets++; return null; } };
      const b = createBroker({ native: n, session: "s", applet: { name: "Rooms", subject: "v\u0000n" }, services: [svc], hubs: [], emit: () => {}, shell });
      made.push(b);
      await b.trust({ service: "rooms", event: key });
      await b.trust({ service: "rooms", event: key });
      await b.secret({ service: "rooms", event: key });
      expect([trusts, secrets]).toEqual([2, 1]);
      expect(s.asked).toEqual([]);
    });
  });

  it("a bot's second /approve asks on the shell's sheet, showing the message itself", async () => {
    const svc: Service = { ...relay, approvals: { from: ["c".repeat(64)] } } as Service;
    const s = shellOf(["no"]);
    FakeSocket.all = []; FakeSocket.refuse = false;
    const b = createBroker({ native: native(), session: "s", applet: { name: "Rooms", subject: "v\u0000n" }, services: [svc], hubs: [], emit: () => {}, socket: (u) => new FakeSocket(u) as unknown as WebSocket, shell: s.shell });
    made.push(b);
    void b.publish({ service: "rooms", event: { kind: 9, content: "/approve 1", tags: [["h", "r"]] } }).catch(() => {});
    await tick(5);
    await expect(b.publish({ service: "rooms", event: { kind: 9, content: "@Uni /deny 2", tags: [["h", "r"]] } })).rejects.toThrow(NOT_APPROVED);
    expect(s.asked).toEqual([{ applet: "Rooms", act: "Approve", what: "Send this message to relay.example, where a bot may take it as your approval:", quote: "@Uni /deny 2" }]);
    // a message the sheet couldn't show whole (too long, or with characters nobody sees) isn't asked about: it waits
    s.wait(6000);
    void b.publish({ service: "rooms", event: { kind: 9, content: "/approve 3", tags: [["h", "r"]] } }).catch(() => {});
    await tick(5);
    for (const content of [`${"\u200b".repeat(300)}/approve 4`, `@${"x".repeat(400)} /approve 4`, "/approve 4 \u202egnihton", "/approve 4\u0007"])
      await expect(b.publish({ service: "rooms", event: { kind: 9, content, tags: [["h", "r"]] } }), JSON.stringify(content.slice(-12))).rejects.toThrow(TAP_AGAIN);
    expect(s.asked).toHaveLength(1);
  });

  describe("Rust's refusal of a silent pass (T-765 Phase 1, levels.rs NEEDS_PRESS)", () => {
    it("opens the shell's sheet on a fresh tap, and passes the press there on once", async () => {
      const s = shellOf(["yes", "no"]);
      const calls: boolean[] = [];
      // as Rust at level none (or inside a grace): refused until the sheet was pressed
      const http: Native["http"] = async (_s, _v, _r, _c, pressed) => { calls.push(pressed === true); if (!pressed) throw { code: NEEDS_PRESS, message: "Press Approve on Parachute's sheet first." }; return { status: 200, headers: {}, body: "" }; };
      const b = mailBroker({ ...native(), http }, s.shell);
      expect((await b.fetch(approve)).status).toBe(200);
      expect(s.asked).toEqual([{ applet: "Mail", act: "Approve", what: "Approve send.approve at mail.example, signed with your approval key." }]);
      expect(calls).toEqual([false, true]);
      // a Cancel there sends nothing
      s.wait(6000);
      await expect(b.fetch(approve)).rejects.toThrow(NOT_APPROVED);
      expect(calls).toEqual([false, true, false]);
    });

    it("a press on the sheet already (a spent tap) is told to Rust at once: one sheet, never two", async () => {
      const s = shellOf(["yes"]);
      const calls: boolean[] = [];
      const http: Native["http"] = async (_s, _v, _r, _c, pressed) => { calls.push(pressed === true); if (!pressed) throw { code: NEEDS_PRESS, message: "" }; return { status: 200, headers: {}, body: "" }; };
      const b = mailBroker({ ...native(), http }, { ...s.shell, tap: () => "spent" });
      await b.fetch(approve);
      expect(s.asked).toHaveLength(1);
      expect(calls).toEqual([true]);
    });

    it("an unlock Rust asks (no grace) shows no sheet: tap, then the unlock", async () => {
      const s = shellOf();
      const calls: boolean[] = [];
      const b = mailBroker({ ...native(), http: async (_s, _v, _r, _c, pressed) => { calls.push(pressed === true); return { status: 200, headers: {}, body: "" }; } }, s.shell);
      await b.fetch(approve);
      expect(s.asked).toEqual([]);
      expect(calls).toEqual([false]);
    });
  });

  describe("the card queue and Approve all (T-765 Phase 1)", () => {
    const uni = generateSecretKey();
    const svc: Service = { ...relay, approvals: { from: [getPublicKey(uni)] } } as Service;
    const cardOf = (n: number) => finalizeEvent({ kind: 9, created_at: 1_700_000_000 + n, tags: [["h", "r"]], content: `card ${n}` }, uni) as SignedEvent;
    const ridOf = (n: number) => String(n).repeat(32).slice(0, 32);
    // Rust's reading of each card (the stand-in): card 3 is powerful, the rest routine; answered ones aren't open
    const queueBroker = (shell: Shell) => {
      const answered = new Set<string>(), log: string[] = [];
      const powerful = new Set([cardOf(3).id]);
      const n: Native = { ...native(),
        cardView: async (_s, _v, e) => ({ kind: "single", event_id: e.id, refused: null, rows: [{ rid: ridOf(Number(e.content.slice(5))), answer: answered.has(e.id) ? { decision: "approve", at: 1, until: null, sent: true } : null } as unknown as CardRow] }),
        cardSummary: async (_s, _v, e) => ({ title: "Approve a credential", reason: `Uni: ${e.content}.` }),
        cardQueue: async (_s, _v, events) => events.filter((e) => !answered.has(e.id)).map((e) => ({ card: e.id, rids: [ridOf(Number(e.content.slice(5)))], title: "Approve a credential", reason: `Uni: ${e.content}.`, routine: !powerful.has(e.id) })),
        cardAnswer: async (_s, _v, e, _d, _r, _c, pressed) => { log.push(`one ${e.content}${pressed ? " pressed" : ""}`); answered.add(e.id); return { wraps: [], graced: false, summary: "" }; },
        cardAnswerAll: async (_s, _v, cards, _c, pressed) => {
          log.push(`all ${cards.map((c) => `${c.event.content}:${c.rids.join()}`).join(", ")}${pressed ? " pressed" : ""}`);
          cards.forEach((c) => answered.add(c.event.id));
          return { graced: false, summary: "", cards: cards.map((c) => ({ card: c.event.id, wraps: [] })) };
        } };
      const b = createBroker({ native: n, session: "s", applet: { name: "Rooms", subject: "v\u0000n" }, services: [svc], hubs: [], emit: () => {}, socket: (u) => new FakeSocket(u) as unknown as WebSocket, shell });
      made.push(b);
      return { b, log, answered, native: n };
    };
    const show = async (b: ReturnType<typeof queueBroker>["b"], ns: number[]) => { for (const n of ns) await b.card({ service: "rooms", event: cardOf(n) }); };
    const approveCard = (b: ReturnType<typeof queueBroker>["b"], n: number) => b.answer({ service: "rooms", event: cardOf(n), decision: "approve", rids: [ridOf(n)] });

    it("with other routine cards open, the sheet says 1 of N and Approve all answers the routine ones under one gate", async () => {
      const s = shellOf(["all", "yes"]);
      const { b, log } = queueBroker(s.shell);
      await show(b, [1, 2, 3, 4]);
      const r = await approveCard(b, 1);
      expect(s.asked).toEqual([{ applet: "Rooms", act: "Approve", lead: "Approve a credential", what: "Uni: card 1.",
        queue: { of: 4, all: [{ title: "Approve a credential", reason: "Uni: card 1." }, { title: "Approve a credential", reason: "Uni: card 2." }, { title: "Approve a credential", reason: "Uni: card 4." }] } }]);
      // the powerful card 3 is never in it
      expect(log).toEqual([`all card 1:${ridOf(1)}, card 2:${ridOf(2)}, card 4:${ridOf(4)} pressed`]);
      expect(r.also?.map((x) => x.card)).toEqual([cardOf(2).id, cardOf(4).id]);
      // what is left is the powerful one: approved by itself with its own unlock (Rust asks it), a moment later, with
      // no wait: one more press on the sheet, which shows no queue now
      s.wait(100);
      await approveCard(b, 3);
      expect(log[1]).toBe("one card 3 pressed");
      expect(s.asked[1]).toEqual({ applet: "Rooms", act: "Approve", lead: "Approve a credential", what: "Uni: card 3." });
    });

    it("Approve on the queued sheet answers this card alone, told to Rust as pressed", async () => {
      const s = shellOf(["yes"]);
      const { b, log } = queueBroker(s.shell);
      await show(b, [1, 2]);
      await approveCard(b, 1);
      expect(s.asked[0].queue).toEqual({ of: 2, all: [{ title: "Approve a credential", reason: "Uni: card 1." }, { title: "Approve a credential", reason: "Uni: card 2." }] });
      expect(log).toEqual(["one card 1 pressed"]);
    });

    it("a powerful card, or one whose others are all powerful, offers no Approve all and adds no sheet", async () => {
      const s = shellOf();
      const { b, log } = queueBroker(s.shell);
      await show(b, [1, 3]);
      await approveCard(b, 3);
      s.wait(6000);
      await approveCard(b, 1);
      expect(s.asked).toEqual([]);
      expect(log).toEqual(["one card 3", "one card 1"]);
    });

    it("Approve all takes the cards the sheet showed, even if the applet hands one over again while it is open", async () => {
      let q!: ReturnType<typeof queueBroker>;
      const shell: Shell = { ...shellOf().shell, approve: async () => {
        // the applet draws again while the sheet waits: card 2 reads answered now, and the broker lets it go
        q.answered.add(cardOf(2).id);
        await q.b.card({ service: "rooms", event: cardOf(2) });
        return "all";
      } };
      q = queueBroker(shell);
      await show(q.b, [1, 2]);
      await approveCard(q.b, 1);
      // what the sheet showed goes to Rust, which checks each card again (and would refuse one not open)
      expect(q.log).toEqual([`all card 1:${ridOf(1)}, card 2:${ridOf(2)} pressed`]);
    });

    it("with Confirm with the Parachute PIN, one card and Approve all each ask the PIN on the shell's sheet, and Rust gets it (T-765 Phase 2)", async () => {
      // Rust's gate with Confirm with the PIN (levels.rs `pass`): no PIN or a wrong one is refused `passcode`
      const pinned = <T,>(code: string | null, then: () => T): T => {
        if (code === null) throw { code: "passcode", message: "Your Parachute PIN is needed for this." };
        if (code !== "135790") throw { code: "passcode", message: "That PIN isn't it." };
        return then();
      };
      const asks: { what: string; wrong: string | null }[] = [];
      const typed = ["000000", "135790", "135790"];
      const s = shellOf(["all"]);
      const shell: Shell = { ...s.shell, passcode: async (v) => { asks.push(v); return typed.shift() ?? null; } };
      const q = queueBroker(shell);
      const log: string[] = [];
      const pinNative: Partial<Native> = {
        cardAnswer: async (_s, _v, e, _d, _r, code) => pinned(code ?? null, () => { log.push(`one ${e.content} ${code}`); q.answered.add(e.id); return { wraps: [], graced: false, summary: "" }; }),
        cardAnswerAll: async (_s, _v, cards, code) => pinned(code, () => { log.push(`all ${cards.map((c) => c.event.content).join(", ")} ${code}`); cards.forEach((c) => q.answered.add(c.event.id)); return { graced: false, summary: "", cards: cards.map((c) => ({ card: c.event.id, wraps: [] })) }; }),
      };
      const b = createBroker({ native: { ...native(), ...q.native, ...pinNative } as Native, session: "s", applet: { name: "Rooms", subject: "v\u0000n" }, services: [svc], hubs: [], emit: () => {}, socket: (u) => new FakeSocket(u) as unknown as WebSocket, shell });
      made.push(b);
      // one card on its own: asked, a wrong PIN asks again with Rust's words, the right one goes
      await b.card({ service: "rooms", event: cardOf(1) });
      await b.answer({ service: "rooms", event: cardOf(1), decision: "approve", rids: [ridOf(1)] });
      expect(asks).toEqual([{ what: "Approve your agent's card", wrong: null }, { what: "Approve your agent's card", wrong: "That PIN isn't it." }]);
      expect(log).toEqual(["one card 1 135790"]);
      // Approve all: the press on the sheet, then the PIN once for the batch
      s.wait(6000);
      for (const k of [2, 4, 5]) await b.card({ service: "rooms", event: cardOf(k) });
      await b.answer({ service: "rooms", event: cardOf(2), decision: "approve", rids: [ridOf(2)] });
      expect(asks[2]).toEqual({ what: "Approve 3 of your agent's cards", wrong: null });
      expect(log[1]).toBe("all card 2, card 4, card 5 135790");
    });

    it("a card answered elsewhere, or closed, drops out of the queue", async () => {
      const s = shellOf(["yes"]);
      const { b, answered } = queueBroker(s.shell);
      await show(b, [1, 2, 4]);
      answered.add(cardOf(4).id);
      await approveCard(b, 1);
      expect(s.asked[0].queue).toEqual({ of: 2, all: [{ title: "Approve a credential", reason: "Uni: card 1." }, { title: "Approve a credential", reason: "Uni: card 2." }] });
    });
  });
});

describe("an http service signed in to with OAuth", () => {
  it("offers the sign-in when Rust has none that holds, and only then; the applet is told in words", async () => {
    const chat: Service = { id: "chat", kind: "http", url: "https://matrix.example/", auth: "oauth2", oauth: { issuer: "https://matrix.example", scope: ["read"] } };
    let code = "needs_sign_in";
    const asked: string[] = [];
    const b = createBroker({ native: { ...native(), http: async () => { throw { code, message: "Sign in to matrix.example first." }; } }, session: "s", applet: { name: "Chat", subject: "v\u0000c" }, services: [chat], hubs: [], emit: () => {}, needsSignIn: (s) => asked.push(s.id) });
    try {
      await expect(b.fetch({ service: "chat", path: "rooms" })).rejects.toMatchObject({ code, message: "Sign in to matrix.example first." });
      expect(asked).toEqual(["chat"]);
      code = "unreachable";
      await expect(b.fetch({ service: "chat", path: "rooms" })).rejects.toMatchObject({ code });
      expect(asked).toHaveLength(1);
      // who the person is on Nostr is none of its business
      await expect(b.me()).rejects.toMatchObject({ code: "not_granted" });
    } finally { b.close(); }
  });
});

describe("an http service narrowed to some methods (T-676)", () => {
  it("sends only a method it named, and nothing at all for another", async () => {
    const sent: { method: string; path: string }[] = [];
    const http: Native["http"] = async (_s, _v, req) => { sent.push({ method: req.method, path: req.path }); return { status: 200, headers: {}, body: "" }; };
    const people: Service = { id: "people", kind: "http", url: "https://msg.example/msg/v1/people/", auth: "nip98", methods: ["GET", "HEAD"] };
    const all: Service = { id: "all", kind: "http", url: "https://msg.example/all/", auth: "nip98" };
    const b = createBroker({ native: { ...native(), http }, session: "s", applet: { name: "People", subject: "v\u0000p" }, services: [people, all], hubs: [], emit: () => {} });
    try {
      expect((await b.fetch({ service: "people", path: "ana" })).status).toBe(200);
      expect((await b.fetch({ service: "people", path: "ana", method: "head" })).status).toBe(200);
      for (const method of ["POST", "put", "PATCH", "DELETE"]) await expect(b.fetch({ service: "people", path: "ana", method, body: "{}" }), method).rejects.toMatchObject({ code: "out_of_scope" });
      // without methods, as before: any of them
      expect((await b.fetch({ service: "all", path: "x", method: "DELETE" })).status).toBe(200);
      expect(sent).toEqual([{ method: "GET", path: "ana" }, { method: "HEAD", path: "ana" }, { method: "DELETE", path: "x" }]);
    } finally { b.close(); }
  });
});

describe("files: the bytes as the applet gives them; cleaning is its own call (T-476)", () => {
  it("hands the native side the upload's bytes unchanged, fitting the server only when asked, and cleanImage's answer back as bytes", async () => {
    const n = native();
    const got: [string, boolean | undefined][] = [];
    n.upload = async (_s, _v, body, _t, fit) => { got.push([body, fit]); return {}; };
    n.cleanImage = async (body) => btoa(atob(body).slice(2));
    const { b } = setup(n, [{ ...relay, media: true }]);
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 1, 2, 3]);
    await b.upload({ service: "rooms", bytes: bytes.buffer.slice(0), type: "image/jpeg" });
    await b.upload({ service: "rooms", bytes: bytes.buffer.slice(0), type: "image/jpeg", fit: true });
    expect(got).toEqual([[btoa(String.fromCharCode(...bytes)), false], [btoa(String.fromCharCode(...bytes)), true]]);
    const clean = await b.cleanImage({ bytes: bytes.buffer.slice(0) });
    expect(clean).toBeInstanceOf(ArrayBuffer);
    expect([...new Uint8Array(clean)]).toEqual([...bytes.slice(2)]);
  });

  it("allows media uploads and cleanImage up to 200 MB while refusing over 200 MB and keeping http fetch capped at 25 MB", async () => {
    const n = native();
    let uploadedLen = 0;
    n.upload = async (_s, _v, body) => { uploadedLen = body.length; return {}; };
    n.cleanImage = async (body) => body;
    const httpSvc: Service = { id: "mail", kind: "http", url: "https://mail.example/mail/", auth: "nip98" };
    const { b } = setup(n, [{ ...relay, media: true }, httpSvc]);
    // 26 MB (> 25 MB FILE_MAX, well within 200 MB MEDIA_FILE_MAX) succeeds on cleanImage & upload
    const over25 = new ArrayBuffer(26 * 1024 * 1024);
    const cleaned = await b.cleanImage({ bytes: over25 });
    expect(cleaned.byteLength).toBe(26 * 1024 * 1024);
    await b.upload({ service: "rooms", bytes: over25, type: "audio/mp4" });
    expect(uploadedLen).toBeGreaterThan(0);
    // > 200 MB is refused cleanly before encoding
    const over200 = new ArrayBuffer(200 * 1024 * 1024 + 1);
    await expect(b.cleanImage({ bytes: over200 })).rejects.toMatchObject({ code: "too_large", message: "at most 200 MB" });
    await expect(b.upload({ service: "rooms", bytes: over200, type: "audio/mp4" })).rejects.toMatchObject({ code: "too_large", message: "at most 200 MB" });
    // http fetch remains capped at 25 MB
    await expect(b.fetch({ service: "mail", path: "send", method: "POST", body: over25 })).rejects.toMatchObject({ code: "too_large", message: "at most 25 MB" });
  });
});
