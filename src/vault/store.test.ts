import { describe, expect, it } from "vitest";
import { keyFor, listVaults, parseDoor, VAULTS_KEY, type VaultRecord } from "./store";

const rec = (key: string, issuer: string, vault: string) => ({ key, issuer, vault } as VaultRecord);

describe("keyFor", () => {
  it("is the vault's name when no other vault has it", () => expect(keyFor([], "https://a.example", "recipes")).toBe("recipes"));
  it("keeps the key of the same hub and vault (signing in again)", () =>
    expect(keyFor([rec("recipes@a.example", "https://a.example", "recipes")], "https://a.example", "recipes")).toBe("recipes@a.example"));
  it("adds the host when another hub holds a vault of that name", () =>
    expect(keyFor([rec("recipes", "https://a.example", "recipes")], "https://b.example", "recipes")).toBe("recipes@b.example"));
});

describe("door and publicOrigin as kept", () => {
  const mem = (initial: unknown) => {
    let raw = JSON.stringify(initial);
    return { getItem: (k: string) => (k === VAULTS_KEY ? raw : null), setItem: (_k: string, v: string) => { raw = v; } };
  };
  const base = { key: "home", issuer: "https://id.me.example", vault: "home", tokenEndpoint: "https://id.me.example/oauth/token", clientId: "c1", accessToken: "t1", scope: "vault:home:read", addedAt: "" };
  it("recognizes cloud and personal doors and collapses unknown values to undefined", () => {
    expect(parseDoor("cloud")).toBe("cloud");
    expect(parseDoor("personal")).toBe("personal");
    expect(parseDoor("other")).toBeUndefined();
    expect(parseDoor(undefined)).toBeUndefined();
  });
  it("preserves valid door/publicOrigin and drops unknown door or a publicOrigin that isn't an exact other origin", () => {
    const kept = listVaults(mem([
      { ...base, door: "personal", publicOrigin: "https://notes.me.example" },
      { ...base, key: "box", door: "unknown", publicOrigin: "http://evil.example" },
      ...["https://notes.me.example/", "https://notes.me.example/x", base.issuer, 7].map((publicOrigin, i) => ({ ...base, key: `p${i}`, publicOrigin })),
    ]));
    expect(kept.slice(2).map((r) => "publicOrigin" in r)).toEqual([false, false, false, false]);
    expect(kept[0].door).toBe("personal");
    expect(kept[0].publicOrigin).toBe("https://notes.me.example");
    expect(kept[1].door).toBeUndefined();
    expect("door" in kept[1]).toBe(false);
    expect(kept[1].publicOrigin).toBeUndefined();
    expect("publicOrigin" in kept[1]).toBe(false);
  });
});
