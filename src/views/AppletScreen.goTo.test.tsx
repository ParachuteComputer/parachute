// AppletScreen: when goTo rejects after askVault resolves, show the error instead of an unhandled rejection.
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { PROBE_CHECKS } from "../applet/selftest/probe";
import * as hubPage from "../vault/hubPage";
import * as signInFlow from "../vault/signInFlow";
import { saveVault } from "../vault/store";
import { SelfTestRunner } from "../applet/selftest/run";
import AppletScreen from "./AppletScreen";

const held: (() => void)[] = [];
vi.mock("../applet/selftest/ProbeFrame", () => ({
  default: ({ nav, onDone }: { nav: boolean; onDone: (o: { report: unknown; violation: boolean }) => void }) => {
    held.push(() => onDone(nav ? { report: null, violation: true } : { report: Object.fromEntries(PROBE_CHECKS.map((c) => [c.id, true])), violation: false }));
    return null;
  },
}));

const ID = "01M8R3VP7P9XW17EQQFZ6BS05B";
const NOTE = {
  id: ID, path: "Applets/Counter", extension: "html", content: "<!doctype html><p>Counter</p>", tags: ["applet"],
  createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z",
  metadata: { applet: { contract: 2, id: "counter", name: "Counter", glyph: "◇", access: [{ vault: "here", allow: [{ path: "Notes/", verbs: ["read", "create"] }] }], screens: [{ id: "home", name: "Counter" }] } },
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function pass() {
  for (let i = 0; i < 20 && held.length; i++) await act(async () => { held.shift()!(); });
}

describe("AppletScreen: goTo rejection handling", () => {
  beforeEach(() => { localStorage.clear(); held.length = 0; });
  afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it("shows the error on the Allow card when goTo rejects after askVault resolves", async () => {
    vi.stubGlobal("fetch", (async (u: unknown) => {
      const url = String(u instanceof Request ? u.url : u);
      return url.includes(`/api/notes?id=${ID}`) ? json([NOTE]) : json({ error: "not_found" }, 404);
    }) as typeof fetch);
    // Read-only sign-in so Allow asks the hub for write via askVault -> goTo.
    saveVault({
      issuer: "https://hub.example", vault: "home", url: "https://hub.example/vault/home",
      tokenEndpoint: "https://hub.example/oauth/token", clientId: "c",
      accessToken: "t", refreshToken: "r", scope: "vault:home:read", addedAt: "",
    });
    const askSpy = vi.spyOn(signInFlow, "askVault").mockResolvedValueOnce("https://hub.example/oauth/authorize");
    const goToSpy = vi.spyOn(hubPage, "goTo").mockRejectedValueOnce(new Error("This device's key store couldn't save a renewed sign-in, so Parachute didn't leave this page. Unlock the key store and try again."));

    render(
      <MemoryRouter initialEntries={[`/v/home/a/${ID}`]}>
        <SelfTestRunner />
        <Routes><Route path="/v/:vault/a/:applet" element={<AppletScreen />} /></Routes>
      </MemoryRouter>,
    );
    await screen.findByText("Checking that applets are sealed on this device…", undefined, { timeout: 20000 });
    await pass();
    const allow = await screen.findByRole("button", { name: /^Allow/ }, { timeout: 20000 });
    await waitFor(() => expect(allow.getAttribute("aria-disabled")).toBe("false"), { timeout: 5000 });
    const k = Object.keys(allow).find((x) => x.startsWith("__reactProps$"))!;
    const h = (allow as unknown as Record<string, { onPointerDown: (e: unknown) => void; onClick: (e: unknown) => void }>)[k];
    await act(async () => {
      const now = performance.now();
      h.onPointerDown({ timeStamp: now, isTrusted: true });
      h.onClick({ timeStamp: now + 1, isTrusted: true, detail: 1 });
    });
    await waitFor(() => expect(askSpy).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(goToSpy).toHaveBeenCalledWith("https://hub.example/oauth/authorize"));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/Unlock the key store and try again/));
  }, 60000);
});
