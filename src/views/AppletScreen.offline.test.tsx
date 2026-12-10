// An applet the person allowed, opened while its vault can't be reached (T-679 0.2): before, the screen read its note,
// the vault's role tags and its imports from the hub and showed "Parachute can't reach …", though this device kept a
// verified copy of the release it allowed. Now that release runs, verified as ever (its bytes hash to what this device
// allows now, under an Allow not revoked), with one quiet line saying so. A tampered or no-longer-allowed release still
// doesn't run. The screen, the self-test runner, its gate, the grant store, the release store and the vault client are
// real; faked: the network (every request throws, as fetch does offline) and the probe frames (jsdom has none to probe).
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { PROBE_CHECKS } from "../applet/selftest/probe";

const held: (() => void)[] = [];
vi.mock("../applet/selftest/ProbeFrame", () => ({
  default: ({ nav, onDone }: { nav: boolean; onDone: (o: { report: unknown; violation: boolean }) => void }) => {
    held.push(() => onDone(nav ? { report: null, violation: true } : { report: Object.fromEntries(PROBE_CHECKS.map((c) => [c.id, true])), violation: false }));
    return null;
  },
}));

const rec = { issuer: "https://hub.example", vault: "home", url: "https://hub.example/vault/home", tokenEndpoint: "https://hub.example/oauth/token", clientId: "c",
  accessToken: "t", refreshToken: "r", scope: "vault:home:read vault:home:write", addedAt: "" };
const ID = "01M8R3VP7P9XW17EQQFZ6BS05B";
const NOTE = { id: ID, path: "Applets/Counter", extension: "html", content: "<!doctype html><p>Counter</p>", tags: ["applet"], createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z",
  metadata: { applet: { contract: 2, id: "counter", name: "Counter", glyph: "◇", screens: [{ id: "home", name: "Counter" }] } } };

/** This device allowed Counter (its grant, and the release kept of it, as the screen keeps one); `tamper` changes the
 *  kept bytes after; `grant: false` leaves no Allow. Then the app starts on its address with the network gone. */
async function openOffline(o: { tamper?: boolean; grant?: boolean } = {}) {
  vi.resetModules();
  held.length = 0;
  vi.stubGlobal("fetch", (async () => { throw new TypeError("Failed to fetch"); }) as typeof fetch);
  const saved = (await import("../vault/store")).saveVault(rec);
  const store = await import("../applet/approvedStore");
  const { readApplet } = await import("../applet/discovery");
  const { deviceGrants, subjectOf } = await import("../applet/grants");
  const a = readApplet(NOTE as never, saved.key);
  if (!a.ok) throw new Error(a.error);
  const [scope, code, asks] = await Promise.all([store.scopeOf(saved.key, a.entry, []), store.codeOf("html", NOTE.content, []), store.asksForOf(saved, ID, a.entry, NOTE.metadata, [])(null)]);
  const releases = store.createReleaseStore(store.memoryReleases());
  store.setApprovedReleases(releases);
  const r = store.releaseOf({ rec: saved, note: NOTE, imports: [], from: [], targets: [], scope, code, asks, roles: ["pinned", "archived", "capture", "view"] });
  if (o.tamper) r.rec.content = "<!doctype html><p>Not what was allowed</p>";
  await releases.put(r, subjectOf(saved.key, ID));
  if (o.grant !== false) deviceGrants().grant(subjectOf(saved.key, ID), scope, code);
  const run = await import("../applet/selftest/run");
  const { default: AppletScreen } = await import("./AppletScreen");
  render(<MemoryRouter initialEntries={[`/v/home/a/${ID}`]}><run.SelfTestRunner /><Routes><Route path="/v/:vault/a/:applet" element={<AppletScreen />} /></Routes></MemoryRouter>);
}
/** Let each probe frame answer, one stage after the next. */
async function pass() { for (let i = 0; i < 40; i++) { if (held.length) await act(async () => { held.shift()!(); }); else await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); } }

describe("an allowed applet opened offline (T-679 0.2)", () => {
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("runs the version this device allowed, from what it kept, and says so in one quiet line", async () => {
    await openOffline();
    await pass();
    const line = await screen.findByText(/^Offline: using the version you allowed on /, undefined, { timeout: 20000 });
    expect(line.closest("[role=status]")).not.toBeNull();
    expect(screen.queryByText(/Parachute can't reach/)).toBeNull();
    // nothing was read from the hub: the release kept here is what is ready to open (a tap starts it)
    expect(screen.getByText("Counter is ready to open.")).toBeTruthy();
  }, 60000);

  it("a kept release whose bytes changed doesn't run: the vault can't be reached, as before", async () => {
    await openOffline({ tamper: true });
    await pass();
    expect(await screen.findByText(/Parachute can't reach home/, undefined, { timeout: 20000 })).toBeTruthy();
    expect(screen.queryByText(/^Offline: using the version/)).toBeNull();
    expect(screen.queryByText("Counter is ready to open.")).toBeNull();
  }, 60000);

  it("with no Allow on this device (revoked), the kept release doesn't run", async () => {
    await openOffline({ grant: false });
    await pass();
    expect(await screen.findByText(/Parachute can't reach home/, undefined, { timeout: 20000 })).toBeTruthy();
    expect(screen.queryByText("Counter is ready to open.")).toBeNull();
  }, 60000);
});
