// Vault's words on a record (applets/vault.tsx), T-476 walk: "No longer a invoice." when a type is taken off (noa 54),
// and the raw code `no_reach` on the record after the account was deleted (tomas 67, iris 99). Loads applets/vault.tsx
// through the app's sucrase transpiler, as vaultFolders.test.tsx does; only the vault's answers (the kit's `vaults`) are
// faked.
// @vitest-environment jsdom
import React from "react";
import * as JSXRuntime from "react/jsx-runtime";
import { cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadFolderApplet } from "./folderApplet.testlib";
import * as KitParts from "../kit/parts";
import * as KitScreen from "../kit/screen";
import * as KitData from "../kit/parts-data";
import * as KitIcons from "../kit/icons";
import * as KitV2 from "../kit/parts-v2";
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
  ...KitParts, ...KitScreen, ...KitData, ...KitIcons, ...KitV2, when,
  Note: ({ body }: { body: string }) => <div data-testid="note-body">{body}</div>,
  link: { parse: () => null, follow: vi.fn() },
  app: { open: vi.fn(), copy: vi.fn(), signInAgain: vi.fn(async () => true) },
  toast: (text: string, opts?: { error?: boolean }) => { toasts.push({ text, opts }); },
  ready: vi.fn(async () => ({ launch: { vault: "home", record: "r-inv" } })),
  onLaunch: () => () => {},
  onShown: () => () => {},
  onFresh: () => () => {},
  onBack: () => () => {},
  vaults: {
    list: vi.fn(async (): Promise<Array<{ key: string; name: string; host: string; mine: boolean; home: boolean; level: "read" | "write"; cloud?: boolean }>> => [{ key: "home", name: "home", host: "127.0.0.1", mine: true, home: true, level: "write" }]),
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

const out = await loadFolderApplet("vault", (id) => (id === "react" ? React : id === "react/jsx-runtime" ? JSXRuntime : id === "parachute" ? kit : (() => { throw new Error(id); })()));
const Vault = out.default as React.ComponentType;

describe("Vault's words on a record", () => {
  beforeEach(() => {
    saved.clear(); toasts.length = 0; watchers.length = 0;
    getFn.mockReset().mockImplementation(async () => INVOICE);
    kit.vaults.create.mockReset();
    kit.app.signInAgain.mockReset().mockResolvedValue(true);
    updateFn.mockReset().mockImplementation(async (_v: string, _id: string, c: { types?: { remove?: string[] } }) => ({ ...INVOICE, types: INVOICE.types.filter((t) => !c.types?.remove?.includes(t)) }));
  });
  afterEach(() => { cleanup(); });

  it("says \"No longer an invoice.\" when a type that starts with a vowel is taken off", async () => {
    render(<Vault />);
    // (taken off while writing: reading shows the chip with nothing to tap)
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const chip = await waitFor(() => { const c = document.querySelector<HTMLElement>(".chip.type"); expect(c?.textContent).toMatch(/^invoice/); return c!; });
    fireEvent.click(within(chip).getByRole("button", { name: "Take off invoice" }));
    await waitFor(() => expect(toasts.map((t) => t.text)).toContain("No longer an invoice."), { timeout: 2000 });
    expect(toasts.map((t) => t.text).join(" ")).not.toMatch(/\ba invoice\b/);
  });

  it("a record the vault no longer lets this app read says so in words with a working Sign in again button, no code on screen", async () => {
    getFn.mockReset().mockRejectedValue(NO_REACH);
    render(<Vault />);
    await waitFor(() => expect(document.querySelector(".pa-problem")).not.toBeNull());
    // the app's words for it (src/copy/signInEnded.ts), one sentence per cause, with a real working Sign in again action
    expect(document.body.textContent).toMatch(/Parachute's sign-in to \S+ has ended\./);
    expect(document.body.textContent).not.toMatch(/no_reach|from Settings|See Settings/);
    fireEvent.click(screen.getByRole("button", { name: "Sign in again" }));
    expect(kit.app.signInAgain).toHaveBeenCalledWith({ vault: "home" });
  });

  it("a record shown, read again after the vault stopped letting this app in: words in the toast, no code", async () => {
    render(<Vault />);
    await screen.findAllByText("Harbor menu");
    getFn.mockReset().mockRejectedValue(NO_REACH);
    watchers.forEach((w) => w({ upsert: { id: "r-inv" } }));
    await waitFor(() => expect(toasts.some((t) => t.opts?.error)).toBe(true));
    const said = toasts.filter((t) => t.opts?.error).map((t) => t.text).join(" ");
    expect(said).toMatch(/Parachute's sign-in to this vault has ended/);
    expect(said).not.toMatch(/no_reach|See Settings/);
  });

  it("sends if_body_rev on a whole-body save, keeps words on a transcript conflict, and reloads on Keep mine", async () => {
    let rev = "aaaa1111aaaa1111";
    let body = "_Transcript pending._";
    getFn.mockReset().mockImplementation(async () => ({ ...INVOICE, body, body_rev: rev }));
    updateFn.mockReset().mockImplementation(async (_v: string, _id: string, c: { if_updated_at?: string; if_body_rev?: string; body?: string }) => {
      if (c.if_body_rev && c.if_body_rev !== rev) throw new Error("conflict: it changed since it was read");
      body = c.body ?? body;
      rev = "cccc3333cccc3333";
      return { ...INVOICE, body, body_rev: rev };
    });

    render(<Vault />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const box = (await screen.findByLabelText("The note's words")) as HTMLTextAreaElement;

    // A transcript arrives without moving updatedAt
    body = "Transcribed voice entry.";
    rev = "bbbb2222bbbb2222";

    fireEvent.change(box, { target: { value: "My typed words." } });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));

    // Conflict message appears, transcript was not overwritten, and person's words stay in box
    await screen.findByText(/It changed somewhere else while you wrote\. Your words are still here\./);
    expect(updateFn).toHaveBeenCalledWith("home", "r-inv", expect.objectContaining({
      if_updated_at: at,
      if_body_rev: "aaaa1111aaaa1111",
      body: "My typed words.",
    }));
    expect(body).toBe("Transcribed voice entry.");
    expect(box.value).toBe("My typed words.");

    // Keep mine reloads the new body_rev and saves against it
    fireEvent.click(screen.getByRole("button", { name: "Keep mine" }));
    await waitFor(() => expect(updateFn).toHaveBeenCalledTimes(2));
    expect(updateFn.mock.calls[1][2]).toMatchObject({
      if_updated_at: at,
      if_body_rev: "bbbb2222bbbb2222",
      body: "My typed words.",
    });
    expect(body).toBe("My typed words.");
  });

  it("a type taken off while words are written keeps the revision they were written over: a transcript isn't saved over", async () => {
    let body = "_Transcribing…_", rev = "aaaa1111aaaa1111";
    // leaving with words not saved keeps them as a note of their own
    kit.vaults.create.mockImplementation(async () => ({ ...INVOICE, id: "r-kept", path: "Notes/kept" }));
    getFn.mockReset().mockImplementation(async () => ({ ...INVOICE, body, body_rev: rev }));
    updateFn.mockReset().mockImplementation(async (_v: string, _id: string, c: { if_body_rev?: string; body?: string; types?: { remove?: string[] } }) => {
      if (c.if_body_rev && c.if_body_rev !== rev) throw new Error("conflict: it changed since it was read");
      if (c.body !== undefined) { body = c.body; rev = "cccc3333cccc3333"; }
      return { ...INVOICE, types: INVOICE.types.filter((t) => !c.types?.remove?.includes(t)), body, ...(c.body !== undefined ? { body_rev: rev } : {}) };
    });
    render(<Vault />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    await screen.findByLabelText("The note's words");
    // the transcript lands (the body moves, its revision with it), then a type is taken off: the read after it has both
    body = "Heard: buy kale."; rev = "bbbb2222bbbb2222";
    const chip = await waitFor(() => { const c = document.querySelector<HTMLElement>(".chip.type"); expect(c?.textContent).toMatch(/^invoice/); return c!; });
    fireEvent.click(within(chip).getByRole("button", { name: "Take off invoice" }));
    await waitFor(() => expect(getFn.mock.calls.length).toBeGreaterThan(1));
    await waitFor(() => expect(toasts.map((t) => t.text)).toContain("No longer an invoice."));
    fireEvent.change(screen.getByLabelText("The note's words"), { target: { value: "_Transcribing…_ Mine." } });
    await screen.findByText(/It changed somewhere else while you wrote\. Your words are still here\./);
    expect(updateFn.mock.calls.find((c) => c[2].body !== undefined)?.[2]).toMatchObject({ if_body_rev: "aaaa1111aaaa1111" });
    expect(body).toBe("Heard: buy kale.");
  });

  it("a type taken off while words are written, refused because the record moved: the words' revision stays too", async () => {
    let body = "_Transcribing…_", rev = "aaaa1111aaaa1111", updated = at;
    kit.vaults.create.mockImplementation(async () => ({ ...INVOICE, id: "r-kept", path: "Notes/kept" }));
    getFn.mockReset().mockImplementation(async () => ({ ...INVOICE, updatedAt: updated, body, body_rev: rev }));
    updateFn.mockReset().mockImplementation(async (_v: string, _id: string, c: { if_updated_at?: string; if_body_rev?: string; body?: string }) => {
      if (c.if_updated_at !== updated || (c.if_body_rev && c.if_body_rev !== rev)) throw new Error("conflict: it changed since it was read");
      if (c.body !== undefined) body = c.body;
      return { ...INVOICE, updatedAt: updated, body };
    });
    render(<Vault />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    await screen.findByLabelText("The note's words");
    // another device changed the words meanwhile: the body and updatedAt both moved, so taking the type off is refused
    body = "Theirs."; rev = "bbbb2222bbbb2222"; updated = new Date().toISOString();
    const chip = await waitFor(() => { const c = document.querySelector<HTMLElement>(".chip.type"); expect(c?.textContent).toMatch(/^invoice/); return c!; });
    fireEvent.click(within(chip).getByRole("button", { name: "Take off invoice" }));
    await waitFor(() => expect(getFn.mock.calls.length).toBeGreaterThan(1));
    fireEvent.change(screen.getByLabelText("The note's words"), { target: { value: "_Transcribing…_ Mine." } });
    await screen.findByText(/It changed somewhere else while you wrote\. Your words are still here\./);
    expect(body).toBe("Theirs.");
  });

  it("omits if_body_rev on a pre-#210 hub that returned no body_rev", async () => {
    render(<Vault />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const box = (await screen.findByLabelText("The note's words")) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "Updated without rev." } });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(updateFn).toHaveBeenCalledTimes(1));
    expect(updateFn.mock.calls[0][2]).toMatchObject({ if_updated_at: at, body: "Updated without rev." });
    expect("if_body_rev" in updateFn.mock.calls[0][2]).toBe(false);
  });

  it("after an owner ends access to someone else's vault, offers 'Remove from this device' as the primary action instead of 'Sign in again' (P1-6)", async () => {
    kit.vaults.list.mockResolvedValueOnce([{ key: "shared", name: "shared", host: "cloud.example", mine: false, home: false, level: "read" as const, cloud: true }]);
    kit.ready.mockResolvedValueOnce({ launch: { vault: "shared", record: "r-inv" } });
    getFn.mockReset().mockRejectedValue(NO_REACH);
    render(<Vault />);
    await waitFor(() => expect(document.querySelector(".pa-problem")).not.toBeNull());
    expect(document.body.textContent).toContain("You no longer reach shared. Its owner may have ended your access.");
    expect(screen.queryByRole("button", { name: "Sign in again" })).toBeNull();
    const btn = screen.getByRole("button", { name: "Remove from this device" });
    fireEvent.click(btn);
    expect(kit.app.signInAgain).toHaveBeenCalledWith({ vault: "shared" });
  });

  it("on Cloud, treats someone else's vault held for reading with unknown may as read-only (hides Edit) (P1-6)", async () => {
    kit.vaults.list.mockResolvedValueOnce([{ key: "shared", name: "shared", host: "cloud.example", mine: false, home: false, level: "read" as const, cloud: true }]);
    kit.ready.mockResolvedValueOnce({ launch: { vault: "shared", record: "r-inv" } });
    render(<Vault />);
    await screen.findAllByText("Harbor menu");
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });
});
