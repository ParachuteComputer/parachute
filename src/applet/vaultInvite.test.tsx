// Sharing › Invite someone on Parachute Cloud (applets/vault.tsx InviteByEmail, T-476 sims): what the person sees after
// Send is the outcome of that Send, every time: never a failure left over a success, never a success left over a failure.
// Loads applets/vault.tsx through the app's sucrase transpiler (`transpile`), matching the sealed frame's loader; the kit
// stands in for the shell, and its `vaults.invite` answers as Cloud's door did in the sims.
// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import React from "react";
import * as JSXRuntime from "react/jsx-runtime";
import { cleanup, configure, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { transpile } from "./code";
import * as KitParts from "../kit/parts";
import * as KitScreen from "../kit/screen";
import * as KitData from "../kit/parts-data";
import { when } from "../kit/when";

configure({ asyncUtilTimeout: 5000 });

const toasts: { text: string; error: boolean }[] = [];
const invite = vi.fn();
const kit = {
  ...KitParts, ...KitScreen, ...KitData, when,
  Note: ({ body }: { body: string }) => <div>{body}</div>,
  link: { parse: () => null, follow: vi.fn() },
  app: { open: vi.fn(), copy: vi.fn() },
  toast: (text: string, opts?: { error?: boolean }) => { toasts.push({ text, error: !!opts?.error }); },
  ready: vi.fn(async () => ({ launch: { vault: "shared", show: "sharing" } })),
  onLaunch: () => () => {}, onShown: () => () => {}, onFresh: () => () => {}, onBack: () => () => {},
  vaults: {
    list: vi.fn(async () => [{ key: "shared", name: "shared", host: "cloud.example", mine: true, home: false, level: "write" as const, cloud: true, view: null }]),
    access: vi.fn(async () => ({ level: "write", mine: true, home: false, hub: "https://cloud.example", connector: "https://cloud.example/mcp", applets: [] })),
    query: vi.fn(async () => ({ records: [] })),
    people: vi.fn(async () => ({ people: [], invites: [], from: "Mara", byEmail: true })),
    invite: (...a: unknown[]) => invite(...a),
  },
};
(globalThis as unknown as { parachute: unknown }).parachute = { saved: { get: () => undefined, set: () => {} } };

const compiled = await transpile(readFileSync(join(process.cwd(), "applets", "vault.tsx"), "utf8"), "tsx");
if (!compiled.ok) throw new Error(`applets/vault.tsx failed to compile: ${compiled.error}`);
const out: Record<string, unknown> = {};
new Function("require", "exports", compiled.js)((id: string) => (id === "react" ? React : id === "react/jsx-runtime" ? JSXRuntime : id === "parachute" ? kit : (() => { throw new Error(id); })()), out);
const Vault = out.default as React.ComponentType;

async function send(email: string, name: string) {
  fireEvent.change(screen.getByLabelText("Their email"), { target: { value: email } });
  fireEvent.change(screen.getByLabelText("What you call them"), { target: { value: name } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).getAttribute("aria-busy")).not.toBe("true"));
}
const last = () => toasts[toasts.length - 1];

describe("Invite › Send on Parachute Cloud: what shows is what this Send did", () => {
  afterEach(() => { cleanup(); toasts.length = 0; invite.mockReset(); });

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

    invite.mockRejectedValueOnce(new Error("Parachute's sign-in to shared has ended. Sign in again from Settings."));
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
});
