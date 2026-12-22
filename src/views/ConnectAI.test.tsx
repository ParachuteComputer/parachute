// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ConnectAI, { GUIDE } from "./ConnectAI";
import { saveVault } from "../vault/store";
import { forgetWhoseCache, setWhose } from "../vault/whose";

const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
beforeEach(() => { localStorage.clear(); forgetWhoseCache(); });
afterEach(() => {
  cleanup(); localStorage.clear(); forgetWhoseCache(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard); else delete (navigator as { clipboard?: unknown }).clipboard;
});

describe("ConnectAI copy and applet guide link", () => {
  it("uses plain AI connector wording and makes the applet guide clickable and copyable", async () => {
    const rec = saveVault({
      issuer: "https://box.example", vault: "notes",
      tokenEndpoint: "https://box.example/oauth/token", clientId: "c1", accessToken: "tok",
      scope: "vault:notes:write", addedAt: "2026-12-19T00:00:00Z",
    });
    setWhose(rec, "mine");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      issuer: "https://box.example",
      account_mcp_endpoint: "https://box.example/account/mcp",
      mcp_endpoint: "https://box.example/mcp",
      vault_url_template: "https://box.example/vault/{name}",
    }), { status: 200, headers: { "content-type": "application/json" } })));
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn(async (text: string) => { copied.push(text); }) },
    });
    const open = vi.spyOn(window, "open").mockImplementation(() => null);

    const { container } = render(<MemoryRouter><ConnectAI /></MemoryRouter>);
    await screen.findByRole("heading", { name: "ChatGPT" });

    const text = container.textContent ?? "";
    expect(text).not.toContain("MCP server");
    expect(text).not.toContain("MCP app");
    expect(text).toContain("ChatGPT needs a paid plan for custom connectors");
    // said before the address is copied: who gets what the AI reads, and what stopping it can't undo
    const said = "When you connect Claude, ChatGPT or another AI, that company receives the notes it reads. You choose which vaults it gets. You can stop it any time, but not take back what it already read.";
    expect(text).toContain(said);
    expect(text.indexOf(said)).toBeLessThan(text.indexOf("https://box.example/mcp"));

    const link = screen.getByRole("link", { name: GUIDE });
    expect(link.getAttribute("href")).toBe(GUIDE);
    fireEvent.click(link);
    expect(open).toHaveBeenCalledWith(GUIDE, "_blank", "noopener,noreferrer");

    const copyBtn = screen.getByRole("button", { name: "Copy the guide link" });
    fireEvent.click(copyBtn);
    await screen.findByRole("button", { name: "Copied the guide link" });
    expect(copied).toEqual([GUIDE]);
  });
});
