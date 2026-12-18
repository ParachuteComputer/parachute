// Sharing › Invite someone on Parachute Cloud (applets/vault.tsx InviteByEmail, T-476 sims): what the person sees after
// Send is the outcome of that Send, every time: never a failure left over a success, never a success left over a failure.
// Loads applets/vault.tsx through the app's sucrase transpiler (`transpile`), matching the sealed frame's loader; the kit
// stands in for the shell, and its `vaults.invite` answers as Cloud's door did in the sims.
// @vitest-environment jsdom
import React from "react";
import * as JSXRuntime from "react/jsx-runtime";
import { cleanup, configure, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadFolderApplet } from "./folderApplet.testlib";
import * as KitParts from "../kit/parts";
import * as KitScreen from "../kit/screen";
import * as KitData from "../kit/parts-data";
import * as KitIcons from "../kit/icons";
import * as KitV2 from "../kit/parts-v2";
import { when } from "../kit/when";

configure({ asyncUtilTimeout: 5000 });

const toasts: { text: string; error: boolean }[] = [];
const invite = vi.fn();
const takeBack = vi.fn();
const endFn = vi.fn();
const kit = {
  ...KitParts, ...KitScreen, ...KitData, ...KitIcons, ...KitV2, when,
  Note: ({ body }: { body: string }) => <div>{body}</div>,
  link: { parse: () => null, follow: vi.fn() },
  app: { open: vi.fn(), copy: vi.fn() },
  toast: (text: string, opts?: { error?: boolean }) => { toasts.push({ text, error: !!opts?.error }); },
  ready: vi.fn(async (): Promise<{ launch?: { vault?: string; show?: string } }> => ({ launch: { vault: "shared", show: "sharing" } })),
  onLaunch: () => () => {}, onShown: () => () => {}, onFresh: () => () => {}, onBack: () => () => {},
  vaults: {
    list: vi.fn(async (): Promise<Array<{ key: string; name: string; host: string; mine: boolean; home: boolean; level: "read" | "write"; cloud?: boolean; view: null; several?: boolean; browserInvite?: string }>> => [{ key: "shared", name: "shared", host: "cloud.example", mine: true, home: false, level: "write", cloud: true, view: null }]),
    access: vi.fn(async () => ({ level: "write", mine: true, home: false, hub: "https://cloud.example", connector: "https://cloud.example/mcp", applets: [] })),
    query: vi.fn(async () => ({ records: [] })),
    people: vi.fn(async (): Promise<{ people: Array<{ key: string; name: string | null; role: string; email?: string; signsIn?: "email" | "key" }>; invites: Array<{ id: string; name: string; email?: string; can?: "read" | "write"; expires_at: string }>; from?: string | null; byEmail?: boolean }> => ({ people: [], invites: [], from: "Mara", byEmail: true })),
    invite: (...a: unknown[]) => invite(...a),
    takeBack: (...a: unknown[]) => takeBack(...a),
    end: (...a: unknown[]) => endFn(...a),
  },
};
(globalThis as unknown as { parachute: unknown }).parachute = { saved: { get: () => undefined, set: () => {} } };

const out = await loadFolderApplet("vault", (id) => (id === "react" ? React : id === "react/jsx-runtime" ? JSXRuntime : id === "parachute" ? kit : (() => { throw new Error(id); })()));
const Vault = out.default as React.ComponentType;

async function send(email: string, name: string) {
  fireEvent.change(screen.getByLabelText("Their email"), { target: { value: email } });
  fireEvent.change(screen.getByLabelText("What you call them"), { target: { value: name } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).getAttribute("aria-busy")).not.toBe("true"));
}
const last = () => toasts[toasts.length - 1];

describe("Invite › Send on Parachute Cloud: what shows is what this Send did", () => {
  afterEach(() => { cleanup(); toasts.length = 0; invite.mockReset(); takeBack.mockReset(); endFn.mockReset(); kit.vaults.people.mockReset().mockResolvedValue({ people: [], invites: [], from: "Mara", byEmail: true }); });

  it("a refusal, then a Send that goes: the failure doesn't stay over the success; then a refusal: the old success doesn't stay over it", async () => {
    render(<Vault />);
    fireEvent.click(await screen.findByRole("button", { name: "Invite someone" }));
    await screen.findByLabelText("Their email");

    invite.mockRejectedValueOnce(new Error("Priya is in shared already."));
    await send("priya@example.com", "Priya");
    expect(last()).toEqual({ text: "Not sent: Priya is in shared already.", error: true });

    invite.mockResolvedValueOnce({ id: "abcdefghijklmnop", url: "", expires_at: "2026-12-07T12:00:00.000Z", email: "pirya@example.com" });
    await send("pirya@example.com", "Priya");
    await screen.findByText(/^Sent to pirya@example\.com\./);
    // the toast on screen now is this Send's, not the refusal before it
    expect(last().error).toBe(false);
    expect(last().text).toContain("Priya");

    invite.mockRejectedValueOnce(new Error("Parachute's sign-in to shared has ended. Sign in again in Settings › Vaults."));
    await send("jo@example.com", "Jo");
    expect(last().error).toBe(true);
    expect(screen.queryByText(/^Sent to /)).toBeNull();
  });

  it("Can only read: the form says they read it, not that their changes show under a name", async () => {
    render(<Vault />);
    fireEvent.click(await screen.findByRole("button", { name: "Invite someone" }));
    fireEvent.change(await screen.findByLabelText("What you call them"), { target: { value: "Priya" } });
    expect(screen.getByText(/We mail them an invite/).textContent).toContain("Their changes show as Priya");
    fireEvent.click(screen.getByRole("button", { name: "Can only read" }));
    expect(screen.getByText(/We mail them an invite/).textContent).not.toMatch(/changes show/);
    expect(screen.getByText(/We mail them an invite/).textContent).toContain("Priya can read everything in shared, not change it.");
  });

  it("in native shell on a Cloud vault, replaces Invite someone with browser handoff message and button (P0-2)", async () => {
    kit.vaults.list.mockResolvedValueOnce([{
      key: "shared", name: "shared", host: "cloud.example", mine: true, home: false,
      level: "write" as const, cloud: true, view: null, browserInvite: "https://my.parachute.computer",
    }]);
    kit.link.follow.mockReset();
    render(<Vault />);
    await screen.findByText(/Invite people from your browser for now/);
    expect(screen.queryByRole("button", { name: "Invite someone" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open in browser" }));
    expect(kit.link.follow).toHaveBeenCalledWith("https://my.parachute.computer");
  });

  it("picks the email invite flow from v.cloud even when people() fails, never falling back to Make the link (P1-5)", async () => {
    kit.vaults.people.mockRejectedValueOnce(new Error("temporarily down"));
    render(<Vault />);
    fireEvent.click(await screen.findByRole("button", { name: "Invite someone" }));
    // Enter "Your name" since people() failed before supplying `from`
    fireEvent.change(await screen.findByLabelText(/Your name/), { target: { value: "Mara" } });
    fireEvent.click(screen.getByRole("button", { name: "Keep" }));
    await screen.findByLabelText("Their email");
    expect(screen.queryByRole("button", { name: "Make the link" })).toBeNull();
  });

  it("shows can label, Send again button, and spam note on pending Cloud invites (P1-5)", async () => {
    kit.vaults.people.mockResolvedValue({
      people: [],
      invites: [
        { id: "inv-1", name: "Bo", email: "bo@example.com", can: "read", expires_at: "2026-12-14T00:00:00Z" },
        { id: "inv-2", name: "Priya", email: "priya@example.com", can: "write", expires_at: "2026-12-14T00:00:00Z" },
      ],
      from: "Mara",
      byEmail: true,
    });
    invite.mockResolvedValueOnce({ id: "inv-1b", url: "", expires_at: "2026-12-15T00:00:00Z", email: "bo@example.com" });

    render(<Vault />);
    await screen.findByText(/invited · can only read · bo@example\.com · until/);
    await screen.findByText(/invited · can change · priya@example\.com · until/);
    expect(screen.getByText(/If it doesn't arrive, ask them to check spam\./)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Send again to Bo/i }));
    await waitFor(() => expect(invite).toHaveBeenCalledWith("shared", "Bo", "Mara", { email: "bo@example.com", can: "read" }));
  });

  it("re-reads people immediately when sending returns 'mail didn't go' (P1-5)", async () => {
    render(<Vault />);
    fireEvent.click(await screen.findByRole("button", { name: "Invite someone" }));
    await screen.findByLabelText("Their email");
    const callsBefore = kit.vaults.people.mock.calls.length;

    invite.mockRejectedValueOnce(new Error("The invite is made, but its mail to bo@example.com didn't go. Take it back and try again."));
    await send("bo@example.com", "Bo");
    await waitFor(() => expect(kit.vaults.people.mock.calls.length).toBeGreaterThan(callsBefore));
  });

  it("shows 'Already used or taken back' and refreshes people on Take back 404/false, and refreshes on End failure (P1-5)", async () => {
    kit.vaults.people.mockResolvedValue({
      people: [{ key: "u-1", name: "Priya", role: "member", email: "priya@example.com", signsIn: "email" }],
      invites: [{ id: "inv-1", name: "Bo", email: "bo@example.com", can: "read", expires_at: "2026-12-14T00:00:00Z" }],
      from: "Mara",
      byEmail: true,
    });
    takeBack.mockResolvedValueOnce({ takenBack: false });
    endFn.mockRejectedValueOnce(new Error("server hiccup"));

    render(<Vault />);
    const tb = await screen.findByRole("button", { name: /Take back the invite for Bo/i });
    const beforeTb = kit.vaults.people.mock.calls.length;
    fireEvent.click(tb);
    await waitFor(() => expect(toasts.some((t) => /Already used or taken back/i.test(t.text))).toBe(true));
    expect(kit.vaults.people.mock.calls.length).toBeGreaterThan(beforeTb);

    const beforeEnd = kit.vaults.people.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: /^End Priya$/i }));
    await waitFor(() => expect(kit.vaults.people.mock.calls.length).toBeGreaterThan(beforeEnd));
  });

  it("shows 'Opens in your browser for now' and an Open in browser button for browserOnly Cloud shared vaults in the Vaults list (P0-2)", async () => {
    (kit.vaults as Record<string, unknown>).others = vi.fn(async () => [{
      ref: "https://cloud.parachute.computer recipes",
      name: "recipes",
      host: "cloud.parachute.computer",
      mine: false,
      may: "read",
      hidden: false,
      elsewhere: false,
      browserOnly: true,
      page: "https://my.parachute.computer",
    }]);
    kit.vaults.list.mockResolvedValueOnce([
      { key: "home", name: "home", host: "cloud.parachute.computer", mine: true, home: true, level: "write" as const, cloud: true, view: null, several: true },
      { key: "work", name: "work", host: "cloud.parachute.computer", mine: true, home: false, level: "read" as const, cloud: true, view: null, several: true },
    ]);
    kit.ready.mockResolvedValueOnce({ launch: {} });
    // Force Vault to open on the list view via saved state
    (globalThis as unknown as { parachute: { saved: { get: (k: string) => unknown; set: () => void } } }).parachute = {
      saved: { get: (k: string) => (k === "at" ? { vault: null, list: true, type: null, record: null } : undefined), set: () => {} },
    };
    kit.link.follow.mockReset();

    render(<Vault />);
    await screen.findByText(/Opens in your browser for now/);
    fireEvent.click(screen.getByRole("button", { name: "Open in browser" }));
    expect(kit.link.follow).toHaveBeenCalledWith("https://my.parachute.computer");

    // restore default saved stub
    (globalThis as unknown as { parachute: unknown }).parachute = { saved: { get: () => undefined, set: () => {} } };
    delete (kit.vaults as Record<string, unknown>).others;
  });
});
