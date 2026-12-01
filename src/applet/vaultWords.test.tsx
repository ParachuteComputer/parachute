// Vault's words on a record (applets/vault.tsx), T-476 walk: "No longer a invoice." when a type is taken off (noa 54),
// and the raw code `no_reach` on the record after the account was deleted (tomas 67, iris 99). Loads applets/vault.tsx
// through the app's sucrase transpiler, as vaultFolders.test.tsx does; only the vault's answers (the kit's `vaults`) are
// faked.
// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import React from "react";
import * as JSXRuntime from "react/jsx-runtime";
import { cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { transpile } from "./code";
import * as KitParts from "../kit/parts";
import * as KitScreen from "../kit/screen";
import * as KitData from "../kit/parts-data";
import { when } from "../kit/when";

configure({ asyncUtilTimeout: 5000 });

const toasts: { text: string; opts?: { error?: boolean } }[] = [];
const getFn = vi.fn();
const updateFn = vi.fn();
const watchers: ((e: { upsert?: { id: string } }) => void)[] = [];
const at = new Date(Date.now() - 60_000).toISOString();
const INVOICE = { id: "r-inv", path: "Invoices/Harbor menu", title: "Harbor menu", createdAt: at, updatedAt: at, types: ["invoice"], tags: [], fields: {}, body: "Sent Nov 3.", links: [] };
// what a vault answers once the hub refuses this device's sign-in and its refresh (shell/vaultsDeps.ts, modules/vaults.ts)
const NO_REACH = new Error("no_reach");

const kit = {
  ...KitParts, ...KitScreen, ...KitData, when,
  Note: ({ body }: { body: string }) => <div data-testid="note-body">{body}</div>,
  link: { parse: () => null, follow: vi.fn() },
  app: { open: vi.fn(), copy: vi.fn() },
  toast: (text: string, opts?: { error?: boolean }) => { toasts.push({ text, opts }); },
  ready: vi.fn(async () => ({ launch: { vault: "home", record: "r-inv" } })),
  onLaunch: () => () => {},
  onShown: () => () => {},
  onFresh: () => () => {},
  onBack: () => () => {},
  vaults: {
    list: vi.fn(async () => [{ key: "home", name: "home", host: "127.0.0.1", mine: true, home: true, level: "write" as const }]),
    query: vi.fn(async () => ({ records: [INVOICE], more: false, read: 1 })),
    get: (...a: unknown[]) => getFn(...a),
    update: (...a: unknown[]) => updateFn(...a),
    create: vi.fn(),
    types: vi.fn(async () => [{ name: "invoice", kind: "type", count: 1, description: null, fields: {} }, { name: "order", kind: "type", count: 1, description: null, fields: {} }]),
    folders: vi.fn(async () => []),
    history: vi.fn(async () => []),
    applets: vi.fn(async () => []),
    watch: (_k: string, _t: unknown, cb: (e: { upsert?: { id: string } }) => void) => { watchers.push(cb); return () => {}; },
  },
};
const saved = new Map<string, unknown>();
(globalThis as unknown as { parachute: unknown }).parachute = { saved: { get: (k: string) => saved.get(k), set: (k: string, v: unknown) => { if (v == null) saved.delete(k); else saved.set(k, v); } } };

const compiled = await transpile(readFileSync(join(process.cwd(), "applets", "vault.tsx"), "utf8"), "tsx");
if (!compiled.ok) throw new Error(`applets/vault.tsx failed to compile: ${compiled.error}`);
const out: Record<string, unknown> = {};
new Function("require", "exports", compiled.js)((id: string) => (id === "react" ? React : id === "react/jsx-runtime" ? JSXRuntime : id === "parachute" ? kit : (() => { throw new Error(id); })()), out);
const Vault = out.default as React.ComponentType;

describe("Vault's words on a record", () => {
  beforeEach(() => {
    saved.clear(); toasts.length = 0; watchers.length = 0;
    getFn.mockReset().mockImplementation(async () => INVOICE);
    updateFn.mockReset().mockImplementation(async (_v: string, _id: string, c: { types?: { remove?: string[] } }) => ({ ...INVOICE, types: INVOICE.types.filter((t) => !c.types?.remove?.includes(t)) }));
  });
  afterEach(() => { cleanup(); });

  it("says \"No longer an invoice.\" when a type that starts with a vowel is taken off", async () => {
    render(<Vault />);
    const chip = await waitFor(() => { const c = document.querySelector<HTMLElement>(".chip.type"); expect(c?.textContent).toMatch(/^invoice/); return c!; });
    fireEvent.click(within(chip).getByRole("button", { name: "×" }));
    await waitFor(() => expect(toasts.map((t) => t.text)).toContain("No longer an invoice."), { timeout: 2000 });
    expect(toasts.map((t) => t.text).join(" ")).not.toMatch(/\ba invoice\b/);
  });

  it("a record the vault no longer lets this app read says so in words, with no code on the screen", async () => {
    getFn.mockReset().mockRejectedValue(NO_REACH);
    render(<Vault />);
    await waitFor(() => expect(document.querySelector(".pa-problem")).not.toBeNull());
    // the app's words for it (src/vault/failure.ts endedSaying), one sentence per cause
    expect(document.body.textContent).toMatch(/Parachute's sign-in to \S+ has ended\. Sign in again from Settings\./);
    expect(document.body.textContent).not.toMatch(/no_reach/);
  });

  it("a record shown, read again after the vault stopped letting this app in: words in the toast, no code", async () => {
    render(<Vault />);
    await screen.findAllByText("Harbor menu");
    getFn.mockReset().mockRejectedValue(NO_REACH);
    watchers.forEach((w) => w({ upsert: { id: "r-inv" } }));
    await waitFor(() => expect(toasts.some((t) => t.opts?.error)).toBe(true));
    const said = toasts.filter((t) => t.opts?.error).map((t) => t.text).join(" ");
    expect(said).toMatch(/Parachute's sign-in to this vault has ended, or its owner ended your access/);
    expect(said).not.toMatch(/no_reach/);
  });
});
