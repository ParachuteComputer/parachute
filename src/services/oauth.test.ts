import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HttpService } from "../applet/services";
import { deviceGrants } from "../applet/grants";
import type { Native } from "./native";

// the native side (Rust) is outside this code: what it was asked, and what it answers
const native = { oauthBegin: vi.fn(), oauthFinish: vi.fn(), oauthForget: vi.fn(), oauthStop: vi.fn() };
let app = true;
vi.mock("./native", () => ({ nativeNow: async () => (app ? native as unknown as Native : null) }));
import { followRevokes, isOauthReturn, OPEN_THE_APP, signInTo, stopSignIn, takeOauthReturn } from "./oauth";

const chat: HttpService = { id: "chat", kind: "http", url: "https://matrix.example/", auth: "oauth2", oauth: { issuer: "https://account.matrix.example/", scope: ["read"] } };
const tick = () => new Promise((r) => setTimeout(r, 0));
beforeEach(() => { app = true; for (const f of Object.values(native)) f.mockReset(); });
afterEach(() => { stopSignIn("v\u0000c", chat); document.body.innerHTML = ""; });

describe("signing in to an applet's server", () => {
  it("ends when its own return is back and Rust took it, not on another's", async () => {
    native.oauthBegin.mockResolvedValue("s1");
    let done = false;
    const going = signInTo("v\u0000c", chat).then(() => { done = true; });
    await tick();
    native.oauthFinish.mockResolvedValue({ state: "other", ok: true, code: null, message: null });
    await takeOauthReturn("computer.parachute:/oauth/callback?state=other");
    await tick();
    expect(done).toBe(false);
    native.oauthFinish.mockResolvedValue({ state: "s1", ok: true, code: null, message: null });
    await takeOauthReturn("computer.parachute:/oauth/callback?state=s1");
    await going;
    expect(done).toBe(true);
  });
  it("says why it was refused where the person is waiting, or beside nothing when no one is", async () => {
    native.oauthBegin.mockResolvedValue("s1");
    native.oauthFinish.mockResolvedValue({ state: "s1", ok: false, code: "wrong_issuer", message: "The answer isn't from account.matrix.example, so it wasn't used." });
    const going = expect(signInTo("v\u0000c", chat)).rejects.toMatchObject({ code: "wrong_issuer", message: expect.stringContaining("isn't from") });
    await tick();
    expect(await takeOauthReturn("x")).toEqual({ ok: false, message: null });
    await going;
    expect((await takeOauthReturn("x")).message).toMatch(/isn't from/);
  });
  const pressOf = (n: number) => native.oauthBegin.mock.calls[n]![0] as string;
  it("stopped, says so at once and tells Rust which one; another service's goes on", async () => {
    native.oauthBegin.mockResolvedValue("s1");
    const going = expect(signInTo("v\u0000c", chat)).rejects.toMatchObject({ code: "cancelled" });
    await tick();
    stopSignIn("v\u0000c", { ...chat, id: "other" });
    await tick();
    expect(native.oauthStop).not.toHaveBeenCalled();
    stopSignIn("v\u0000c", chat);
    await going; await tick();
    expect(native.oauthStop.mock.calls).toEqual([[pressOf(0)]]);
  });
  it("stopped while it starts, never stops the one pressed after it", async () => {
    let started = (_: string) => {};
    native.oauthBegin.mockReturnValueOnce(new Promise<string>((r) => { started = r; })).mockResolvedValue("s2");
    const first = expect(signInTo("v\u0000c", chat)).rejects.toMatchObject({ code: "cancelled" });
    await tick();
    stopSignIn("v\u0000c", chat);
    await first;
    const second = signInTo("v\u0000c", chat);
    await tick();
    started("s1");
    await tick();
    expect(native.oauthStop.mock.calls).toEqual([[pressOf(0)]]);
    native.oauthFinish.mockResolvedValue({ state: "s2", ok: true, code: null, message: null });
    await takeOauthReturn("x");
    await second;
  });
  it("pressed again elsewhere, ends the first wait", async () => {
    native.oauthBegin.mockResolvedValueOnce("s1").mockResolvedValue("s2");
    const first = expect(signInTo("v\u0000c", chat)).rejects.toMatchObject({ code: "cancelled" });
    await tick();
    const second = expect(signInTo("v\u0000c", chat)).rejects.toMatchObject({ code: "cancelled" });
    await first; await tick();
    stopSignIn("v\u0000c", chat);
    await second;
  });
  it("in a browser tab says to open the app, and starts nothing", async () => {
    app = false;
    await expect(signInTo("v\u0000c", chat)).rejects.toMatchObject({ code: "no_app", message: OPEN_THE_APP });
    expect(await takeOauthReturn("computer.parachute:/oauth/callback?state=s")).toEqual({ ok: false, message: OPEN_THE_APP });
  });
  it("knows its own returns from Techne's and from a web address", () => {
    expect(["computer.parachute:/oauth/callback?state=s", "http://127.0.0.1:4000/oauth/callback?state=s"].map(isOauthReturn)).toEqual([true, true]);
    for (const u of ["computer.parachute:/techne/callback?state=s", "computer.parachute://evil.example/oauth/callback", "https://127.0.0.1:4000/oauth/callback", "http://127.0.0.1/oauth/callback", "parachute://oauth/callback", "nope"]) expect(isOauthReturn(u), u).toBe(false);
  });
});

describe("an applet revoked anywhere", () => {
  it("is signed out of its servers, and the person is told where when a server didn't confirm", async () => {
    const g = deviceGrants();
    g.grant("v\u0000a", "k", "h"); g.grant("v\u0000b", "k", "h");
    native.oauthForget.mockResolvedValue(["account.matrix.example"]);
    followRevokes();
    g.grant("v\u0000a", "k2", "h2");
    await tick();
    expect(native.oauthForget).not.toHaveBeenCalled();
    g.revoke("v\u0000a");
    await tick(); await tick();
    expect(native.oauthForget.mock.calls).toEqual([["v\u0000a", []]]);
    await vi.waitFor(() => expect(document.body.textContent).toContain("Signed out on this device, but account.matrix.example didn't confirm it"));
  });
});
