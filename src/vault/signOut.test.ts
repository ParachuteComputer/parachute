// Signing out of a vault (signOut.ts) takes what Parachute's own applets saved for it on this device too (T-679 0.5).
// They run with no card, so no grant names them: walking the grants alone left Capture's draft behind for whoever signs
// in next. The long recordings are the device's, kept until the person removes them, and stay.
import { beforeEach, describe, expect, it } from "vitest";
import { forgetVault } from "./signOut";
import { listVaults, removeVault, saveVault } from "./store";
import { deviceSaved } from "../shell/saved";
import { deviceGrants, subjectOf } from "../applet/grants";
import { CAPTURE_RECORDINGS } from "../shell/recorder/forApplet";
import { deviceMediaCache } from "./mediaCache";

const rec = (vault: string) => ({ issuer: "https://hub.example", vault, tokenEndpoint: "https://hub.example/oauth/token", clientId: "c", accessToken: "t", refreshToken: "r", scope: "", addedAt: "" });
const signOut = (key: string) => { removeVault(key); forgetVault(key); };
const after = async () => { await new Promise((r) => setTimeout(r, 0)); await deviceSaved().settled(); };

beforeEach(() => { localStorage.clear(); for (const v of listVaults()) removeVault(v.key); });

describe("signing out of a vault (T-679 0.5)", () => {
  it("takes Capture's and Vault's drafts saved for that vault, and leaves another vault's", async () => {
    const home = saveVault(rec("home")), work = saveVault(rec("work"));
    const saved = deviceSaved();
    await saved.put(subjectOf(home.key, "parachute:capture"), { draft: "Call the roofer", saving: { at: "2026-12-04T23:50:00.000Z", mode: "journal" } });
    await saved.put(subjectOf(home.key, "parachute:vault"), { at: { vault: home.key, type: null, record: "r1" } });
    await saved.put(subjectOf(work.key, "parachute:capture"), { draft: "Work words" });
    signOut(home.key);
    await after();
    expect(await saved.read(subjectOf(home.key, "parachute:capture"))).toEqual({});
    expect(await saved.read(subjectOf(home.key, "parachute:vault"))).toEqual({});
    expect(await saved.read(subjectOf(work.key, "parachute:capture"))).toEqual({ draft: "Work words" });
  });
  it("takes what Vault, running in another vault, kept of the one signed out of", async () => {
    const home = saveVault(rec("home")), work = saveVault(rec("work"));
    const saved = deviceSaved();
    await saved.put(subjectOf(home.key, "parachute:vault"), { at: { vault: work.key, type: null, record: null }, [`puts:${work.key}`]: ["a"], [`puts:${home.key}`]: ["b"] });
    signOut(work.key);
    await after();
    expect(await saved.read(subjectOf(home.key, "parachute:vault"))).toEqual({ [`puts:${home.key}`]: ["b"] });
  });
  it("leaves Capture's long recordings, kept on the device under no vault's name", async () => {
    const home = saveVault(rec("home"));
    const saved = deviceSaved();
    await saved.put(CAPTURE_RECORDINGS, { names: { r1: "Morning meeting" } });
    signOut(home.key);
    await after();
    expect(await saved.read(CAPTURE_RECORDINGS)).toEqual({ names: { r1: "Morning meeting" } });
  });
  it("still takes what an allowed applet of that vault saved, with its grant", async () => {
    const home = saveVault(rec("home"));
    const s = subjectOf(home.key, "note1");
    deviceGrants().grant(s, "scope", "code");
    await deviceSaved().put(s, { draft: "x" });
    signOut(home.key);
    await after();
    expect(await deviceSaved().read(s)).toEqual({});
  });
  it("clears the on-device media/thumbnail cache for the signed-out vault while leaving other vaults intact", () => {
    const home = saveVault(rec("home")), work = saveVault(rec("work"));
    const cache = deviceMediaCache();
    cache.clear();
    cache.set(home.key, "2026-12-11/a.png", { bytes: new ArrayBuffer(8), type: "image/png" });
    cache.set(home.key, "2026-12-11/a.png", { bytes: new ArrayBuffer(4), type: "image/png" }, 200);
    cache.set(work.key, "2026-12-11/b.png", { bytes: new ArrayBuffer(8), type: "image/png" });
    signOut(home.key);
    expect(cache.has(home.key, "2026-12-11/a.png")).toBe(false);
    expect(cache.has(home.key, "2026-12-11/a.png", 200)).toBe(false);
    expect(cache.has(work.key, "2026-12-11/b.png")).toBe(true);
    cache.clear();
  });
});
