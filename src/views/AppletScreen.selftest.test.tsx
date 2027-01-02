// An applet from the person's own vault, opened while the self-test is still deciding (T-590): after every start or update
// the screen said "Applets are off on this device until its self-test passes. See Settings." for the seconds it took,
// and the app looked broken. It says it is checking; a pass opens it with no tap; only a run that fails says off, with
// the way to Settings, and Try again where a run can start. The screen, the self-test runner, its gate, the vault client and the store are real.
// Faked: the network (the vault's answers) and the probe frames (jsdom has no sandboxed iframe or CSP to probe), which
// answer as a sealed webview's would when the test lets them.
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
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

/** Every text the page showed, from its first render on: a frame of "off" counts even if it is gone a moment later. */
let shown: string[] = [];
let watch: MutationObserver | null = null;

/** A fresh start of the app on the applet's address: a new process's self-test state, nothing stored. */
async function open() {
  vi.resetModules();
  held.length = 0;
  vi.stubGlobal("fetch", (async (u: unknown) => {
    const url = String(u instanceof Request ? u.url : u);
    return url.includes(`/api/notes?id=${ID}`) ? json([NOTE]) : json({ error: "not_found" }, 404);
  }) as typeof fetch);
  (await import("../vault/store")).saveVault(rec);
  const run = await import("../applet/selftest/run");
  const { default: AppletScreen } = await import("./AppletScreen");
  shown = [];
  watch = new MutationObserver(() => shown.push(document.body.textContent ?? ""));
  watch.observe(document.body, { childList: true, subtree: true, characterData: true });
  render(<MemoryRouter initialEntries={[`/v/home/a/${ID}`]}><run.SelfTestRunner /><Routes><Route path="/v/:vault/a/:applet" element={<AppletScreen />} /><Route path="/settings/:page" element={<p>Settings page</p>} /></Routes></MemoryRouter>);
  return run;
}
/** Let each probe frame answer, one stage after the next. */
async function pass() { for (let i = 0; i < 20 && held.length; i++) await act(async () => { held.shift()!(); }); }
const checking = () => screen.findByText("Checking that applets are sealed on this device…", undefined, { timeout: 20000 });

describe("an applet opened while the self-test is still deciding", () => {
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { watch?.disconnect(); cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("says it is checking, mounts no frame, and never says off", async () => {
    const run = await open();
    expect((await checking()).closest("[role=status]")).not.toBeNull();
    expect(await screen.findByText("Counter opens by itself when it passes. It takes a few seconds.")).toBeTruthy();
    expect(run.selfTestNow().running).toBe(true);
    expect(document.querySelector("iframe")).toBeNull();
    expect(shown.filter((t) => /Applets are off/.test(t))).toEqual([]);
  }, 60000);

  it("a pass opens it by itself: its Allow card, no tap", async () => {
    await open();
    await checking();
    await pass();
    expect(await screen.findByRole("region", { name: "Counter is asking for access" }, { timeout: 20000 })).toBeTruthy();
    expect(screen.queryByText("Checking that applets are sealed on this device…")).toBeNull();
    expect(shown.filter((t) => /Applets are off/.test(t))).toEqual([]);
  }, 60000);

  it("a run that doesn't finish says off, with Try again and the way to Settings", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const run = await open();
    await checking();
    await act(async () => { vi.advanceTimersByTime(41000); });
    expect(await screen.findByText("Applets are off on this device: the self-test didn't pass (it didn't finish).")).toBeTruthy();
    expect(screen.queryByText("Checking that applets are sealed on this device…")).toBeNull();
    expect(document.querySelector("iframe")).toBeNull();
    expect(screen.getByRole("link", { name: "Applets settings" }).getAttribute("href")).toBe("/settings/applets");
    // Try again: checking at once, and a pass this time opens it
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await checking();
    expect(run.selfTestChecking(run.selfTestNow())).toBe(true);
    await pass();
    expect(await screen.findByRole("region", { name: "Counter is asking for access" }, { timeout: 20000 })).toBeTruthy();
  }, 60000);

  it("on a web build told of a sandbox origin, Try again gives a frame's Bar that stopped for this session another try too", async () => {
    vi.stubGlobal("__SANDBOX_ORIGIN__", "https://frames.example");
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await open();
    await checking();
    const source = await import("../shell/frameSource");
    const choice = { run: "vault", hash: "tsx:bar", approved: { bar: true } } as unknown as Parameters<typeof source.barNow>[0];
    source.barFailed("tsx:bar", "the self-test didn't pass", false);
    expect(source.barNow(choice)).toBeNull();
    await act(async () => { vi.advanceTimersByTime(60_000); });
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(source.barNow(choice)).toEqual({ hash: "tsx:bar" });
  }, 60000);

  it("a shell that doesn't say its version: off, the way to Settings, and no Try again that couldn't start a run", async () => {
    // the shell's answer is outside the app (Tauri's invoke): faked as a shell that didn't answer
    vi.doMock("../applet/selftest/runtime", () => ({ runtimeFacts: () => Promise.resolve({ version: null, runtime: null }) }));
    try {
      await open();
      expect(await screen.findByText("Applets are off on this device: the self-test couldn't run.", undefined, { timeout: 20000 })).toBeTruthy();
      expect(screen.getByRole("link", { name: "Applets settings" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    } finally { vi.doUnmock("../applet/selftest/runtime"); }
  }, 60000);

  it("Applets settings goes to the Applets page", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await open();
    await checking();
    await act(async () => { vi.advanceTimersByTime(41000); });
    fireEvent.click(await screen.findByRole("link", { name: "Applets settings" }));
    expect(await screen.findByText("Settings page")).toBeTruthy();
  }, 60000);
});
