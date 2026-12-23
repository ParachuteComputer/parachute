import { beforeEach, describe, expect, it } from "vitest";
import { HANDLED_KEY, listenForLinks, openLinkPath } from "./LinksIn";

const LINK = "parachute://open?url=https%3A%2F%2Fhub.example%2Fv%2Frecipes%2Fn%2Fabc";
// the shell's deep-link plugin, which this app doesn't control
function plugin(start: string | null) {
  let cb: ((urls: string[]) => void) | null = null;
  return { getCurrent: async () => (start ? [start] : null), onOpenUrl: async (f: (urls: string[]) => void) => { cb = f; return () => { cb = null; }; }, tap: (u: string) => cb?.([u]) };
}
const tick = () => new Promise((r) => setTimeout(r, 0));
beforeEach(() => sessionStorage.clear());

describe("links in", () => {
  it("opens the link the app was started with, once: not again after a reload", async () => {
    const went: string[] = [];
    listenForLinks((p) => went.push(p), plugin(LINK));
    await tick();
    expect(went).toEqual([openLinkPath(LINK)]);
    // the page reloads: the plugin still reports the same start link
    listenForLinks((p) => went.push(p), plugin(LINK));
    await tick();
    expect(went).toHaveLength(1);
  });
  it("opens a fresh tap of the same link while the app runs", async () => {
    const went: string[] = [];
    const p = plugin(LINK);
    const realNow = Date.now;
    listenForLinks((x) => went.push(x), p);
    await tick();
    Date.now = () => realNow() + 5000;
    try { p.tap(LINK); } finally { Date.now = realNow; }
    expect(went).toEqual([openLinkPath(LINK), openLinkPath(LINK)]);
    expect(sessionStorage.getItem(HANDLED_KEY)).toBe(LINK);
  });
  it("doesn't open the start link twice when the platform also sends it as an event", async () => {
    const went: string[] = [];
    const p = plugin(LINK);
    listenForLinks((x) => went.push(x), p);
    await tick();
    p.tap(LINK);
    expect(went).toEqual([openLinkPath(LINK)]);
  });
  it("does nothing with no link", async () => {
    const went: string[] = [];
    listenForLinks((x) => went.push(x), plugin(null));
    await tick();
    expect(went).toEqual([]);
  });
  it("hands a server's sign-in return to Rust and keeps nothing of its code; the same one after a reload isn't handed again", async () => {
    for (const base of ["computer.parachute:/oauth/callback", "http://127.0.0.1:41234/oauth/callback"]) {
      sessionStorage.clear();
      const RET = `${base}?state=s1&code=the-code&iss=https%3A%2F%2Faccount.matrix.example%2F`;
      const went: string[] = [], taken: string[] = [];
      const listen = () => listenForLinks((x) => went.push(x), plugin(RET), sessionStorage, async () => { throw new Error("not Techne's"); }, () => {}, async (u) => { taken.push(u); return { ok: true, message: null }; });
      listen(); await tick(); listen(); await tick();
      expect(went).toEqual([]);
      expect(taken).toEqual([RET]);
      expect(sessionStorage.getItem(HANDLED_KEY)).toBe(`${base}?state=s1`);
    }
    // a web address that only looks like one is a link
    const went: string[] = [];
    listenForLinks((x) => went.push(x), plugin("https://127.0.0.1.evil.example/oauth/callback?state=s"));
    await tick();
    expect(went).toHaveLength(1);
  });
  it("hands Techne's sign-in return to Rust and stays put: never a note to open", async () => {
    const RET = "computer.parachute:/techne/callback?state=s1&code=c&iss=https%3A%2F%2Fpds.techne.town";
    const went: string[] = [], taken: string[] = [], said: string[] = [];
    const p = plugin(RET);
    listenForLinks((x) => went.push(x), p, sessionStorage, async (u) => { taken.push(u); return u.includes("s2") ? { ok: false, message: "This sign-in wasn't started here" } : { ok: true, message: null }; }, (m) => said.push(m));
    await tick();
    const realNow = Date.now;
    Date.now = () => realNow() + 5000;
    try { p.tap(RET.replace("s1", "s2")); } finally { Date.now = realNow; }
    await tick();
    expect(went).toEqual([]);
    expect(taken).toEqual([RET, RET.replace("s1", "s2")]);
    expect(said).toEqual(["This sign-in wasn't started here"]);
    // a lookalike on the app's own scheme is still a link to open, never taken as a return
    p.tap("parachute://techne/callback?state=x");
    expect(went).toHaveLength(1);
  });
});
