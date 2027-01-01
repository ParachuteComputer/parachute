// goTo (hubPage.ts): a hub's page goes to the desktop app's hub window, else loads here (T-576).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
const { goTo } = await import("./hubPage");
const { _restartTokensForTest, saveVault, updateVault } = await import("./store");

const real = window.location;
let went: string[];
beforeEach(() => {
  went = [];
  // the app's own origin, as the shell serves it; where it went is written down instead of loaded
  Object.defineProperty(window, "location", { configurable: true, value: { href: "http://localhost:1420/add", protocol: "http:", host: "localhost:1420", origin: "http://localhost:1420",
    assign: (u: string) => went.push(`assign ${u}`), replace: (u: string) => went.push(`replace ${u}`) } });
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
});
afterEach(() => {
  Object.defineProperty(window, "location", { configurable: true, value: real });
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  localStorage.clear();
  _restartTokensForTest();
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

  it("retries unsaved renewed tokens before leaving, and refuses to unload if the key store still refuses", async () => {
    let failPut = true;
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "vault_tokens_put") return failPut ? Promise.reject("locked") : Promise.resolve(null);
      return Promise.resolve(false);
    });
    saveVault({ issuer: "https://hub.example", vault: "home", tokenEndpoint: "https://hub.example/oauth/token", clientId: "c", accessToken: "a1", refreshToken: "r1", scope: "", addedAt: "" });
    // simulate a failed renewal so r2 is only in memory
    await expect(goTo("https://hub.example/a")).rejects.toThrow(/key store/i);
    expect(went).toEqual([]);
    // once the key store accepts the retry, navigation proceeds
    failPut = false;
    updateVault("home", { accessToken: "a2", refreshToken: "r2" });
    await goTo("https://hub.example/a");
    expect(went).toEqual(["assign https://hub.example/a"]);
  });

  it("loads https on a phone (no hub window), refuses plain remote http and protocol-relative http, and refuses to fall back to the main window when hub_window_open fails", async () => {
    invoke.mockResolvedValue(false);
    await goTo("https://hub.example/a");
    expect(went).toEqual(["assign https://hub.example/a"]);

    invoke.mockClear();
    went.length = 0;
    await expect(goTo("http://hub.example/a")).rejects.toThrow(/https:\/\//);
    await expect(goTo("//hub.example/b")).rejects.toThrow(/https:\/\//);
    await expect(goTo("javascript:alert(1)")).rejects.toThrow(/Parachute's page/);
    expect(invoke).not.toHaveBeenCalled();
    expect(went).toEqual([]);

    // Loopback plain http is allowed for dev/test hubs.
    invoke.mockResolvedValue(true);
    await goTo("http://127.0.0.1:8080/a");
    await goTo("http://localhost:8080/b");
    expect(invoke).toHaveBeenNthCalledWith(1, "hub_window_open", { url: "http://127.0.0.1:8080/a" });
    expect(invoke).toHaveBeenNthCalledWith(2, "hub_window_open", { url: "http://localhost:8080/b" });

    // On desktop, a rejected hub_window_open must NOT load the external page in the main webview.
    went.length = 0;
    invoke.mockRejectedValueOnce(new Error("window failed"));
    await expect(goTo("https://hub.example/b")).rejects.toThrow("window failed");
    expect(went).toEqual([]);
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
