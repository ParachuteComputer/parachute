// Where the frame may send the person (allowedDestination): the app's own screens, and nothing that only looks like one.
import { describe, expect, it } from "vitest";
import { allowedDestination, framePage, parseRequest, PF, SHELL_NAMES } from "./protocol";

describe("the frame's destinations", () => {
  it("Parachute Simplified's screens: a new note, a note's words, Connect, Capture, Journal", () => {
    for (const to of ["/v/kitchen/new", "/v/kitchen/n/01ABC/edit", "/connect", "/capture", "/journal", "/applets", "/?in=kitchen&q=beans", "/parts"]) expect(allowedDestination(to), to).toBe(true);
  });
  it("as before: the launcher, a vault, a note, an applet, Settings, Add", () => {
    for (const to of ["/", "/v/kitchen", "/v/kitchen/n/01ABC", "/v/kitchen/a/01DEF", "/settings", "/add"]) expect(allowedDestination(to), to).toBe(true);
  });
  it("a page of Settings (T-476 coherence), and nothing that only looks like one", () => {
    for (const to of ["/settings/vaults", "/settings/look"]) expect(allowedDestination(to), to).toBe(true);
    for (const to of ["/settings/A", "/settings/a/b", "/settings/vaults/", "/settings/%2e%2e/x", "/settings%2Fvaults"]) expect(allowedDestination(to), to).toBe(false);
  });
  it("not an applet's edit, not deeper paths, not another origin or a sign-in's return", () => {
    for (const to of ["/v/kitchen/a/01DEF/edit", "/v/kitchen/n/01ABC/edit/x", "/v/kitchen/new/x", "/v/kitchen/x/01ABC/edit", "/oauth/callback", "/key", "//evil.example/connect", "https://evil.example/capture", "/connect/x"]) expect(allowedDestination(to), to).toBe(false);
  });
});

describe("a page of the frame's own: /f/<slug> (T-1256 Slice 5)", () => {
  it("a plain slug is the frame's", () => {
    for (const to of ["/f/today", "/f/week-plan", "/f/2027", "/f/today?vault=home", "/f/today#top"]) {
      expect(allowedDestination(to), to).toBe(true);
      expect(framePage(to), to).toBe(to.slice(3).split(/[?#]/)[0]);
    }
  });
  it("never a name of the app's own places, in any spelling, and nothing the URL parser would read as another address", () => {
    for (const name of SHELL_NAMES) expect(allowedDestination(`/f/${name}`), name).toBe(false);
    for (const to of ["/f/settings", "/f/inbox", "/f/applets", "/f/Settings", "/f/SETTINGS", "/f/%73ettings", "/f/settings/", "/f/a/b", "/f/../settings",
      "/f/a/../../settings", "/f/./x", "/f//x", "/f/a%2fb", "/f/a%2Fsettings", "/f/\\settings", "/f/", "/f", "/f/-a", "/f/a-", "/f/a--b", "/f/a_b", "/f/a.b", "/f/ä"]) {
      expect(allowedDestination(to), to).toBe(false);
    }
  });
});

describe("vault.query offset", () => {
  it("accepts non-negative integer offset up to 1_000_000 and refuses invalid offsets", () => {
    expect(parseRequest({ pf: PF, id: "q1", method: "vault.query", params: { vault: "home", query: { limit: 200, offset: 200 } } })).toMatchObject({ method: "vault.query" });
    expect(parseRequest({ pf: PF, id: "q2", method: "vault.query", params: { vault: "home", query: { limit: 200, offset: 0 } } })).toMatchObject({ method: "vault.query" });
    for (const bad of [-1, 1.5, "200", 1_000_001]) {
      expect(parseRequest({ pf: PF, id: "q3", method: "vault.query", params: { vault: "home", query: { limit: 200, offset: bad } } })).toMatchObject({ error: "bad_params" });
    }
  });
});

describe("home.group* params (T-777)", () => {
  it("accepts valid group create/add/remove/rename/move/delete requests and refuses malformed ones", () => {
    expect(parseRequest({ pf: PF, id: "g1", method: "home.groupCreate", params: { name: "Kitchen", places: [{ vault: "home", noteId: "a1" }] } })).toMatchObject({ method: "home.groupCreate" });
    expect(parseRequest({ pf: PF, id: "g2", method: "home.groupCreate", params: { name: "Kitchen", places: [] } })).toMatchObject({ error: "bad_params" });
    expect(parseRequest({ pf: PF, id: "g3", method: "home.groupMove", params: { index: 0, name: "Kitchen", by: 1 } })).toMatchObject({ method: "home.groupMove" });
    expect(parseRequest({ pf: PF, id: "g4", method: "home.groupMove", params: { index: 0, name: "Kitchen", by: 2 } })).toMatchObject({ error: "bad_params" });
    expect(parseRequest({ pf: PF, id: "g5", method: "home.groupMoveMember", params: { index: 0, name: "Kitchen", vault: "home", noteId: "a1", by: -1 } })).toMatchObject({ method: "home.groupMoveMember" });
    expect(parseRequest({ pf: PF, id: "g6", method: "home.groupDelete", params: { index: -1, name: "Kitchen" } })).toMatchObject({ error: "bad_params" });
  });
});
