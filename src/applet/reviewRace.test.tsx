// Review tapped while a recheck is out (T-625, from #350's graceful updates): a recheck that began before the tap, and
// was still reading the approvals or the release this device kept, must not put that release back over the card the
// person opened. On CI it did: signed.spec's "Allow this version" found the old version running under its banner.
// Here the recheck is held inside the release store's read until Review is tapped, then let go.
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { approvalContent, approvalPath, dOf, APPROVAL_KIND, APPROVAL_TAG } from "./approvals";
import { asksForOf, codeOf, createReleaseStore, memoryReleases, releaseOf, scopeOf, setApprovedReleases, type ReleaseBackend } from "./approvedStore";
import { readApplet } from "./discovery";

const sk = generateSecretKey();
const pk = getPublicKey(sk);

const REC = {
  key: "home", issuer: "https://hub.example", vault: "kitchen", url: "https://hub.example/vault/kitchen",
  tokenEndpoint: "https://hub.example/oauth/token", clientId: "cid", accessToken: "tok", refreshToken: "ref",
  scope: "vault:kitchen:read vault:kitchen:write", addedAt: "2026-12-01T00:00:00Z",
};
const ID = "01M8R3VP7P9XW17EQQFZ6BS05B";
const MANIFEST = {
  contract: 2, id: "journal", name: "Journal", glyph: "◷",
  access: [{ vault: "here", allow: [{ path: "Journal/", verbs: ["read", "create", "update"] }] }],
  screens: [{ id: "home", name: "Journal" }],
};
const mkNote = (version: string, updatedAt: string) => ({
  id: ID, path: "Applets/Journal", extension: "html", content: `<!doctype html><h1>Journal ${version}</h1>`, tags: ["applet"],
  createdAt: "2026-12-01T00:00:00Z", updatedAt, metadata: { applet: MANIFEST },
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A tap as the person makes it (the shell takes only trusted ones). */
const tap = async (el: Element) => {
  const k = Object.keys(el).find((x) => x.startsWith("__reactProps$"));
  const h = (el as unknown as Record<string, { onClick: (e: unknown) => void }>)[k!];
  await act(async () => { h.onClick({ isTrusted: true }); await Promise.resolve(); });
};

/** The person's signed approval of `note` (n: its number), and what this device keeps of that version. */
async function approved(note: ReturnType<typeof mkNote>, n: number, vaultKey: string) {
  const rec = { ...REC, key: vaultKey };
  const a = readApplet(note, rec.key);
  if (!a.ok) throw new Error(a.error);
  const subject = { hub: "https://hub.example", vault: rec.vault, record: ID, applet: "journal" };
  const [scope, code, asks] = await Promise.all([scopeOf(rec.key, a.entry, []), codeOf("html", note.content, []), asksForOf(rec, ID, a.entry, note.metadata as Record<string, unknown>, [])(null)]);
  const content = { ...approvalContent({ subject, approved: true, code, scope: asks, now: Date.now(), seen: n - 1, runs: "sealed" }), n };
  const ev = finalizeEvent({ kind: APPROVAL_KIND, created_at: Math.floor(Date.now() / 1000), tags: [["d", dOf(subject)]], content: JSON.stringify(content) }, sk);
  return {
    scope, code,
    row: { id: "apr-1", path: approvalPath(subject), updatedAt: new Date(Date.now() + n * 1000).toISOString(), tags: [APPROVAL_TAG], metadata: { approval: ev } },
    release: releaseOf({ rec, note, imports: [], from: [], targets: [], scope, code, asks }),
  };
}

describe("Review while a recheck is out (T-625)", () => {
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { cleanup(); setApprovedReleases(null); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.resetModules(); });

  it("a recheck that was reading the kept release when Review was tapped leaves the card up", async () => {
    vi.resetModules();
    vi.doMock("../applet/selftest/run", () => ({
      useGate: () => "sealed",
      useSelfTestRun: () => ({ running: false, pending: false, last: null, timedOut: false, requested: 0, version: "1", runtime: "test", known: true }),
      runSelfTest: () => {},
      selfTestChecking: () => false,
    }));
    vi.doMock("../applet/frame", async (real) => ({
      ...(await real<typeof import("./frame")>()),
      default: ({ html, title }: { html: string; title: string }) => <div data-testid="applet-frame" data-title={title}>{html}</div>,
      appletPage: (_k: string, s: string) => s,
    }));
    vi.doMock("../services/native", () => ({
      nativeNow: async () => ({ keyring: async () => ({ everyday: pk }), levelsStatus: async () => ({ levels: { code: "unlock" } }) }),
    }));

    const v2 = mkNote("v2", "2026-12-01T00:02:00Z"), v3 = mkNote("v3", "2026-12-01T00:03:00Z");
    // the hub holds v3; the person approved v2 (this device allowed it and kept it); v3 waits for review
    let approvalRows: unknown[] = [];
    vi.stubGlobal("fetch", (async (u: unknown) => {
      const url = String(u instanceof Request ? u.url : u);
      if (url.includes("/api/records?limit=1")) return json({ error: "not_found" }, 404);
      if (url.includes(`/api/notes?id=${ID}`)) return json([v3]);
      if (url.includes("Parachute%2FApprovals%2F")) return json(approvalRows);
      return json([]);
    }) as typeof fetch);

    const { saveVault } = await import("../vault/store");
    const { deviceGrants, subjectOf } = await import("./grants");
    const { dropAllKept } = await import("../vault/readCache");
    const { markTap } = await import("../open/mark");
    const { setApprovedReleases: setStore } = await import("./approvedStore");
    const { keptClientFor } = await import("../vault/client");
    const { toNotesSearchParams } = await import("@openparachute/surface-client");
    const { default: AppletScreen } = await import("../views/AppletScreen");
    dropAllKept();
    const saved = saveVault(REC);
    const subject = subjectOf(saved.key, ID);
    const s2 = await approved(v2, Math.floor(Date.now() / 1000) - 5, saved.key);
    approvalRows = [s2.row];
    deviceGrants().grant(subject, s2.scope, s2.code, "sealed");

    // the kept releases, whose second read (the recheck's) is held until let go
    const inner = memoryReleases();
    let reads = 0, hold = false;
    let entered!: () => void, letGo!: () => void;
    const holding = new Promise<void>((res) => { entered = res; });
    const gate = new Promise<void>((res) => { letGo = res; });
    const backend: ReleaseBackend = { ...inner, get: async (id) => { reads++; if (hold && reads === 2) { entered(); await gate; } return inner.get(id); } };
    const store = createReleaseStore(backend);
    await store.put(s2.release, subject);
    setStore(store);

    markTap(`/v/${saved.key}/a/${ID}`);
    render(<MemoryRouter initialEntries={[`/v/${saved.key}/a/${ID}`]}><Routes><Route path="/v/:vault/a/:applet" element={<AppletScreen />} /></Routes></MemoryRouter>);
    // v2 runs, from what this device kept, and v3 waits: "A new version of Journal is ready · Review"
    await waitFor(() => expect(screen.getByTestId("applet-frame").textContent).toContain("Journal v2"));
    const review = await screen.findByRole("button", { name: "Review" });

    // the hub's approvals answer differently from the copy kept of them: the screen rechecks, quietly
    hold = true;
    approvalRows = [{ ...s2.row, updatedAt: new Date(Date.now() + 60_000).toISOString() }];
    const q = toNotesSearchParams({ pathPrefix: s2.row.path, includeMetadata: true, limit: 10 });
    void (keptClientFor(saved) as unknown as { request: (p: string, init?: RequestInit) => Promise<unknown> }).request(`/api/notes?${q}`, { cache: "reload" });
    await holding;

    // the person taps Review while that recheck is reading the release: the card for v3
    await tap(review);
    await screen.findByRole("region", { name: /asking for access/ });
    expect(screen.queryByTestId("applet-frame")).toBeNull();

    // the recheck finishes: the card stays, and v2 isn't put back over it
    await act(async () => { letGo(); await new Promise((r) => setTimeout(r, 80)); });
    expect(screen.getByRole("region", { name: /asking for access/ })).toBeTruthy();
    expect(screen.queryByTestId("applet-frame")).toBeNull();
  }, 20000);
});
