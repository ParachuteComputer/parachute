// T-629: an empty vault in Vault's applet (applets/vault.tsx). One of the person's own welcomes them (Connect your AI
// among its first things); one shared with them on Parachute Cloud that they may change says only that nothing is
// written yet, with New note: their AI doesn't reach it through Connect. Loaded as vaultInvite.test.tsx loads it.
// @vitest-environment jsdom
import React from "react";
import * as JSXRuntime from "react/jsx-runtime";
import { cleanup, configure, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadFolderApplet } from "./folderApplet.testlib";
import * as KitParts from "../kit/parts";
import * as KitScreen from "../kit/screen";
import * as KitData from "../kit/parts-data";
import * as KitIcons from "../kit/icons";
import * as KitV2 from "../kit/parts-v2";
import { when } from "../kit/when";

configure({ asyncUtilTimeout: 8000 });

type Row = { key: string; name: string; host: string; mine: boolean; home: boolean; level: "read" | "write"; cloud?: boolean; may?: "read" | "write"; view: null };
let held: Row = { key: "recipes", name: "recipes", host: "cloud.example", mine: false, home: false, level: "write", cloud: true, may: "write", view: null };
const kit = {
  ...KitParts, ...KitScreen, ...KitData, ...KitIcons, ...KitV2, when,
  Note: ({ body }: { body: string }) => <div>{body}</div>,
  Write: () => <div>Write</div>,
  Link: ({ children }: { children?: React.ReactNode }) => <a>{children}</a>,
  link: { parse: () => null, follow: vi.fn() },
  app: { open: vi.fn(), copy: vi.fn() },
  toast: () => {},
  ready: vi.fn(async () => ({ launch: { vault: held.key } })),
  onLaunch: () => () => {}, onShown: () => () => {}, onFresh: () => () => {}, onBack: () => () => {},
  vaults: {
    list: vi.fn(async () => [held]),
    access: vi.fn(async () => ({ level: held.level, mine: held.mine, home: held.home, hub: "https://cloud.example", connector: null, applets: [] })),
    query: vi.fn(async () => ({ records: [] })),
    people: vi.fn(async () => ({ people: null, why: "not_owner" })),
    watch: vi.fn(() => () => {}),
  },
};
(globalThis as unknown as { parachute: unknown }).parachute = { saved: { get: () => undefined, set: () => {} } };

const out = await loadFolderApplet("vault", (id) => (id === "react" ? React : id === "react/jsx-runtime" ? JSXRuntime : id === "parachute" ? kit : (() => { throw new Error(id); })()));
const Vault = out.default as React.ComponentType;

afterEach(() => cleanup());

describe("an empty vault in Vault (T-629)", () => {
  it("shared with them on Cloud, may change it: New note and 'Nothing written', not the owner's welcome", async () => {
    held = { key: "recipes", name: "recipes", host: "cloud.example", mine: false, home: false, level: "write", cloud: true, may: "write", view: null };
    render(<Vault />);
    await screen.findByText("Nothing written in recipes yet.");
    expect(screen.getByRole("button", { name: "New note" })).toBeTruthy();
    expect(screen.queryByText(/A vault keeps your notes/)).toBeNull();
  });

  it("their own: the welcome", async () => {
    held = { key: "mine", name: "mine", host: "cloud.example", mine: true, home: true, level: "write", cloud: true, view: null };
    render(<Vault />);
    await screen.findByText(/A vault keeps your notes/);
  });

  it("on a computer, empty: one column at a reading width, not the list's narrow column beside an empty page (T-601)", async () => {
    const was = globalThis.matchMedia;
    globalThis.matchMedia = ((q: string) => ({ matches: /min-width: 900px/.test(q), addEventListener() {}, removeEventListener() {} })) as unknown as typeof matchMedia;
    try {
      held = { key: "mine", name: "mine", host: "cloud.example", mine: true, home: true, level: "write", cloud: true, view: null };
      render(<Vault />);
      await screen.findByText(/A vault keeps your notes/);
      const page = document.querySelector("main.pa-page")!;
      expect(page.classList.contains("vlt-empty")).toBe(true);
      expect(page.classList.contains("pa-wide")).toBe(false);
      expect(document.querySelector(".np.pair")).toBeNull();
      expect(document.querySelector(".vlt .hint")).toBeNull();
      // Start here's rows sit in the welcome, where they are said whole (styles.css: no ellipsis)
      expect(screen.getByText("Write a note").closest(".welcome")).not.toBeNull();
    } finally { globalThis.matchMedia = was; }
  });
});
