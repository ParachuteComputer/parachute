// A call that waits on the app's own sheet (modules/vaults.ts askFirst), as an applet's frame runs it: the real kit in a
// window of its own. Found in the week-long sims (T-476): Sharing › Invite someone › Send opened the sheet; the person
// read it for more than 20 seconds and pressed Send; Cloud answered 201, but the kit had already given the call up
// ("timeout"), so the answer was dropped: no "Sent to …" line, no row for the person, and a "Not sent: timeout" toast
// under the next Send.
import { describe, expect, it } from "vitest";
// @ts-expect-error jsdom ships no types; vitest's own environment uses it the same way
import { JSDOM } from "jsdom";
import { FRAME_KIT } from "./frameKit";

type Msg = { uni: 1; id: string; ns: string; method: string; params: Record<string, unknown> };
type Vaults = Record<"invite" | "end" | "leave" | "copy" | "publish" | "revoke" | "readOnly" | "manage" | "giveKey" | "endReach", (...a: unknown[]) => Promise<unknown>>;

/** The kit in a window whose clock runs a thousand times fast: a second of the kit's is a millisecond here. */
function fastFrame() {
  const sent: Msg[] = [];
  const shell = { postMessage: (m: Msg) => { sent.push(m); } };
  const dom = new JSDOM("<!doctype html><body></body>", { runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window as unknown as Window & typeof globalThis & { eval(s: string): unknown };
  Object.defineProperty(w, "parent", { value: shell, configurable: true });
  Object.assign(w, { TextEncoder, TextDecoder });
  const real = w.setTimeout.bind(w);
  (w as unknown as { setTimeout: unknown }).setTimeout = (f: () => void, ms?: number) => real(f, Math.ceil((ms ?? 0) / 1000));
  w.eval(FRAME_KIT);
  const deliver = (data: unknown) => { const ev = new w.MessageEvent("message", { data }); Object.defineProperty(ev, "source", { value: shell }); w.dispatchEvent(ev); };
  deliver({ uni: 1, event: "ready", data: { contract: 1 } });
  const kit = (w as unknown as { parachute: { vaults: Vaults } }).parachute;
  return { kit, sent: () => sent.filter((m) => m.uni === 1 && m.ns), deliver };
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("a call that waits on the person's sheet", () => {
  it("Invite › Send: the person reads the sheet for a minute, presses Send, and the answer still reaches the applet", async () => {
    const f = fastFrame();
    const answer = { id: "abcdefghijklmnop", url: "", expires_at: "2026-12-07T00:00:00.000Z", email: "bo@example.com" };
    let got: unknown = null, failed: unknown = null;
    f.kit.vaults.invite("recipes", "Bo", "Ada", { email: "bo@example.com", can: "write" }).then((r) => { got = r; }, (e) => { failed = e; });
    await wait(1);
    const call = f.sent().find((m) => m.method === "invite")!;
    expect(call).toBeTruthy();
    // a minute on the sheet (60 ms here), then Send, and Cloud's answer
    await wait(60);
    f.deliver({ uni: 1, id: call.id, result: answer });
    await wait(1);
    expect(failed).toBeNull();
    expect(got).toEqual(answer);
  });
  it("every Sharing call that asks on the sheet waits for the person, not 20 seconds", async () => {
    const f = fastFrame();
    const asks = ["end", "leave", "copy", "publish", "revoke", "readOnly", "manage", "giveKey", "endReach"] as const;
    const failed: string[] = [];
    for (const m of asks) f.kit.vaults[m]("recipes", "x").catch(() => { failed.push(m); });
    await wait(60);
    expect(failed).toEqual([]);
  });
});
