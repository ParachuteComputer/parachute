// T-751 Step 2: Forgetter registry scope matching, sign-out order & notifications cleanup,
// honest partial-failure reporting ("Signed out, not fully cleared" + "Clear again"),
// and hub-reported deletion (`account_deleted` / `vault_deleted`) vs plain `invalid_grant`.
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Settings from "../views/Settings";
import {
  _resetDeletionNoticesForTest,
  _resetPendingClearsForTest,
  deletionNotices,
  eraseVaultHere,
  pendingClears,
  registerVaultForgetter,
  retryClearVault,
  signOutVault,
} from "./signOut";
import { listVaults, originOf, removeVault, saveVault, type VaultRecord } from "./store";
import { forgetWhoseCache, HOME_KEY, setWhose, WHOSE_KEY } from "./whose";
import { createKeptStore, memoryKeptBackend, setDeviceKept } from "./kept/store";
import { createOutboxStore, memoryBackend, setDeviceOutbox } from "./outbox/store";
import { createReleaseStore, memoryReleases, releaseOf, setApprovedReleases } from "../applet/approvedStore";
import { deviceGrants, GRANTS_KEY, subjectOf } from "../applet/grants";
import { deviceTechne, TECHNE_KEY } from "../applet/techneGrants";
import { setDevicePick } from "../applet/pickStore";
import { pageMarks, PAGE_MARK_KEY, PAGE_SUSPECT_KEY } from "../applet/pageMark";
import { hideLine } from "../views/VaultPick";
import { keepHubs } from "../services/senders";
import { refreshOnce } from "./client";
import { setAnchor } from "../applet/approvalStore";
import { setDefault } from "../open/defaults";
import { chooseStart } from "../shell/start";
import { keepWanted } from "../links/wanted";
import { holdManage, manageHeld } from "./manage";
import { DRAFT_LATEST, DRAFT_RETURN, noteOwnWrite } from "./writeAsk";
import { noteEntry } from "../ui/history";
import { noteListed } from "./newVaults";
import { deviceSaved } from "../shell/saved";
import { markWithdrawn } from "../applet/carriedStore";
import { _resetHiddenForTest } from "../applet/vaultHidden";

const HUB_A = "https://hub-a.example";
const HUB_B = "https://hub-b.example";

function makeRec(issuer: string, vault: string): VaultRecord {
  return saveVault({
    issuer,
    vault,
    tokenEndpoint: `${issuer}/oauth/token`,
    revocationEndpoint: `${issuer}/oauth/revoke`,
    clientId: "cid-1",
    accessToken: `tok-${vault}`,
    refreshToken: `ref-${vault}`,
    scope: `vault:${vault}:read vault:${vault}:write`,
    addedAt: "2026-12-15T00:00:00Z",
  });
}

function allBrowserStorageText(): string {
  const ls: Record<string, string | null> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)!;
    ls[k] = localStorage.getItem(k);
  }
  const ss: Record<string, string | null> = {};
  for (let i = 0; i < sessionStorage.length; i++) {
    const k = sessionStorage.key(i)!;
    ss[k] = sessionStorage.getItem(k);
  }
  return JSON.stringify({ ls, ss });
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  for (const v of listVaults()) removeVault(v.key);
  forgetWhoseCache();
  _resetHiddenForTest();
  _resetPendingClearsForTest();
  _resetDeletionNoticesForTest();
  setDeviceOutbox(createOutboxStore(memoryBackend()));
  setDeviceKept(createKeptStore(memoryKeptBackend()));
  setApprovedReleases(createReleaseStore(memoryReleases()));
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
});

afterEach(() => {
  cleanup();
  setDeviceOutbox(null);
  setDeviceKept(null);
  setApprovedReleases(null);
  _resetPendingClearsForTest();
  _resetDeletionNoticesForTest();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("forgetter registry scope matching (T-751 Step 2)", () => {
  it("clears per-vault state while keeping per-hub keys until the last vault on that hub signs out, leaving zero traces after", async () => {
    const a1 = makeRec(HUB_A, "kitchen");
    const a2 = makeRec(HUB_A, "pantry");
    const b1 = makeRec(HUB_B, "work");
    setWhose(a1, "mine");
    setWhose(a2, "mine");
    setWhose(b1, "mine");
    localStorage.setItem(HOME_KEY, a1.key);

    // Per-hub keys
    localStorage.setItem("parachute.oauth.clients.v1", JSON.stringify({
      [`${HUB_A} http://localhost/oauth/callback`]: "client-a",
      [`${HUB_B} http://localhost/oauth/callback`]: "client-b",
    }));
    localStorage.setItem("parachute.oauth.reserved-refused.v1", JSON.stringify([HUB_A, HUB_B]));
    keepHubs([
      { origin: HUB_A, id: "dev-a", endpoint: "https://ntfy.sh/a", hash: "h1", at: 1 },
      { origin: HUB_B, id: "dev-b", endpoint: "https://ntfy.sh/b", hash: "h2", at: 1 },
    ]);
    noteListed(HUB_A, ["kitchen", "pantry"]);
    noteListed(HUB_B, ["work"]);
    localStorage.setItem("parachute.hubs.waiting.v1", JSON.stringify([{ hub: HUB_A }, { hub: HUB_B }]));

    // Per-vault / per-applet keys for a1, a2, b1
    localStorage.setItem("parachute.doors.v1", JSON.stringify({
      [`${HUB_A}/vault/kitchen/api`]: "records",
      [`${HUB_A}/vault/pantry/api`]: "records",
      [`${HUB_B}/vault/work/api`]: "records",
    }));
    localStorage.setItem("parachute.shapes.v1", JSON.stringify({
      [`${HUB_A}/vault/kitchen/api`]: 35,
      [`${HUB_A}/vault/pantry/api`]: 35,
      [`${HUB_B}/vault/work/api`]: 35,
    }));
    localStorage.setItem("parachute.sharing.from", "Aaron");
    localStorage.setItem("parachute.app.open.v1", JSON.stringify({ [a1.key]: "b1", [a2.key]: "b2", [b1.key]: "b3" }));
    localStorage.setItem("parachute.applets.held.v1", JSON.stringify({ [subjectOf(a1.key, "n1")]: ["h1"], [subjectOf(b1.key, "n2")]: ["h2"] }));
    markWithdrawn({ hub: HUB_A, vault: "kitchen", record: "n1", applet: "app1" }, true);
    markWithdrawn({ hub: HUB_B, vault: "work", record: "n2", applet: "app2" }, true);
    deviceGrants().grant(subjectOf(a1.key, "n1"), "s1", "c1");
    deviceGrants().grant(subjectOf(b1.key, "n2"), "s2", "c2");
    await deviceTechne().grant(subjectOf(a1.key, "n1"), "s1", "post", null);
    await deviceTechne().grant(subjectOf(b1.key, "n2"), "s2", "post", null);
    localStorage.setItem("parachute.signals.v1", JSON.stringify({
      seen: { [`${a1.key}\u0000n1\u0000s`]: "2026-12-15T00:00:00Z", [`${b1.key}\u0000n2\u0000s`]: "2026-12-15T00:00:00Z" },
      counts: { [`${a1.key}\u0000n1\u0000s`]: 3, [`${b1.key}\u0000n2\u0000s`]: 2 },
    }));
    setDevicePick(`${HUB_A}|kitchen|n1`, [{ hub: HUB_A, vault: "kitchen" }]);
    setDevicePick(`${HUB_B}|work|n2`, [{ hub: HUB_B, vault: "work" }, { hub: HUB_A, vault: "kitchen" }]);
    const releaseA = releaseOf({ rec: a1, note: { id: "n1", path: "App.tsx", extension: "tsx", content: "export default () => null", tags: [], metadata: {} }, imports: [], from: [], targets: [], scope: "s1", code: "c1", asks: "a1" });
    const releaseB = releaseOf({ rec: b1, note: { id: "n2", path: "App.tsx", extension: "tsx", content: "export default () => null", tags: [], metadata: {} }, imports: [], from: [], targets: [], scope: "s2", code: "c2", asks: "a2" });
    const releases = createReleaseStore(memoryReleases());
    setApprovedReleases(releases);
    await releases.put(releaseA, subjectOf(a1.key, "n1"));
    await releases.put(releaseB, subjectOf(b1.key, "n2"));
    const releaseStop = pageMarks().hold(`${a1.key}|n1`);
    localStorage.setItem(PAGE_SUSPECT_KEY, JSON.stringify([`${a1.key}|n1`, `${b1.key}|n2`]));
    hideLine(`${HUB_A}|kitchen|n1`);
    hideLine(`${HUB_B}|work|n2`);
    localStorage.setItem("parachute.vault.hidden.seen.v1", JSON.stringify({ home: a1.key, refs: [{ hub: HUB_A, vault: "pantry" }] }));
    setAnchor("a".repeat(64));
    setDefault(a1.key, "recipe", "n1");
    setDefault(b1.key, "recipe", "n2");
    chooseStart(a1.key, "n1");
    noteOwnWrite(a1);
    noteOwnWrite(b1);
    localStorage.setItem("parachute.main.told.v1", a1.key);
    localStorage.setItem("parachute.recordings.tidy.v1", JSON.stringify([{ vault: a1.key, note: "n1", parts: ["p1"], whole: "w1" }]));
    await deviceSaved().put(subjectOf(a1.key, "n1"), { secret: "kitchen-only" });

    // Session storage keys
    holdManage({ issuer: HUB_A, clientId: "cid-1", applet: "app1" }, { access_token: "adm", token_type: "bearer", scope: "read" }, "kitchen");
    holdManage({ issuer: HUB_B, clientId: "cid-1", applet: "app2" }, { access_token: "adm2", token_type: "bearer", scope: "read" }, "work");
    sessionStorage.setItem(DRAFT_LATEST, `parachute.draft.v1:${a1.key}:new`);
    sessionStorage.setItem(DRAFT_RETURN, `parachute.draft.v1:${a1.key}:new`);
    keepWanted({ pathname: `/v/${a1.key}/n/n1`, search: "" });
    noteEntry("k-kitchen", `/v/${a1.key}/n/n1`);

    // Sign out of a1 (kitchen): pantry (a2) still remains on HUB_A!
    const res1 = await signOutVault(a1);
    expect(res1.ok).toBe(true);
    releaseStop();

    // Per-hub keys for HUB_A MUST still be present because a2 (pantry) is still on HUB_A
    expect(localStorage.getItem("parachute.oauth.clients.v1")).toContain(HUB_A);
    expect(localStorage.getItem("parachute.oauth.reserved-refused.v1")).toContain(HUB_A);
    expect(localStorage.getItem("parachute.push.hubs.v1")).toContain(HUB_A);

    // Per-vault state for a1 (kitchen) MUST be gone
    expect(localStorage.getItem(HOME_KEY)).toBeNull();
    expect(localStorage.getItem("parachute.doors.v1")).not.toContain("/vault/kitchen/api");
    expect(localStorage.getItem("parachute.doors.v1")).toContain("/vault/pantry/api");
    expect(localStorage.getItem("parachute.shapes.v1")).not.toContain("/vault/kitchen/api");
    expect(localStorage.getItem("parachute.app.open.v1")).not.toContain("kitchen");
    expect(localStorage.getItem("parachute.applets.held.v1")).not.toContain("kitchen");
    expect(localStorage.getItem("parachute.applets.withdrawn.v1")).not.toContain("kitchen");
    expect(localStorage.getItem(TECHNE_KEY)).not.toContain("kitchen");
    expect(localStorage.getItem("parachute.signals.v1")).not.toContain("kitchen");
    expect(localStorage.getItem("parachute.picks.v1")).not.toContain("kitchen");
    expect(localStorage.getItem(PAGE_SUSPECT_KEY)).not.toContain("kitchen");
    expect(localStorage.getItem(PAGE_MARK_KEY)).toBeNull();
    expect(localStorage.getItem("parachute.pickline.hidden.v1")).not.toContain("kitchen");
    expect(localStorage.getItem("parachute.vault.hidden.seen.v1")).toBeNull();
    expect(localStorage.getItem("parachute.anchor.v1")).toBeNull();
    expect(localStorage.getItem("parachute.main.told.v1")).toBeNull();
    expect(localStorage.getItem("parachute.recordings.tidy.v1")).toBeNull();
    expect(manageHeld(a1, "app1")).toBeNull();
    expect(manageHeld(b1, "app2")?.access).toBe("adm2");
    expect(sessionStorage.getItem("parachute.manage")).toBeNull();
    expect(allBrowserStorageText()).not.toContain('"adm"');
    expect(allBrowserStorageText()).not.toContain('"adm2"');
    expect(sessionStorage.getItem(DRAFT_LATEST)).toBeNull();
    expect(sessionStorage.getItem(DRAFT_RETURN)).toBeNull();
    expect(sessionStorage.getItem("parachute.wanted.v1")).toBeNull();
    expect(sessionStorage.getItem("parachute-back-names")).toBeNull();
    expect(await releases.get(a1, "n1")).toBeNull();
    expect(await releases.get(b1, "n2")).not.toBeNull();

    // Now sign out of a2 (pantry) — LAST vault on HUB_A!
    const res2 = await signOutVault(a2);
    expect(res2.ok).toBe(true);

    // Every HUB_A key must now be gone, while HUB_B (work) remains intact!
    const afterHubA = allBrowserStorageText();
    expect(afterHubA).not.toContain("hub-a.example");
    expect(afterHubA).not.toContain("kitchen");
    expect(afterHubA).not.toContain("pantry");
    expect(afterHubA).toContain("hub-b.example");
    expect(afterHubA).toContain("work");

    // Sign out of b1 (work) — LAST vault on device!
    const res3 = await signOutVault(b1);
    expect(res3.ok).toBe(true);
    const afterAll = allBrowserStorageText();
    expect(afterAll).not.toContain("hub-b.example");
    expect(afterAll).not.toContain("work");
    expect(localStorage.getItem(GRANTS_KEY)).toBeNull();
    expect(localStorage.getItem(WHOSE_KEY)).toBeNull();
  });

  it("runs push-device unregister while token is valid, then local wipes, then removes vault record, then revoke", async () => {
    const rec = makeRec(HUB_A, "kitchen");
    setWhose(rec, "mine");
    keepHubs([{ origin: HUB_A, id: "dev-99", endpoint: "https://ntfy.sh/x", hash: "h", at: 1 }]);

    const events: string[] = [];
    const unregister = registerVaultForgetter("order-probe", () => {
      events.push(`wipe:vaultStillPresent=${listVaults().some((v) => v.key === rec.key)}`);
    });
    try {
      const res = await signOutVault(rec, {
        notifyOpts: {
          fetch: async (r, path, init) => {
            events.push(`push:${init?.method ?? "GET"}:${path}:hasToken=${Boolean(r.accessToken)}`);
            return new Response("", { status: 204 });
          },
          invoke: async (cmd, args) => {
            if (cmd === "push_status") {
              return {
                available: true,
                detail: "sender",
                doors: [{ gateway: `${HUB_A}/door/push/` }],
                senders: [{ kind: "door", origin: HUB_A, gateway: `${HUB_A}/door/push/`, subject: "s", name: "Door", me: "m", detail_ceiling: "sender", open: `/v/${rec.key}/a/app1` }],
              } as never;
            }
            events.push(`shell:${cmd}:${String(args?.op)}:${String(args?.gateway)}`);
            return null as never;
          },
        },
        fetch: async (input) => {
          events.push(`revoke:${String(input)}:vaultStillPresent=${listVaults().some((v) => v.key === rec.key)}`);
          return new Response("", { status: 200 });
        },
      });
      expect(res.ok).toBe(true);
      expect(listVaults()).toEqual([]);
      expect(events).toEqual([
        `push:DELETE:/account/push/devices/dev-99:hasToken=true`,
        `shell:push_door:unregister:${HUB_A}/door/push/`,
        `wipe:vaultStillPresent=true`,
        `revoke:${HUB_A}/oauth/revoke:vaultStillPresent=false`,
      ]);
    } finally {
      unregister();
    }
  });
});

describe("honest failure reporting and retry (T-751 Step 2)", () => {
  it("lists a failed wipe as 'Signed out, not fully cleared' with a 'Clear again' button that retries cleanly", async () => {
    const rec = makeRec(HUB_A, "kitchen");
    setWhose(rec, "mine");

    let shouldFail = true;
    let attempts = 0;
    const unregister = registerVaultForgetter("flaky-store", async () => {
      attempts++;
      if (shouldFail) throw new Error("disk busy");
    });

    try {
      const res = await signOutVault(rec);
      expect(res.ok).toBe(false);
      expect(res.errors).toHaveLength(1);
      expect(res.errors[0]!.name).toBe("flaky-store");
      expect(res.errors[0]!.message).toBe("disk busy");
      // Vault record & tokens are gone even though a local wipe failed
      expect(listVaults()).toEqual([]);
      expect(pendingClears()).toHaveLength(1);
      expect(pendingClears()[0]!.failed).toEqual(["flaky-store"]);

      // Render Settings › Vaults and verify the honest status + Clear again button
      render(
        <MemoryRouter initialEntries={["/settings/vaults"]}>
          <Routes><Route path="/settings/:page" element={<Settings />} /></Routes>
        </MemoryRouter>,
      );
      expect(screen.getByText(/Signed out, not fully cleared/)).toBeTruthy();
      expect(screen.getByText(/disk busy/)).toBeTruthy();
      const retryBtn = screen.getByRole("button", { name: "Clear again" });

      // Fix the underlying store and tap "Clear again"
      shouldFail = false;
      await act(async () => { fireEvent.click(retryBtn); });
      await waitFor(() => {
        expect(pendingClears()).toEqual([]);
        expect(screen.queryByText(/Signed out, not fully cleared/)).toBeNull();
      });
      expect(attempts).toBe(2);
      expect(localStorage.getItem("parachute.wipe.pending.v1")).toBeNull();
    } finally {
      unregister();
    }
  });

  it("retryClearVault keeps failed state if the retry still fails", async () => {
    const rec = makeRec(HUB_A, "kitchen");
    const unregister = registerVaultForgetter("still-failing", async () => {
      throw new Error("still locked");
    });
    try {
      await signOutVault(rec);
      expect(pendingClears()).toHaveLength(1);
      const retry = await retryClearVault(rec.key, originOf(rec.issuer));
      expect(retry?.ok).toBe(false);
      expect(pendingClears()).toHaveLength(1);
      expect(pendingClears()[0]!.failed).toEqual(["still-failing"]);
    } finally {
      unregister();
    }
  });
  it("Clear again never wipes a vault signed in again, and uses the hub's vaults as they are now", async () => {
    const rec = makeRec(HUB_A, "kitchen");
    let failing = true;
    const seen: { key: string; lastOnHub: boolean }[] = [];
    const unregister = registerVaultForgetter("flaky-hub", async (scope) => {
      seen.push({ key: scope.vaultKey, lastOnHub: scope.isLastVaultOnHub });
      if (failing) throw new Error("busy");
    });
    try {
      await signOutVault(rec);
      expect(seen.at(-1)).toEqual({ key: rec.key, lastOnHub: true });
      // another vault on that hub signed in since: the retry mustn't take the hub's files from it
      makeRec(HUB_A, "letters");
      failing = false;
      await retryClearVault(rec.key, originOf(rec.issuer));
      expect(seen.at(-1)).toEqual({ key: rec.key, lastOnHub: false });
      expect(pendingClears()).toEqual([]);

      // signed out with a failure, then signed in to the same vault again: no leftover to clear, nothing wiped
      failing = true;
      const again = makeRec(HUB_A, "pantry");
      await signOutVault(again);
      const calls = seen.length;
      makeRec(HUB_A, "pantry");
      expect(pendingClears()).toEqual([]);
      failing = false;
      expect(await retryClearVault(again.key, originOf(again.issuer))).toBeNull();
      expect(seen.length).toBe(calls);
    } finally {
      unregister();
    }
  });
});

describe("hub-reported deletion vs plain auth failure (T-751 Step 2)", () => {
  it("plain invalid_grant on an owned vault LOCKS kept data and does NOT wipe or remove the vault", async () => {
    const store = createKeptStore(memoryKeptBackend());
    setDeviceKept(store);
    const own = makeRec(HUB_A, "personal");
    setWhose(own, "mine");
    await store.keepFolder({ vault: own.key, who: HUB_A, pathPrefix: "Notes/", filesMode: "none", keeper: "user" });
    await store.updateFolder(own.key, "Notes/", { state: "ready", syncedAt: 100 });

    const fetchMock: typeof fetch = async () =>
      new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400, headers: { "content-type": "application/json" } });

    const token = await refreshOnce(own.key, fetchMock);
    expect(token).toBeNull();

    await waitFor(() => {
      expect(store.getFolder(own.key, "Notes/")?.state).toBe("locked");
    });
    expect(listVaults().map((v) => v.key)).toEqual([own.key]);
    expect(deletionNotices()).toEqual([]);
  });

  it("OAuth account_deleted on an owned vault WIPES local data, removes vault, and posts plain notice", async () => {
    const store = createKeptStore(memoryKeptBackend());
    setDeviceKept(store);
    const own = makeRec(HUB_A, "personal");
    setWhose(own, "mine");
    await store.keepFolder({ vault: own.key, who: HUB_A, pathPrefix: "Notes/", filesMode: "none", keeper: "user" });
    localStorage.setItem("parachute.doors.v1", JSON.stringify({ [`${HUB_A}/vault/personal/api`]: "records" }));

    const fetchMock: typeof fetch = async () =>
      new Response(JSON.stringify({ error: "account_deleted" }), { status: 400, headers: { "content-type": "application/json" } });

    const token = await refreshOnce(own.key, fetchMock);
    expect(token).toBeNull();

    await waitFor(() => {
      expect(listVaults()).toEqual([]);
      expect(store.foldersForVault(own.key)).toEqual([]);
      expect(deletionNotices()).toHaveLength(1);
    });
    expect(deletionNotices()[0]!.message).toBe("This account was deleted. What was kept on this device has been cleared.");
    expect(localStorage.getItem("parachute.doors.v1")).toBeNull();
  });

  it("an account deleted with two of its vaults here: erased one at a time, the hub's own state goes with the last", async () => {
    setDeviceKept(createKeptStore(memoryKeptBackend()));
    const a = makeRec(HUB_A, "personal"), b = makeRec(HUB_A, "family");
    setWhose(a, "mine"); setWhose(b, "mine");
    const lastOnHub: boolean[] = [];
    const unregister = registerVaultForgetter("watch-hub", (scope) => { lastOnHub.push(scope.isLastVaultOnHub); });
    try {
      const deleted: typeof fetch = async () =>
        new Response(JSON.stringify({ error: "account_deleted" }), { status: 400, headers: { "content-type": "application/json" } });
      await Promise.all([refreshOnce(a.key, deleted), refreshOnce(b.key, deleted)]);
      await waitFor(() => expect(listVaults()).toEqual([]));
      await waitFor(() => expect(lastOnHub).toHaveLength(2));
      expect(lastOnHub).toEqual([false, true]);
      expect(localStorage.getItem("parachute.whose.v1")).toBeNull();
    } finally {
      unregister();
    }
  });

  it("HTTP 410 vault_deleted on an owned vault WIPES local data, removes vault, and posts plain notice", async () => {
    const store = createKeptStore(memoryKeptBackend());
    setDeviceKept(store);
    const own = makeRec(HUB_A, "personal");
    setWhose(own, "mine");
    await store.keepFolder({ vault: own.key, who: HUB_A, pathPrefix: "Notes/", filesMode: "none", keeper: "user" });
    localStorage.setItem("parachute.shapes.v1", JSON.stringify({ [`${HUB_A}/vault/personal/api`]: 35 }));

    const fetchMock: typeof fetch = async () =>
      new Response(JSON.stringify({ error: "vault_deleted" }), { status: 410, headers: { "content-type": "application/json" } });

    const token = await refreshOnce(own.key, fetchMock);
    expect(token).toBeNull();

    await waitFor(() => {
      expect(listVaults()).toEqual([]);
      expect(store.foldersForVault(own.key)).toEqual([]);
      expect(deletionNotices()).toHaveLength(1);
    });
    expect(deletionNotices()[0]!.message).toBe("This vault was deleted. What was kept on this device has been cleared.");
    expect(localStorage.getItem("parachute.shapes.v1")).toBeNull();
  });

  it("eraseVaultHere runs directly by vault key and collects all errors", async () => {
    const rec = makeRec(HUB_A, "solo");
    setWhose(rec, "mine");
    const u1 = registerVaultForgetter("boom-1", () => { throw new Error("fail-1"); });
    const u2 = registerVaultForgetter("boom-2", async () => { throw new Error("fail-2"); });
    try {
      const res = await eraseVaultHere(rec.key, "sign_out");
      expect(res.ok).toBe(false);
      expect(res.errors.map((e) => [e.name, e.message])).toEqual([
        ["boom-1", "fail-1"],
        ["boom-2", "fail-2"],
      ]);
    } finally {
      u1();
      u2();
    }
  });
});
