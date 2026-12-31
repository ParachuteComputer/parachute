// @vitest-environment jsdom
// The live watch after a sleep (T-1720): the live query is made again when the app is seen after a while away, or is
// back online (vault/wakeful.ts), and an applet is told what was added, changed and removed meanwhile. The vault's two
// watch words and the deps they run on are the app's own; only the hub's socket (`subscribe`) is stood in.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VaultClient } from "@openparachute/surface-client";
import type { VaultRecord } from "../vault/store";

type Row = { id: string; path: string; updatedAt: string };
type Handlers = { onSnapshot(n: Row[]): void; onUpsert(n: Row): void; onRemove(id: string): void };
const { sockets, client } = vi.hoisted(() => {
  const sockets: { h: Handlers; ended: boolean }[] = [];
  return { sockets, client: { subscribe: (_q: unknown, h: Handlers) => { const s = { h, ended: false }; sockets.push(s); return () => { s.ended = true; }; } } };
});
vi.mock("../vault/client", async (real) => ({ ...(await real<object>()), clientFor: () => client }));
const home = { key: "home", issuer: "https://hub.example", vault: "home", scope: "vault:home:write" } as VaultRecord;
vi.mock("../vault/store", async (real) => ({ ...(await real<object>()), findVault: () => home, listVaults: () => [home] }));

import { createVaultModule } from "./modules/vault";
import { vaultDeps } from "./vaultDeps";
import { vaultsDeps } from "../shell/vaultsDeps";

let clock = 1_800_000_000_000;
const show = (state: "visible" | "hidden") => { Object.defineProperty(document, "visibilityState", { configurable: true, value: state }); document.dispatchEvent(new Event("visibilitychange")); };
const away = (ms: number) => { show("hidden"); clock += ms; show("visible"); };
const live = () => sockets.filter((s) => !s.ended);
const soup = { id: "soup", path: "Recipes/Soup", updatedAt: "2026-12-31T10:00:00.000Z" };
const bread = { id: "bread", path: "Recipes/Bread", updatedAt: "2026-12-31T10:00:00.000Z" };
const cake = { id: "cake", path: "Recipes/Cake", updatedAt: "2026-12-31T11:00:00.000Z" };
const breadNow = { ...bread, updatedAt: "2026-12-31T11:00:00.000Z" };

beforeEach(() => { sockets.length = 0; vi.spyOn(Date, "now").mockImplementation(() => clock); });
afterEach(() => { vi.restoreAllMocks(); show("visible"); });

/** Each watch word, started: what it told the applet, and what ends it. */
const words: [string, () => Promise<{ told: string[]; stop: () => void }>][] = [
  ["vault.watch", async () => {
    const told: string[] = [];
    const m = createVaultModule(vaultDeps(client as unknown as VaultClient), { emit: (_e, d) => { const x = d as { upsert?: { id: string }; remove?: string }; told.push(x.remove ? `-${x.remove}` : `+${x.upsert!.id}`); } });
    const { id } = await m.methods.watch.run({ pathPrefix: "Recipes/" } as never, { "vault.read": ["Recipes/"] } as never, { charge: () => {}, closed: () => false } as never) as { id: string };
    return { told, stop: () => { void m.methods.unwatch.run({ id } as never, {} as never, {} as never); } };
  }],
  ["vaults.watch", async () => {
    const told: string[] = [];
    const deps = vaultsDeps({ given: () => true } as never);
    const stop = deps.watch("home", null, (e) => { const x = e as { upsert?: { id: string }; remove?: string }; told.push(x.remove ? `-${x.remove}` : `+${x.upsert!.id}`); });
    return { told, stop };
  }],
];

describe.each(words)("%s after a sleep", (_name, start) => {
  it("watches again at once, and says what was added, changed and removed meanwhile", async () => {
    const { told, stop } = await start();
    live()[0].h.onSnapshot([soup, bread]);
    told.length = 0;

    away(60_000);
    expect(sockets).toHaveLength(2);
    expect(live()).toEqual([sockets[1]]);
    live()[0].h.onSnapshot([breadNow, cake]);
    expect(told).toEqual(expect.arrayContaining(["-soup", "+bread", "+cake"]));

    window.dispatchEvent(new Event("online"));
    expect(sockets).toHaveLength(3);
    expect(live()).toHaveLength(1);

    stop();
    expect(live()).toHaveLength(0);
    away(60_000);
    window.dispatchEvent(new Event("online"));
    expect(sockets).toHaveLength(3);
  });

  it("keeps the one it has through a glance at another tab", async () => {
    const { stop } = await start();
    away(3_000);
    expect(sockets).toHaveLength(1);
    stop();
  });
});
