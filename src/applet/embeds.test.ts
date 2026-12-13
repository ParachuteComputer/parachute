import { describe, expect, it } from "vitest";
import { COMPONENT_APP, embedAppOf, embedKey, embedSubject, embedSubjectParts, embedTokens, grantInVault, isEmbedSubject, parseEmbeds } from "./embeds";
import { subjectOf } from "./grants";
import { grantKey, type Grant } from "./grant";
import { grow } from "../views/AppletScreen";
import { failureOf } from "../vault/failure";
import { VaultAuthError, VaultPermissionError, VaultUnreachableError } from "@openparachute/surface-client";
import { DEFAULT_LOOK, DEFAULT_THEME, tokensOf } from "../theme/theme";

describe("a page's embeds", () => {
  it("are at most 8, each name once; anything that isn't an embed is dropped", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ name: `e${i}`, record: `C/${i}` }));
    expect(parseEmbeds(many)).toHaveLength(8);
    expect(parseEmbeds([{ name: "a", record: "x" }, { name: "a", record: "y" }, { name: "B", record: "z" }, { name: "c", record: "" }, { name: "d", record: "w", extra: 1 }, "e"]))
      .toEqual([{ name: "a", record: "x", props: {} }]);
    expect(parseEmbeds(undefined)).toEqual([]);
  });
  it("each has a grant subject no applet's can be, whatever the vault is called", () => {
    const s = embedSubject("embed", "01HOME", "events", "techne");
    expect(isEmbedSubject(s)).toBe(true);
    expect(s.startsWith(subjectOf("embed", ""))).toBe(false);
    expect(embedSubjectParts(s)).toEqual({ hostVault: "embed", hostNote: "01HOME", name: "events", from: "techne" });
    // signing out of the page's vault, or of the component's, ends it; another vault's sign-out doesn't
    expect(grantInVault(s, subjectOf("embed", ""), "embed")).toBe(true);
    expect(grantInVault(s, subjectOf("techne", ""), "techne")).toBe(true);
    expect(grantInVault(s, subjectOf("kitchen", ""), "kitchen")).toBe(false);
  });
  it("a grant's key changes with what the component is, its rules and its props", async () => {
    const base = { hub: "https://t.example", vault: "techne", record: "01A", allow: [{ path: "Events/", verbs: ["read" as const] }], props: { days: 7 } };
    const k = await embedKey(base);
    expect(await embedKey({ ...base })).toBe(k);
    for (const changed of [{ record: "01B" }, { hub: "https://u.example" }, { allow: [{ path: "Events/", verbs: ["read" as const, "update" as const] }] }, { props: { days: 8 } }])
      expect(await embedKey({ ...base, ...changed }), JSON.stringify(changed)).not.toBe(k);
  });
  it("an applet's key is not a component's, and what it may ask of the app is in it", async () => {
    const base = { hub: "https://t.example", vault: "techne", record: "01A", allow: [{ path: "Events/", verbs: ["read" as const] }], props: {} };
    const component = await embedKey({ ...base, app: COMPONENT_APP });
    expect(await embedKey({ ...base, app: COMPONENT_APP, applet: true })).not.toBe(component);
    expect(await embedKey({ ...base, app: ["open", "links"] })).not.toBe(component);
    expect(await embedKey({ ...base, app: ["links", "open"] })).toBe(await embedKey({ ...base, app: ["open", "links"] }));
  });
  it("an embed may ask the app only to open a note or an applet, and for a web link", () => {
    expect(embedAppOf(["recent", "open", "vaults", "links", "storage", "attach"])).toEqual(["open", "links"]);
    expect(embedAppOf([])).toEqual([]);
    expect(COMPONENT_APP).toEqual(["open"]);
  });
  it("an embed gets the colours as #rrggbb, the density's values and the app's own fonts: no free text crosses", () => {
    const base = tokensOf(DEFAULT_THEME, false);
    const t = embedTokens({ bg: "#ABC", surface: "rgb(1 2 3)", text: "#11223344", serif: "Secret words, serif", scheme: "light", density: "roomy", pad: "999px" });
    expect(t.bg).toBe("#aabbcc");
    expect(t.surface).toBe(base.surface);
    expect(t.text).toBe("#112233");
    expect(t.serif).toBe(DEFAULT_THEME.fonts.serif);
    expect(t.pad).toBe("20px");
  });
  it("an embed gets OKLCH-derived values by look name, never raw style tokens, and migrates legacy look names", () => {
    const inkDark = tokensOf({ ...DEFAULT_THEME, look: "ink", scheme: "dark" }, true);
    const t = embedTokens({ look: "ink", "radius-card": "40px", "shadow-card": "url(x)", scheme: "dark" });
    expect(t.look).toBe("ink");
    expect(t["radius-card"]).toBe(inkDark["radius-card"]);
    expect(t["shadow-card"]).toBe(inkDark["shadow-card"]);
    expect(t.ground).toBe(inkDark.ground);
    // legacy / unknown look names fall back cleanly to paper; legacy daylight triggers Daylight mode
    const u = embedTokens({ look: "nonsense" });
    expect(u.look).toBe(DEFAULT_LOOK);
    expect(u["radius-control"]).toBe("10px");
    const d = embedTokens({ look: "daylight", scheme: "dark" });
    expect(d.look).toBe("daylight");
    expect(d.daylight).toBe("true");
    expect(d.ground).toBe("#000000"); // Daylight on a dark host: white on black
    expect(d.ink).toBe("#ffffff");
    expect(embedTokens({ look: "daylight", scheme: "light" }).ground).toBe("#ffffff");
  });
  it("an embed keeps the host's hour metadata cleanly", () => {
    const shell = tokensOf(DEFAULT_THEME, true, "evening");
    const t = embedTokens(shell as unknown as Record<string, string>);
    expect(t.hour).toBe("evening");
    expect(embedTokens({ scheme: "light", hour: "nonsense" }).hour).toBe("midday");
  });
});

describe("a host's grant", () => {
  const g: Grant = { applet: { id: "home", name: "Home" }, vault: "kitchen", allow: [{ path: "Recipes/", verbs: ["read"] }], opens: [], app: [] };
  it("is keyed as before when its page shows nothing from someone else's vaults", async () => {
    expect(await grantKey({ ...g, embedsFrom: [] }, "Applets/Home")).toBe(await grantKey(g, "Applets/Home"));
  });
  it("asks again when its page first shows something from someone else's vault", async () => {
    expect(await grantKey({ ...g, embedsFrom: ["techne at t.example"] }, "Applets/Home")).not.toBe(await grantKey(g, "Applets/Home"));
  });
});

describe("a page with embeds", () => {
  it("grows to its content, and is held where it is when it grows by the same step three times (a layout measured from the screen)", () => {
    let h = { h: 0, steps: [] as number[] };
    h = grow(h, 700); h = grow(h, 720); h = grow(h, 740);
    expect(h.h).toBe(740);
    h = grow(h, 760);
    expect(h.h).toBe(740);
    expect(grow(h, 300).h).toBe(300);
    expect(grow({ h: 0, steps: [] }, 1e9).h).toBe(20_000);
  });
  it("a 401 is a refused sign-in; a 403 is the vault's plain answer; no answer is a hub out of reach", () => {
    expect(failureOf(new VaultAuthError("x", 401))).toBe("refused");
    expect(failureOf(new VaultPermissionError("x"))).toBe("other");
    expect(failureOf(new VaultUnreachableError("x", 0))).toBe("offline");
    expect(failureOf(new TypeError("Failed to fetch"))).toBe("offline");
  });
});

describe("telling a refused sign-in from a hub in trouble", () => {
  it("a 4xx to the refresh is a no; a 429, a 5xx or no answer is not", async () => {
    const { refusedRefresh } = await import("../vault/client");
    expect(refusedRefresh(new Error("refresh failed (400)"))).toBe(true);
    expect(refusedRefresh(new Error("refresh failed (401)"))).toBe(true);
    expect(refusedRefresh(new Error("refresh failed (429)"))).toBe(false);
    expect(refusedRefresh(new Error("refresh failed (503)"))).toBe(false);
    expect(refusedRefresh(new TypeError("Failed to fetch"))).toBe(false);
  });
});

describe("an embed's accent", () => {
  it("draws the same primary button as the app around it, for a preset or a custom hex, light or dark", () => {
    for (const accent of ["terracotta", "slate", "#e0c040"]) for (const dark of [false, true]) {
      const host = tokensOf({ ...DEFAULT_THEME, accent, scheme: dark ? "dark" : "light" }, dark) as unknown as Record<string, string>;
      const t = embedTokens(host, accent);
      for (const k of ["accent", "accent-solid", "primary", "on-accent", "accent-fill", "accent-text"]) expect(t[k], `${accent} ${dark ? "dark" : "light"} ${k}`).toBe(host[k]);
    }
  });
});
