// @vitest-environment node
// The smoke check's report channel (scripts/sandbox-smoke.mjs `wait`, run as it is): only its own page's reports count, and
// a bad one fails the run. And what its page sends (scripts/sandbox-smoke.vite.ts), whatever the app's storage holds or a frame posts.
// (What the app takes from a frame, and so tells that page: src/applet/hosts.proxy.test.tsx.)
import { spawn } from "node:child_process";
import { createServer, type AddressInfo } from "node:net";
// @ts-expect-error jsdom ships no types; vitest's own environment uses it the same way
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FrameReport } from "../applet/report";
import type { Took } from "../applet/sandboxTransport";

const TOKEN = "test".repeat(5), PAGE = "tauri://localhost", SRC = `http://127.0.0.1:4555/sandbox.html?shell=${encodeURIComponent(PAGE)}`;
const frame = (title: string, more = {}) => ({ title, src: SRC, srcdoc: false, ack: true, refused: 0, drew: false, stopped: null, ...more });
const report = (parts: object) => ({ page: PAGE, agent: "a", at: "/parts", taken: false, kept: { mode: "sealed" }, logs: [],
  frames: [frame("Applet self-test"), ...Array.from({ length: 4 }, () => frame("Applet self-test", { refused: 1 })), frame("Parts", parts)] });
const DREW = report({ drew: true });

let kill = () => {};
afterEach(() => { kill(); vi.unstubAllEnvs(); vi.resetModules(); });
async function waiting(minutes = "1") {
  const free = createServer();
  const port = await new Promise<number>((ok) => free.listen(0, "127.0.0.1", () => ok((free.address() as AddressInfo).port)));
  await new Promise((ok) => free.close(ok));
  const child = spawn(process.execPath, ["scripts/sandbox-smoke.mjs", "wait"], { env: { ...process.env, SMOKE_TOKEN: TOKEN, SMOKE_PORT: String(port), SMOKE_MINUTES: minutes } });
  kill = () => child.kill("SIGKILL");
  let said = "";
  child.stdout.on("data", (c) => { said += c; }); child.stderr.on("data", (c) => { said += c; });
  const ended = new Promise<{ code: number | null; said: string }>((ok) => child.on("close", (code) => ok({ code, said })));
  const send = (body: string, path = `/report?token=${TOKEN}`, method = "POST") => fetch(`http://127.0.0.1:${port}${path}`, { method, ...(method === "POST" ? { body } : {}) }).then((r) => r.status, () => 0);
  await expect.poll(() => send("", "/", "GET"), { timeout: 10_000 }).toBe(404);
  return { send, ended };
}

const KEPT = "parachute.applets.selftest.v1";
/** The script the smoke build puts in the app's page. */
async function pageScript(port = "1422"): Promise<string> {
  vi.stubEnv("SMOKE_TOKEN", TOKEN); vi.stubEnv("SMOKE_PORT", port);
  const { smoke } = await import("../../scripts/sandbox-smoke.vite");
  return smoke.transformIndexHtml.handler()[0].children;
}
/** What that script sends each second from an app's window with `stored` in it, once the app there took each of `took` from a
 *  frame, and the frame posted `message`. */
async function pageSends(stored: Record<string, string>, took: Took[] = [], message?: unknown): Promise<ReturnType<typeof report>> {
  const { window } = new JSDOM("<iframe></iframe>", { url: "http://localhost:1420/", runScripts: "outside-only" });
  for (const [k, v] of Object.entries(stored)) window.localStorage.setItem(k, v);
  let second = () => {}, sent = "";
  Object.assign(window, { __TAURI_INTERNALS__: {}, setInterval: (f: () => void) => { second = f; }, fetch: async (_to: string, { body }: { body: string }) => { sent = body; } });
  window.eval(await pageScript());
  const el = window.document.querySelector("iframe"), source = el.contentWindow;
  for (const t of took) window.__appletSmoke(el, t);
  if (message !== undefined) window.dispatchEvent(new window.MessageEvent("message", { source, data: message }));
  second();
  return JSON.parse(sent);
}

describe("the sandbox smoke check", () => {
  it("takes a report only at its one address with this run's token", async () => {
    const { send, ended } = await waiting();
    const good = JSON.stringify(DREW);
    for (const path of ["/report", "/report?token=", `/report?token=${TOKEN}x`, `/?token=${TOKEN}`, "//"]) expect(await send(good, path), path).toBe(404);
    expect(await send("", `/report?token=${TOKEN}`, "GET")).toBe(404);
    await send(good);
    const { code, said } = await ended;
    expect(said).toContain("PASS (wait)");
    expect(code).toBe(0);
  }, 20_000);
  it.each([
    ["an empty object", "{}", "isn't a report"],
    ["no JSON", "{", "isn't a report"],
    ["a frame's report of another shape", JSON.stringify(report({ drew: "yes" })), "isn't a report"],
    ["a page with half a character in it", JSON.stringify({ ...DREW, page: "\ud800" }), "isn't a report"],
    ["more than 64 KB", JSON.stringify({ ...DREW, logs: ["x".repeat(65 * 1024)] }), "over 64 KB"],
    ["an app with a vault of its own", JSON.stringify({ ...DREW, taken: true }), "a vault of its own"],
  ])("fails, and doesn't crash, on %s", async (_what, body, why) => {
    const { send, ended } = await waiting();
    await send(body);
    const { code, said } = await ended;
    expect(said).toMatch(/^FAIL \(wait\)/m);
    expect(said).toContain(why);
    expect(code).toBe(1);
  }, 20_000);
  it("says an app has a vault of its own, whatever its kept self-test result holds", async () => {
    const vaults = { "parachute.vaults.v1": JSON.stringify([{ issuer: "https://someone.example" }]) };
    const pass = { platform: "linux", passedAt: "2026-12-31T00:00:00.000Z", appVersion: "0.9.1", userAgent: "a" };
    for (const [kept, mode] of [["{", "unreadable"], ["", "unreadable"], ["null", "unreadable"], ["{}", "unreadable"], [JSON.stringify({ ...pass, mode: 7 }), "unreadable"], [JSON.stringify({ ...pass, mode: "sealed" }), "sealed"]])
      expect((await pageSends({ ...vaults, [KEPT]: kept })), kept).toMatchObject({ taken: true, kept: { mode } });
    const { send, ended } = await waiting();
    await send(JSON.stringify(await pageSends({ ...vaults, [KEPT]: "{" })));
    const { code, said } = await ended;
    expect(said).toContain("FAIL (wait): this app already has a vault of its own");
    expect(code).toBe(1);
  }, 20_000);
  it("sends the kept result's mode and nothing else that is stored with it", async () => {
    const pass = { platform: "Linux", passedAt: "2027-01-02T00:00:00Z", appVersion: "0.9.2", userAgent: "ua", mode: "sealed" };
    const deep = `${JSON.stringify(pass).slice(0, -1)},"extra":${"[".repeat(5000)}${"]".repeat(5000)}}`;
    for (const kept of [JSON.stringify({ ...pass, extra: "x".repeat(70 * 1024) }), deep])
      expect((await pageSends({ "parachute.vaults.v1": "[{}]", [KEPT]: kept })).kept).toEqual({ mode: "sealed" });
  });
  it("calls a kept result the app wouldn't read unreadable", async () => {
    for (const kept of [JSON.stringify({ mode: "sealed" }), JSON.stringify({ platform: "L", passedAt: "x", appVersion: "1", userAgent: "u", mode: null }), JSON.stringify({ platform: "", passedAt: "x", appVersion: "1", userAgent: "u" }), "null", "{"])
      expect((await pageSends({ "parachute.vaults.v1": "[{}]", [KEPT]: kept })).kept, kept).toEqual({ mode: "unreadable" });
  });
  it("says what the app took from a frame, and nothing a frame posts", async () => {
    const said = (status: "ok" | "error", message: string | null = null): FrameReport => ({ status, phase: null, message, stack: null, viewport: { w: 1, h: 1 } });
    const sent = async (took: Took[], message?: unknown) => (await pageSends({}, took, message)).frames[0];
    expect(await sent(["ack", "refused", said("ok")])).toMatchObject({ ack: true, refused: 1, drew: true, stopped: null });
    expect(await sent([said("error", "why"), said("error", "then this")])).toMatchObject({ drew: false, stopped: "why" });
    const report = { uni: 1, type: "applet-report", report: { status: "ok" } };
    for (const m of [report, { px: "msg", token: "t", data: report }, { px: "ack", token: "t" }, { px: "violation", token: "t", directive: "frame-src" }])
      expect(await sent(["refused"], m), JSON.stringify(m)).toMatchObject({ ack: false, refused: 1, drew: false, stopped: null });
  });
  it("isn't built for a port that isn't one", async () => {
    for (const port of ["abc", "0", "99999", "1422.5"]) {
      vi.resetModules();
      await expect(pageScript(port), port).rejects.toThrow("SMOKE_PORT is a port");
    }
  });
  it("fails when Parts stopped, whatever it says, once its time is up", async () => {
    const { send, ended } = await waiting("0.1");
    await send(JSON.stringify(report({ stopped: "it imports react/jsx-runtime, and an applet can import only react" })));
    const { code, said } = await ended;
    expect(said).toContain("FAIL (wait): not done in 0.1 minutes; Parts hasn't drawn through the proxy; Parts stopped: it imports react/jsx-runtime");
    expect(code).toBe(1);
  }, 20_000);
});
