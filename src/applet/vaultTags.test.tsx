// Vault's Tags list on a schema-34 vault (T-700 P2-4): the types door lists types alone there, so a vault's plain #tags
// come from /tags. The real Vault applet (applets/vault.tsx) and the real vaults module (modules/vaults.ts); only the
// hub's answers are made up.
// @vitest-environment jsdom
import React from "react";
import * as JSXRuntime from "react/jsx-runtime";
import { cleanup, configure, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadFolderApplet } from "./folderApplet.testlib";
import { createRouter } from "./router";
import { createVaultsModule, type VaultsDeps } from "./modules/vaults";
import * as KitParts from "../kit/parts";
import * as KitScreen from "../kit/screen";
import * as KitData from "../kit/parts-data";
import { when } from "../kit/when";

configure({ asyncUtilTimeout: 5000 });

/** A hub whose types door lists types alone (as on schema 34), and whose /tags lists every name, types too. */
function hub(shape: "v34" | "legacy") {
  const asked: string[] = [];
  const deps = {
    list: () => [{ key: "home", name: "home", host: "hub.example", mine: true, home: true, level: "write", connector: "https://hub.example/vault/home/mcp", view: null, reach: "anyone" }],
    door: async () => "records",
    shape: async () => shape,
    async request(_v: string, method: string, path: string) {
      asked.push(`${method} ${path.split("?")[0]}`);
      if (path.startsWith("/types")) return [{ name: "book", kind: "type", count: 2, fields: { status: { type: "string" } } }];
      if (path.startsWith("/tags")) return [{ name: "book", count: 2 }, { name: "recipe", count: 3 }, { name: "applet", count: 1 }, { name: "unused", count: 0 }];
      return [];
    },
    applets: async () => [], watch: () => () => {}, access: async () => { throw new Error("no"); }, revoke: async () => {}, readOnly: async () => {}, confirm: async () => "yes", emit: () => {},
  } as unknown as VaultsDeps;
  const router = createRouter([createVaultsModule(["vaults"], deps)]);
  const call = (method: string, params: unknown) => router.call("vaults", method, params, {}, { charge() {}, closed: () => false });
  return { call, asked };
}

let route: ReturnType<typeof hub>["call"] = hub("v34").call;
const kit = {
  ...KitParts, ...KitScreen, ...KitData, when,
  Note: ({ body }: { body: string }) => <div>{body}</div>,
  link: { parse: () => null, follow: vi.fn() },
  app: { open: vi.fn(), copy: vi.fn() },
  toast: () => {},
  ready: async () => ({ launch: { vault: "home", show: "tables" } }),
  onLaunch: () => () => {}, onShown: () => () => {}, onFresh: () => () => {}, onBack: () => () => {},
  vaults: {
    list: () => route("list", {}),
    types: (vault: string) => route("types", { vault }),
    query: async () => ({ records: [], more: false, read: 0 }),
    folders: async () => [],
    history: async () => [],
    applets: async () => [],
    watch: () => () => {},
  },
};
const saved = new Map<string, unknown>();
(globalThis as unknown as { parachute: unknown }).parachute = {
  saved: { get: (k: string) => saved.get(k), set: (k: string, v: unknown) => { if (v == null) saved.delete(k); else saved.set(k, v); } },
};
const Vault = (await loadFolderApplet("vault", (id) => (id === "react" ? React : id === "react/jsx-runtime" ? JSXRuntime : id === "parachute" ? kit : (() => { throw new Error(id); })()))).default as React.ComponentType;

afterEach(() => { cleanup(); saved.clear(); });

describe("Vault's Tags on a schema-34 vault (T-700)", () => {
  it("lists the vault's plain #tags from /tags beside its types, never a type twice nor the app's own names", async () => {
    const h = hub("v34");
    route = h.call;
    render(<Vault />);
    const tags = await screen.findByRole("region", { name: "Tags" });
    expect(within(tags).getByText("#recipe")).toBeTruthy();
    expect(within(tags).queryByText("#book")).toBeNull();
    expect(within(tags).queryByText("#applet")).toBeNull();
    expect(within(tags).queryByText("#unused")).toBeNull();
    expect(within(await screen.findByRole("region", { name: "Types" })).getByText(/book/i)).toBeTruthy();
    expect(h.asked).toContain("GET /tags");
  });
  it("below schema 34 the types door's answer is the whole list: /tags isn't asked", async () => {
    const h = hub("legacy");
    expect(await h.call("types", { vault: "home" })).toEqual([expect.objectContaining({ name: "book", kind: "type" })]);
    expect(h.asked).not.toContain("GET /tags");
  });
});
