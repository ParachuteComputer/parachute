// NEW-3 regression test: Applet `⋯` menu (`AppletMenu`) traps Tab inside `role="dialog" aria-modal="true"`,
// marks background siblings and applet iframe `inert`, closes on `Escape`, and restores focus to the trigger.
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { saveVault } from "../vault/store";
import { dropClient } from "../vault/client";
import { setWhose } from "../vault/whose";
import { readApplet } from "../applet/discovery";
import { codeOf, scopeOf } from "../applet/approvedStore";
import { deviceGrants, subjectOf } from "../applet/grants";
import { markTap } from "../open/mark";
import AppletScreen from "./AppletScreen";

vi.mock("../applet/selftest/run", () => ({
  useGate: () => "sealed",
  useSelfTestRun: () => ({ known: true, last: null, timedOut: false, version: "1", runtime: "web" }),
  runSelfTest: vi.fn(),
  selfTestChecking: () => false,
}));

const REC = {
  issuer: "https://hub.example",
  vault: "home",
  url: "https://hub.example/vault/home",
  tokenEndpoint: "https://hub.example/oauth/token",
  clientId: "c",
  accessToken: "t",
  refreshToken: "r",
  scope: "vault:home:read vault:home:write",
  addedAt: "",
};
const ID = "01M8R3VP7P9XW17EQQFZ6BS05B";
const NOTE = {
  id: ID,
  path: "Applets/Counter",
  extension: "html",
  content: "<!doctype html><p>Counter</p>",
  tags: ["applet"],
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
  metadata: { applet: { contract: 2, id: "counter", name: "Counter", glyph: "◇", screens: [{ id: "home", name: "Counter" }] } },
};

describe("AppletScreen ⋯ menu modal focus trap and Escape handling (NEW-3)", () => {
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("marks sibling applet iframe inert, traps Tab inside the menu, and closes on Escape restoring trigger focus", async () => {
    vi.stubGlobal("fetch", (async (input: RequestInfo | URL) => {
      const u = String(input instanceof Request ? input.url : input);
      if (u.includes(`/api/notes?id=${ID}`) || (u.includes("/api/records") && u.includes(`id=${ID}`))) {
        return new Response(JSON.stringify([NOTE]), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (u.includes(`/api/notes/${ID}`) || u.includes(`/api/records/${ID}`)) {
        return new Response(JSON.stringify(NOTE), { status: 200, headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({ error: "not_found" }), { status: 404, headers: { "content-type": "application/json" } });
    }) as typeof fetch);

    const saved = saveVault(REC);
    dropClient(saved.key);
    setWhose(saved, "mine");
    const a = readApplet(NOTE as never, saved.key);
    if (!a.ok) throw new Error(a.error);
    const [scope, code] = await Promise.all([scopeOf(saved.key, a.entry, []), codeOf("html", NOTE.content, [])]);
    deviceGrants().grant(subjectOf(saved.key, ID), scope, code, "sealed");

    const path = `/v/${saved.key}/a/${ID}`;
    markTap(path);
    const { container } = render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/v/:vault/a/:applet" element={<AppletScreen />} />
        </Routes>
      </MemoryRouter>,
    );

    // Wait for the applet iframe to mount
    await waitFor(() => expect(container.querySelector("iframe")).not.toBeNull(), { timeout: 10_000 });
    const iframe = container.querySelector("iframe")!;
    const menuBtn = screen.getByRole("button", { name: "Menu" });
    menuBtn.focus();
    fireEvent.click(menuBtn);

    const dialog = await screen.findByRole("dialog", { name: "Counter menu" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    // Background iframe and top bar are marked inert while the menu is open
    expect(iframe.hasAttribute("inert")).toBe(true);
    expect(dialog.contains(document.activeElement)).toBe(true);

    // Tab wraps within the menu choices and never escapes to the iframe
    const buttonsAndLinks = Array.from(dialog.querySelectorAll<HTMLElement>("button:not([disabled]), a[href]"));
    expect(buttonsAndLinks.length).toBeGreaterThanOrEqual(2);
    const first = buttonsAndLinks[0]!;
    const last = buttonsAndLinks[buttonsAndLinks.length - 1]!;
    last.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);

    // Escape closes the menu, removes inert from iframe, and restores focus to the ⋯ menu button
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Counter menu" })).toBeNull());
    expect(iframe.hasAttribute("inert")).toBe(false);
    expect(document.activeElement).toBe(menuBtn);
  }, 20_000);
});
