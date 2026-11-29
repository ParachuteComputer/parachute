// The address a person came for is kept across a sign-in, and only that (links/wanted.ts).
import { describe, expect, it } from "vitest";
import { keepWanted, takeWanted, wantedVault } from "./wanted";

function mem() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), size: () => m.size };
}
const APPLET = "/v/home/a/01KA3Z9V6B2W8XQJ4M7N5P0R1A", NOTE = "/v/home/n/01KA3Z9V6B2W8XQJ4M7N5P0R1S";

describe("the address a person came for", () => {
  it("is a record's or an applet's, with its query; given back once, when its vault is held", () => {
    const s = mem();
    keepWanted({ pathname: APPLET, search: "?note=01KA3Z9V6B2W8XQJ4M7N5P0R1S" }, s, 1000);
    expect(takeWanted(() => false, s, 2000)).toBeNull(); // not held yet (a sign-in still under way): kept
    expect(takeWanted((v) => v === "home", s, 3000)).toBe(`${APPLET}?note=01KA3Z9V6B2W8XQJ4M7N5P0R1S`);
    expect(takeWanted(() => true, s, 4000)).toBeNull(); // once
    keepWanted({ pathname: NOTE, search: "" }, s, 1000);
    expect(takeWanted(() => true, s, 2000)).toBe(NOTE);
  });
  it("is forgotten after half an hour", () => {
    const s = mem();
    keepWanted({ pathname: NOTE, search: "" }, s, 0);
    expect(takeWanted(() => true, s, 31 * 60 * 1000)).toBeNull();
    expect(s.size()).toBe(0);
  });
  it("is never any other address: nothing is kept for one, and a planted one is not followed", () => {
    const s = mem();
    for (const pathname of ["/", "/settings", "/open-link", "/v/home", "/v/home/n/x/edit", "/oauth/callback", "//evil.example/v/home/n/x", "/v/home/a/x/y"]) keepWanted({ pathname, search: "" }, s, 0);
    expect(s.size()).toBe(0);
    for (const to of ["https://evil.example/", "//evil.example/v/home/n/x", "/settings", "javascript:alert(1)"]) {
      s.setItem("parachute.wanted.v1", JSON.stringify({ to, at: 0 }));
      expect(takeWanted(() => true, s, 1), to).toBeNull();
    }
    // a kept path with anything after it stays inside the app: the path is checked again, the query rides along
    s.setItem("parachute.wanted.v1", JSON.stringify({ to: "/v/home/n/x?//evil.example", at: 0 }));
    expect(takeWanted(() => true, s, 1)).toBe("/v/home/n/x?//evil.example");
    s.setItem("parachute.wanted.v1", "not json");
    expect(takeWanted(() => true, s, 1)).toBeNull();
    expect(wantedVault("/v/my%20vault/n/x")).toBe("my vault");
    expect(wantedVault("/v/%E0%A4%A/n/x")).toBeNull();
  });
});
