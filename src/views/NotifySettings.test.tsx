// Settings → Notifications (T-668 1.3): the device's detail picker and Send test for each door and vault home. Only the
// Tauri bridge is stood in for (the phone's side); the view, sendTest and the outcome wording are the real ones.
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import NotifySettings, { SenderTests, testLine } from "./NotifySettings";
import { hubSender, keepHubs } from "../services/senders";
import { saveVault } from "../vault/store";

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
