// hiddenVaults lives in normal Parachute/Settings (fields.parachute.hiddenVaults, T-625) with no biometric/signing
// prompt, while falling back to legacy signed hidden-vault records so existing hidden vaults stay hidden.
// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { VaultRecord } from "../vault/store";

const home: VaultRecord = {
  key: "home",
  issuer: "https://hub.example",
  vault: "home",
  tokenEndpoint: "https://hub.example/token",
  clientId: "cid",
  accessToken: "tok",
  scope: "vault:home:write",
  addedAt: "2026-12-01T00:00:00Z",
};

let settingsMeta: Record<string, unknown> | null = null;
let unreachable = false;
const writtenHidden: unknown[] = [];
let legacySignedPick: { pick: { hub: string; vault: string }[] | null } | undefined = undefined;
const { signPickSpy } = vi.hoisted(() => ({
  signPickSpy: vi.fn(async () => { throw new Error("must not prompt biometric/signing for hiddenVaults"); }),
}));

vi.mock("../shell/frameSource", () => ({ homeVault: () => home }));
vi.mock("../shell/homeSettings", () => ({
  SETTINGS_PATH: "Parachute/Settings",
  SETTINGS_TAG: "parachute-settings",
  setHiddenVaults: vi.fn(async (refs: unknown[]) => {
    writtenHidden.push(refs);
    settingsMeta = { parachute: { ...(settingsMeta?.parachute as object ?? {}), hiddenVaults: refs } };
  }),
}));
vi.mock("../vault/client", () => ({
  clientFor: () => ({
    queryNotes: vi.fn(async () => {
      if (unreachable) throw new Error("offline");
      return settingsMeta ? [{ id: "s1", path: "Parachute/Settings", metadata: settingsMeta }] : [];
    }),
  }),
}));
vi.mock("./approvalStore", () => ({
  subjectOf: (rec: Pick<VaultRecord, "issuer" | "vault">, record: string, applet: string) => ({
    hub: new URL(rec.issuer).origin,
    vault: rec.vault,
    record,
    applet,
  }),
  signedPick: vi.fn(async () => legacySignedPick),
  signPick: signPickSpy,
}));

import { _resetHiddenForTest, hiddenNow, readHidden, setHidden } from "./vaultHidden";

describe("vaultHidden in Parachute/Settings (T-625)", () => {
  beforeEach(() => {
    localStorage.clear();
    _resetHiddenForTest();
    settingsMeta = null;
    writtenHidden.length = 0;
    legacySignedPick = undefined;
    unreachable = false;
    signPickSpy.mockClear();
  });

  it("hides and unhides vaults by writing fields.parachute.hiddenVaults without signing or biometric unlock", async () => {
    const res = await setHidden({ hub: "https://hub.example", vault: "archive" }, true);
    expect([...res]).toEqual(["https://hub.example archive"]);
    expect(writtenHidden).toEqual([[{ hub: "https://hub.example", vault: "archive" }]]);
    expect(signPickSpy).not.toHaveBeenCalled();

    const after = await setHidden({ hub: "https://hub.example", vault: "archive" }, false);
    expect([...after]).toEqual([]);
    expect(writtenHidden.at(-1)).toEqual([]);
    expect(signPickSpy).not.toHaveBeenCalled();
  });

  it("falls back to reading legacy signed hidden-vault records when Parachute/Settings has no hiddenVaults yet", async () => {
    legacySignedPick = { pick: [{ hub: "https://hub.example", vault: "old-hidden" }] };
    const hidden = await readHidden(true);
    expect([...hidden]).toEqual(["https://hub.example old-hidden"]);
    expect([...hiddenNow()]).toEqual(["https://hub.example old-hidden"]);

    // Hiding a second vault merges the legacy hidden vault into Parachute/Settings without signing
    const merged = await setHidden({ hub: "https://hub.example", vault: "second" }, true);
    expect([...merged].sort()).toEqual(["https://hub.example old-hidden", "https://hub.example second"]);
    expect(writtenHidden).toEqual([
      [
        { hub: "https://hub.example", vault: "old-hidden" },
        { hub: "https://hub.example", vault: "second" },
      ],
    ]);
    expect(signPickSpy).not.toHaveBeenCalled();
  });

  it("respects explicit empty hiddenVaults: [] in Parachute/Settings over legacy signed records", async () => {
    legacySignedPick = { pick: [{ hub: "https://hub.example", vault: "old-hidden" }] };
    settingsMeta = { parachute: { hiddenVaults: [] } };
    const hidden = await readHidden(true);
    expect([...hidden]).toEqual([]);
  });

  it("keeps what was hidden when the main vault can't be read (offline), and refuses a change until it can", async () => {
    await setHidden({ hub: "https://hub.example", vault: "archive" }, true);
    unreachable = true;
    expect([...await readHidden(true)]).toEqual(["https://hub.example archive"]);
    await expect(setHidden({ hub: "https://hub.example", vault: "other" }, true)).rejects.toThrow(/can't read/);
  });
});
