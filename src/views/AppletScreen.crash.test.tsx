// An applet that stops as it loads or draws (T-601, 0.9.1 walk-through): its frame says "This applet stopped" and why,
// and the shell, under the bar where the applet can't draw, offers what to do: Copy error (which applet, and the error,
// ready to paste to the AI that made it), Reload (a fresh run), and Revoke. A run that draws clears it. The screen, the
// self-test runner, its gate, the grant store and the vault client are real; faked: the network (the vault's answers),
// the probe frames (jsdom has none to probe) and the clipboard. The frame's report is posted from the frame's own
// window, as the kit's frameKit.ts posts it.
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { PROBE_CHECKS } from "../applet/selftest/probe";

const held: (() => void)[] = [];
vi.mock("../applet/selftest/ProbeFrame", () => ({
  default: ({ nav, onDone }: { nav: boolean; onDone: (o: { report: unknown; violation: boolean }) => void }) => {
    held.push(() => onDone(nav ? { report: null, violation: true } : { report: Object.fromEntries(PROBE_CHECKS.map((c) => [c.id, true])), violation: false }));
    return null;
  },
}));

const rec = { issuer: "https://hub.example", vault: "home", url: "https://hub.example/vault/home", tokenEndpoint: "https://hub.example/oauth/token", clientId: "c",
  accessToken: "t", refreshToken: "r", scope: "vault:home:read vault:home:write", addedAt: "" };
const ID = "01M8R3VP7P9XW17EQQFZ6BS05B";
const NOTE = { id: ID, path: "Applets/Counter", extension: "html", content: "<!doctype html><p>Counter</p>", tags: ["applet"], createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z",
  metadata: { applet: { contract: 2, id: "counter", name: "Counter", glyph: "◇", screens: [{ id: "home", name: "Counter" }] } } };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

let copied: string[] = [];
/** The app starts on Counter's address, allowed on this device, opened by a tap (the launcher's mark). */
async function openRunning() {
  vi.resetModules();
  held.length = 0;
  vi.stubGlobal("fetch", (async (u: unknown) => {
    const url = String(u instanceof Request ? u.url : u);
    return url.includes(`/api/notes?id=${ID}`) ? json([NOTE]) : json({ error: "not_found" }, 404);
  }) as typeof fetch);
  copied = [];
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { copied.push(t); } } });
  const saved = (await import("../vault/store")).saveVault(rec);
  const store = await import("../applet/approvedStore");
  const { readApplet } = await import("../applet/discovery");
  const { deviceGrants, subjectOf } = await import("../applet/grants");
  const a = readApplet(NOTE as never, saved.key);
  if (!a.ok) throw new Error(a.error);
  const [scope, code] = await Promise.all([store.scopeOf(saved.key, a.entry, []), store.codeOf("html", NOTE.content, [])]);
  deviceGrants().grant(subjectOf(saved.key, ID), scope, code);
  (await import("../open/mark")).markTap(`/v/home/a/${ID}`);
  const run = await import("../applet/selftest/run");
  const { default: AppletScreen } = await import("./AppletScreen");
  render(<MemoryRouter initialEntries={[`/v/home/a/${ID}`]}><run.SelfTestRunner /><Routes><Route path="/v/:vault/a/:applet" element={<AppletScreen />} /></Routes></MemoryRouter>);
  for (let i = 0; i < 40 && !document.querySelector("iframe"); i++) {
    if (held.length) await act(async () => { held.shift()!(); }); else await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  }
  await waitFor(() => expect(document.querySelector("iframe")).not.toBeNull(), { timeout: 20000 });
  return document.querySelector("iframe")!;
}
/** What the kit in the frame posts when the run stops, or draws (frameKit.ts reportNow). */
const report = (frame: HTMLIFrameElement, r: { status: "error" | "ok"; phase?: string; message?: string; stack?: string }) => act(async () => {
  window.dispatchEvent(new MessageEvent("message", { source: frame.contentWindow, data: { uni: 1, type: "applet-report",
    report: { status: r.status, phase: r.phase ?? null, message: r.message ?? null, stack: r.stack ?? null, viewport: { w: 390, h: 700 } } } }));
});
/** A person's press: the screen starts and stops applets only on a trusted tap (tap() in AppletScreen), and jsdom's
 *  clicks aren't trusted, so the button's own handler is called as the person's finger would call it. */
const press = (b: HTMLElement) => act(async () => {
  const props = Object.entries(b).find(([k]) => k.startsWith("__reactProps"))![1] as { onClick: (e: { isTrusted: boolean }) => void };
  props.onClick({ isTrusted: true });
});
const STOPPED = { status: "error" as const, phase: "render", message: "TypeError: Cannot read properties of undefined (reading 'map')", stack: "TypeError: Cannot read properties of undefined (reading 'map')\n    at Counter (applet.js:12:9)" };

describe("an applet that stops as it loads or draws", () => {
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("offers Copy error, Reload and Revoke; Copy error copies which applet and the error, ready for an AI", async () => {
    const frame = await openRunning();
    expect(screen.queryByRole("group", { name: "Counter stopped" })).toBeNull();
    await report(frame, STOPPED);
    const line = await screen.findByRole("group", { name: "Counter stopped" });
    expect(within(line).getAllByRole("button").map((b) => b.textContent)).toEqual(["Copy error", "Reload", "Revoke"]);
    fireEvent.click(within(line).getByRole("button", { name: "Copy error" }));
    await waitFor(() => expect(copied).toHaveLength(1));
    expect(copied[0]).toContain("«Counter» stopped while it drew");
    expect(copied[0]).toContain("Cannot read properties of undefined (reading 'map')");
    expect(copied[0]).toContain("at Counter (applet.js:12:9)");
    expect(within(line).getByRole("button", { name: "Copied" })).toBeTruthy();
  }, 60000);

  it("a call it didn't catch is not a stop: no line", async () => {
    const frame = await openRunning();
    await report(frame, { status: "error", phase: "call", message: "not_granted" });
    expect(screen.queryByRole("group", { name: "Counter stopped" })).toBeNull();
  }, 60000);

  it("Reload runs it afresh (a new frame), and the line goes", async () => {
    const frame = await openRunning();
    await report(frame, STOPPED);
    const line = await screen.findByRole("group", { name: "Counter stopped" });
    await press(within(line).getByRole("button", { name: "Reload" }));
    await waitFor(() => expect(screen.queryByRole("group", { name: "Counter stopped" })).toBeNull());
    await waitFor(() => expect(document.querySelector("iframe")).not.toBe(frame));
  }, 60000);

  it("Revoke stops it and takes back its Allow", async () => {
    const frame = await openRunning();
    await report(frame, STOPPED);
    const line = await screen.findByRole("group", { name: "Counter stopped" });
    await press(within(line).getByRole("button", { name: "Revoke" }));
    const { deviceGrants, subjectOf } = await import("../applet/grants");
    const { listVaults } = await import("../vault/store");
    await waitFor(() => expect(deviceGrants().record(subjectOf(listVaults()[0]!.key, ID))).toBeFalsy());
    await waitFor(() => expect(document.querySelector("iframe")).toBeNull());
    expect(screen.queryByRole("group", { name: "Counter stopped" })).toBeNull();
  }, 60000);

  it("a run that draws clears it", async () => {
    const frame = await openRunning();
    await report(frame, STOPPED);
    await screen.findByRole("group", { name: "Counter stopped" });
    fireEvent.click(within(screen.getByRole("group", { name: "Counter stopped" })).getByRole("button", { name: "Copy error" }));
    await screen.findByRole("button", { name: "Copied" });
    await report(frame, { status: "ok" });
    await waitFor(() => expect(screen.queryByRole("group", { name: "Counter stopped" })).toBeNull());
    // stopped again, with another error: not yet copied
    await report(frame, { ...STOPPED, message: "ReferenceError: total is not defined" });
    const again = await screen.findByRole("group", { name: "Counter stopped" });
    expect(within(again).getByRole("button", { name: "Copy error" })).toBeTruthy();
  }, 60000);
});
