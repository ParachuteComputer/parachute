// goTo (hubPage.ts): a hub's page goes to the desktop app's hub window, else loads here (T-576).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
const { goTo } = await import("./hubPage");
const { saveVault } = await import("./store");

const real = window.location;
let went: string[];
beforeEach(() => {
  went = [];
  // the app's own origin, as the shell serves it; where it went is written down instead of loaded
  Object.defineProperty(window, "location", { configurable: true, value: { href: "http://localhost:1420/add", origin: "http://localhost:1420",
    assign: (u: string) => went.push(`assign ${u}`), replace: (u: string) => went.push(`replace ${u}`) } });
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
});
afterEach(() => {
  Object.defineProperty(window, "location", { configurable: true, value: real });
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  invoke.mockReset();
});

describe("goTo", () => {
  it("opens a hub's page in the hub window and shows Signing in, in place of this page when asked", async () => {
    invoke.mockResolvedValue(true);
    await goTo("https://hub.example/oauth/authorize?state=s", true);
    expect(invoke).toHaveBeenCalledWith("hub_window_open", { url: "https://hub.example/oauth/authorize?state=s" });
    expect(went).toEqual([`replace /hub-window?at=${encodeURIComponent("https://hub.example")}`]);
  });

  it("leaves the page only once a renewed sign-in is in the key store", async () => {
    let kept = () => {};
    invoke.mockImplementation((cmd: string) => (cmd === "vault_tokens_put" ? new Promise<void>((r) => { kept = r; }) : Promise.resolve(false)));
    saveVault({ issuer: "https://hub.example", vault: "home", tokenEndpoint: "https://hub.example/oauth/token", clientId: "c", accessToken: "a", refreshToken: "r", scope: "", addedAt: "" });
    const going = goTo("https://hub.example/a");
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("vault_tokens_put", expect.anything()));
    expect(went).toEqual([]);
    kept();
    await going;
    expect(went).toEqual(["assign https://hub.example/a"]);
    localStorage.clear();
  });

  it("loads it here on a phone (no hub window), and when the shell refuses it, even an address that needs this page's to be whole", async () => {
    invoke.mockResolvedValue(false);
    await goTo("https://hub.example/a");
    invoke.mockRejectedValue("That isn't a hub's page.");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await goTo("//hub.example/b");
    expect(invoke).toHaveBeenLastCalledWith("hub_window_open", { url: "http://hub.example/b" });
    expect(went).toEqual(["assign https://hub.example/a", "assign //hub.example/b"]);
  });

  it("never asks for the hub window for the app's own pages, or off the shell", async () => {
    await goTo("/add?hub=x");
    await goTo("http://localhost:1420/oauth/callback?code=c");
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    await goTo("https://hub.example/a");
    expect(invoke).not.toHaveBeenCalled();
    expect(went).toEqual(["assign /add?hub=x", "assign http://localhost:1420/oauth/callback?code=c", "assign https://hub.example/a"]);
  });
});
