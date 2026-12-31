// Settings → Notifications (T-668 1.3): the device's detail picker and Send test for each door and vault home. Only the
// Tauri bridge is stood in for (the phone's side); the view, sendTest and the outcome wording are the real ones.
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import NotifySettings, { SenderTests, testLine } from "./NotifySettings";
import { hubSender, keepHubs } from "../services/senders";
import { _resetWebPushStateForTests, bytesToBase64Url, vapidKeyToBytes } from "../services/webPush";
import { _restartTokensForTest, saveVault } from "../vault/store";

const calls: { cmd: string; args?: Record<string, unknown> }[] = [];
let answers: Record<string, (args?: Record<string, unknown>) => unknown> = {};
const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>): Promise<unknown> => {
  calls.push({ cmd, args });
  const a = answers[cmd];
  if (!a) throw new Error(`no ${cmd}`);
  return a(args);
});
vi.mock("@tauri-apps/api/core", () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

const status = (detail: string) => ({ available: true, distributors: [{ id: "io.heckel.ntfy", name: "ntfy" }], distributor: "io.heckel.ntfy", endpoint: true, fallback: true, listening: 0, registered: [], detail, heard: {} });

beforeEach(() => {
  calls.length = 0;
  localStorage.clear();
  _restartTokensForTest();
  (window as unknown as { __TAURI_INTERNALS__: object }).__TAURI_INTERNALS__ = {};
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); delete (window as unknown as { __TAURI_INTERNALS__?: object }).__TAURI_INTERNALS__; });

describe("what a notification says", () => {
  it("lists the senders the shell holds, each with Send test", async () => {
    const door = { kind: "door", origin: "https://door.example", gateway: "https://door.example/push/", subject: "Z2lkLW9mLWRvb3I", name: "Mail", me: "a".repeat(64), detail_ceiling: "sender" };
    answers = { push_status: () => ({ ...status("sender"), senders: [door] }) };
    render(<NotifySettings />);
    expect(await screen.findByText("Mail")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send test" })).toBeTruthy();
  });
  it("shows the device's detail and sets it on the phone when another is picked", async () => {
    let detail = "sender";
    answers = { push_status: () => status(detail), push_setup: (a) => { detail = String(a?.detail); return status(detail); } };
    render(<NotifySettings />);
    const sender = await screen.findByRole("radio", { name: /Sender only/ });
    expect((sender as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText(/On a locked screen, only the app's name shows/)).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole("radio", { name: /^None/ })); });
    await waitFor(() => expect(calls.some((c) => c.cmd === "push_setup" && c.args?.detail === "none")).toBe(true));
    await waitFor(() => expect((screen.getByRole("radio", { name: /^None/ }) as HTMLInputElement).checked).toBe(true));
  });
});

describe("Send test", () => {
  const door = { kind: "door" as const, origin: "https://door.example", gateway: "https://door.example/push/", subject: "Z2lkLW9mLWRvb3I", name: "Mail", me: "a".repeat(64), detail_ceiling: "sender" as const };
  it("asks a door through the shell, and says sent, refused or unreachable", async () => {
    let next: unknown = { status: "sent", http: 200 };
    answers = { push_door: () => next };
    render(<SenderTests senders={[door]} detail="preview" heard={{ "https://door.example": Math.floor(Date.now() / 1000) - 120 }} />);
    expect(screen.getByText("Last heard 2 min ago.")).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send test" })); });
    await screen.findByText("Sent. It shows on this phone in a moment. Last heard 2 min ago.");
    expect(calls.at(-1)).toEqual({ cmd: "push_door", args: { gateway: door.gateway, op: "test", detail: "preview", hubs: expect.any(Array) } });
    next = { status: "refused", http: 403, reason: "not registered" };
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send test" })); });
    await screen.findByText(/^Refused: not registered\./);
    answers = { push_door: () => { throw new Error("The gateway didn't answer."); } };
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send test" })); });
    await screen.findByText(/^Unreachable: The gateway didn't answer\./);
  });
  it("asks a vault home with the vault's own sign-in, at the device id it registered", async () => {
    const issuer = "https://hub.example";
    saveVault({ issuer, vault: "uni", tokenEndpoint: `${issuer}/oauth/token`, clientId: "c", accessToken: "tok", scope: "vault:uni:write", addedAt: "2026-12-14T00:00:00Z" });
    localStorage.setItem("parachute.whose.v1", JSON.stringify({ whose: { [`${issuer} uni`]: "mine" }, ask: [] }));
    keepHubs([{ origin: issuer, id: "dev7", endpoint: "https://ntfy.example/up", hash: "h", at: Date.now() }]);
    const seen: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push(`${init?.method ?? "GET"} ${new URL(String(input)).pathname} ${new Headers(init?.headers).get("Authorization")}`);
      return new Response(JSON.stringify({ status: "unreachable", reason: "push server said 410", extra: true }), { status: 200 });
    }));
    const { isMine } = await import("../vault/whose");
    expect(isMine({ issuer, vault: "uni" })).toBe(true);
    render(<SenderTests senders={[hubSender(issuer, { key_id: "k1", vapid: "B".repeat(87) }, "f".repeat(64))]} detail="sender" />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send test" })); });
    await screen.findByText("Unreachable: push server said 410.");
    expect(seen).toEqual(["POST /account/push/devices/dev7/test Bearer tok"]);
  });
  it("words: the outcome first, then when it was last heard", () => {
    const now = 10_000_000;
    expect(testLine(undefined, undefined, now)).toBeNull();
    expect(testLine(undefined, (now - 30_000) / 1000, now)).toBe("Last heard just now.");
    expect(testLine({ status: "refused", http: 404 }, undefined, now)).toBe("Refused (404).");
    expect(testLine({ status: "unreachable" }, undefined, now)).toBe("Unreachable.");
  });
});

describe("one screen on every platform (T-668 1.5)", () => {
  const issuer = "https://hub.example";
  const mineVault = () => {
    saveVault({ issuer, vault: "kitchen", tokenEndpoint: `${issuer}/oauth/token`, clientId: "c", accessToken: "tok", scope: "vault:kitchen:write", addedAt: "2026-12-14T00:00:00Z" });
    localStorage.setItem("parachute.whose.v1", JSON.stringify({ whose: { [`${issuer} kitchen`]: "mine" }, ask: [] }));
  };
  /** A hub's push routes as core answers them (push-routes.ts), held in memory; `shell`: the sign-in is the app's own. */
  const hub = (shell: boolean) => {
    const devices = [{ id: "A".repeat(22), platform: "android", label: "Parachute on Android", last_ok_at: Date.now() - 300_000, fail_count: 0, detail: "sender" },
      { id: "B".repeat(22), platform: "linux", label: "Old laptop", last_ok_at: null, fail_count: 2, detail: "none" }];
    let mutes = [{ vault: "kitchen", source: "nightly-backup", created_at: 1 }, { vault: "letters", source: "", created_at: 2 }];
    const seen: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input)).pathname, method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      seen.push(`${method} ${path}${body ? ` ${JSON.stringify(body)}` : ""}`);
      const no = () => new Response(JSON.stringify({ error: "shell_required", message: "only Parachute's own app" }), { status: 403 });
      if (path === "/account/push/devices") return new Response(JSON.stringify({ devices }));
      if (path.startsWith("/account/push/devices/") && method === "DELETE") {
        if (!shell) return no();
        devices.splice(devices.findIndex((d) => path.endsWith(d.id)), 1);
        return new Response(JSON.stringify({ deleted: path.split("/").pop() }));
      }
      if (path === "/account/push/mutes" && method === "GET") return new Response(JSON.stringify({ mutes }));
      if (path === "/account/push/mutes" && method === "DELETE") {
        if (!shell) return no();
        mutes = mutes.filter((m) => !(m.vault === body.vault && m.source === body.source));
        return new Response(JSON.stringify({ unmuted: true }));
      }
      return new Response("{}", { status: 404 });
    }));
    return seen;
  };
  beforeEach(() => { answers = { push_status: () => ({ available: false }), toast_available: () => true }; });

  it("lists my devices from the hub and signs one out there", async () => {
    mineVault();
    const seen = hub(true);
    render(<NotifySettings />);
    expect(await screen.findByText("Old laptop")).toBeTruthy();
    expect(screen.getByText(/last reached 5 min ago/)).toBeTruthy();
    const row = screen.getByText("Old laptop").closest("li")!;
    await act(async () => { fireEvent.click(within(row).getByRole("button", { name: "Sign out that device" })); });
    await screen.findByText("Signed out Old laptop: it gets no more notifications.");
    expect(seen).toContain(`DELETE /account/push/devices/${"B".repeat(22)}`);
    await waitFor(() => expect(screen.queryByText("Old laptop")).toBeNull());
  });
  it("lists the mutes and unmutes one; says plainly when only the app may", async () => {
    mineVault();
    let seen = hub(true);
    render(<NotifySettings />);
    expect(await screen.findByText("nightly-backup")).toBeTruthy();
    expect(screen.getByText("All of letters")).toBeTruthy();
    const row = screen.getByText("nightly-backup").closest("li")!;
    await act(async () => { fireEvent.click(within(row).getByRole("button", { name: "Unmute" })); });
    await screen.findByText("Unmuted nightly-backup.");
    expect(seen).toContain('DELETE /account/push/mutes {"vault":"kitchen","source":"nightly-backup"}');
    await waitFor(() => expect(screen.queryByText("nightly-backup")).toBeNull());
    cleanup();
    seen = hub(false);
    render(<NotifySettings />);
    const all = await screen.findByText("All of letters");
    await act(async () => { fireEvent.click(within(all.closest("li")!).getByRole("button", { name: "Unmute" })); });
    await screen.findByText("hub.example lets only Parachute's own app change this. Do it from the app on your phone or computer.");
  });
  it("on the desktop: on or off, what it says, and Send test as a toast here, sent or why not", async () => {
    let shown = true;
    answers = { ...answers, toast_show: () => (shown ? { shown: true } : { shown: false, reason: "the notification service refused it" }) };
    render(<NotifySettings />);
    const send = await screen.findByRole("button", { name: "Send test" });
    await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
    await act(async () => { fireEvent.click(send); });
    await screen.findByText("Sent. It shows on this device now.");
    expect(calls.find((c) => c.cmd === "toast_show")?.args).toEqual({ toast: expect.objectContaining({ id: "test", detail: "sender" }) });
    await act(async () => { fireEvent.click(screen.getByRole("radio", { name: /^None/ })); });
    shown = false;
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send test" })); });
    await screen.findByText("Refused: the notification service refused it.");
    expect(calls.filter((c) => c.cmd === "toast_show").at(-1)?.args).toEqual({ toast: expect.objectContaining({ detail: "none" }) });
    await act(async () => { fireEvent.click(screen.getByRole("checkbox", { name: /Show new notifications on this device/ })); });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send test" })); });
    await screen.findByText("Refused: notifications are off on this device.");
  });
});

describe("Browser & Home Screen Web Push (T-668 3.2)", () => {
  const issuer = "https://hub.example";
  const VAPID = "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4";

  const mineVault = () => {
    saveVault({ issuer, vault: "kitchen", tokenEndpoint: `${issuer}/oauth/token`, clientId: "c", accessToken: "tok", scope: "vault:kitchen:write", addedAt: "2026-12-16T00:00:00Z" });
    localStorage.setItem("parachute.whose.v1", JSON.stringify({ whose: { [`${issuer} kitchen`]: "mine" }, ask: [] }));
  };

  function stubBrowserPush(opts: {
    permission?: NotificationPermission;
    requestResult?: NotificationPermission;
    hasPush?: boolean;
    userAgent?: string;
    standalone?: boolean;
    pushKeyStatus?: number;
    devicesStatus?: number;
  } = {}) {
    delete (window as unknown as { __TAURI_INTERNALS__?: object }).__TAURI_INTERNALS__;
    _resetWebPushStateForTests();
    let perm: NotificationPermission = opts.permission ?? "default";
    const p256dh = new Uint8Array(65).fill(4);
    const auth = new Uint8Array(16).fill(7);
    let currentSub: PushSubscription | null = null;
    const reg = {
      active: { postMessage: vi.fn() },
      pushManager: {
        getSubscription: vi.fn(async () => currentSub),
        subscribe: vi.fn(async () => {
          currentSub = {
            endpoint: "https://push.browser.example/sub/1",
            options: { userVisibleOnly: true, applicationServerKey: vapidKeyToBytes(VAPID).buffer },
            getKey: (k: PushEncryptionKeyName) => (k === "p256dh" ? p256dh.buffer : k === "auth" ? auth.buffer : null),
            toJSON: () => ({ endpoint: "https://push.browser.example/sub/1", keys: { p256dh: bytesToBase64Url(p256dh), auth: bytesToBase64Url(auth) } }),
            unsubscribe: vi.fn(async () => { currentSub = null; return true; }),
          } as unknown as PushSubscription;
          return currentSub;
        }),
      },
    } as unknown as ServiceWorkerRegistration;

    Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
    if (opts.hasPush === false) {
      vi.stubGlobal("PushManager", undefined);
      delete (window as unknown as Record<string, unknown>).PushManager;
      vi.stubGlobal("Notification", undefined);
      delete (window as unknown as Record<string, unknown>).Notification;
    } else {
      vi.stubGlobal("PushManager", function PushManager() {});
      vi.stubGlobal("Notification", {
        get permission() { return perm; },
        requestPermission: vi.fn(async () => { perm = opts.requestResult ?? "granted"; return perm; }),
      });
    }
    if (opts.userAgent) {
      Object.defineProperty(navigator, "userAgent", { value: opts.userAgent, configurable: true });
    }
    Object.defineProperty(navigator, "standalone", { value: opts.standalone ?? false, configurable: true });
    Object.defineProperty(navigator, "serviceWorker", {
      value: {
        register: vi.fn(async () => reg),
        getRegistration: vi.fn(async () => reg),
        ready: Promise.resolve(reg),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
      configurable: true,
    });

    const devices: { id: string; platform: string; label: string; last_ok_at: number | null; fail_count: number; detail: string }[] = [];
    const seen: { method: string; path: string; body?: unknown }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      seen.push({ method, path, ...(body ? { body } : {}) });
      if (path === "/account/push/key") {
        if (opts.pushKeyStatus && opts.pushKeyStatus !== 200) return new Response("", { status: opts.pushKeyStatus });
        return Response.json({ key_id: "k1", vapid: VAPID, account_id: "acct_1" });
      }
      if (path === "/account/push/devices" && method === "GET") return Response.json({ devices });
      if (path === "/account/push/devices" && method === "POST") {
        if (opts.devicesStatus && opts.devicesStatus !== 200) return Response.json({ error: "shell_required" }, { status: opts.devicesStatus });
        devices.push({ id: "web1", platform: body.platform, label: body.label, last_ok_at: null, fail_count: 0, detail: body.detail });
        return Response.json({ id: "web1" });
      }
      if (path === "/account/push/devices/web1" && method === "DELETE") {
        devices.length = 0;
        return new Response(null, { status: 204 });
      }
      if (path === "/account/push/devices/web1/test" && method === "POST") {
        return Response.json({ status: "sent" });
      }
      if (path === "/account/push/mutes") return Response.json({ mutes: [] });
      return new Response("{}", { status: 404 });
    }));
    return { seen, reg };
  }

  afterEach(() => {
    delete (navigator as unknown as Record<string, unknown>).standalone;
  });

  it("shows unsupported message when browser lacks PushManager", async () => {
    stubBrowserPush({ hasPush: false, userAgent: "Mozilla/5.0 (X11; Linux x86_64) Gecko/20100101 Firefox/120.0" });
    render(<NotifySettings />);
    expect(await screen.findByText(/doesn't support push notifications/)).toBeTruthy();
  });

  it("shows iOS Add to Home Screen guidance in non-standalone iOS Safari", async () => {
    stubBrowserPush({
      hasPush: false,
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1",
      standalone: false,
    });
    render(<NotifySettings />);
    expect(await screen.findByText(/Add Parachute to your Home Screen to turn on notifications on this device/)).toBeTruthy();
    expect(screen.getByText(/Tap Share, then Add to Home Screen/)).toBeTruthy();
  });

  it("shows permission-denied guidance when notifications are blocked in browser", async () => {
    stubBrowserPush({ permission: "denied" });
    render(<NotifySettings />);
    expect(await screen.findByText(/Notifications for Parachute are blocked in this browser/)).toBeTruthy();
    expect(screen.getByText(/Allow notifications for this site in your browser's site settings/)).toBeTruthy();
  });

  it("turns on web push, sends test, updates detail, and turns off cleanly", async () => {
    const { seen } = stubBrowserPush({ permission: "default", requestResult: "granted" });
    mineVault();
    render(<NotifySettings />);

    const turnOn = await screen.findByRole("button", { name: "Turn on notifications on this device" });
    await act(async () => { fireEvent.click(turnOn); });

    await screen.findByText(/On for this device \(hub\.example\)/);
    expect(seen.some((c) => c.method === "POST" && c.path === "/account/push/devices" && (c.body as { platform?: string })?.platform === "web")).toBe(true);

    // Send test
    const send = screen.getByRole("button", { name: "Send test" });
    await act(async () => { fireEvent.click(send); });
    await screen.findByText("Sent. It shows on this device in a moment.");
    expect(seen.some((c) => c.method === "POST" && c.path === "/account/push/devices/web1/test")).toBe(true);

    // Change detail level
    await act(async () => { fireEvent.click(screen.getByRole("radio", { name: /Sender & preview/ })); });
    await waitFor(() => expect(seen.some((c) => c.method === "POST" && c.path === "/account/push/devices" && (c.body as { detail?: string })?.detail === "preview")).toBe(true));

    // Turn off
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Turn off" })); });
    await screen.findByRole("button", { name: "Turn on notifications on this device" });
    expect(seen.some((c) => c.method === "DELETE" && c.path === "/account/push/devices/web1")).toBe(true);
  });

  it("shows a calm error when the hub does not support web push yet", async () => {
    stubBrowserPush({ permission: "default", requestResult: "granted", pushKeyStatus: 404 });
    mineVault();
    render(<NotifySettings />);
    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: "Turn on notifications on this device" })); });
    await screen.findByRole("alert");
    expect(screen.getByRole("alert").textContent).toContain("doesn't support web push notifications yet");
  });
});
