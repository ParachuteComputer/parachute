// What an applet's note links cost: the same for every link, whatever it names, so the read budget can't tell an
// applet which vault names the person holds.
import { describe, expect, it, vi } from "vitest";
import { MISS_MS, READ_MS, TAP_READ_MS, appDeps, noteFinder, onScreen, tappingIn } from "./appDeps";

describe("app.links", () => {
  it("charges each link the same, read or not", async () => {
    const d = appDeps(() => {}, () => null, { pick: async () => [] });
    const spent: number[] = [];
    // no vault held here: nothing is read, and the cost is still two a link
    expect(await d.links(["nosuch:01KA3Z9V6B2W8XQJ4M7N5P0R1S", "other:01KA3Z9V6B2W8XQJ4M7N5P0R1T"], undefined, (n) => spent.push(n))).toEqual([null, null]);
    expect(spent).toEqual([4]);
  });
});

describe("app.links through a real session", () => {
  it("a full call fits the frame's read budget; one link past it is refused; a second full call at once waits its turn", async () => {
    const { createSession } = await import("../applet/session");
    const { createRouter } = await import("../applet/router");
    const { createAppModule, LINKS_MAX, LINKS_WAIT } = await import("../applet/modules/app");
    const posts: { id?: string; result?: unknown; error?: { code: string } }[] = [];
    const session = createSession({ post: (m) => posts.push(m as never), router: createRouter([createAppModule(["open"], appDeps(() => {}, () => null, { pick: async () => [] }))]), grant: {} as never, now: () => 0 });
    const ask = async (id: string, n: number) => {
      session.handle({ uni: 1, id, ns: "app", method: "links", params: { links: Array.from({ length: n }, (_, i) => `nosuch:01KA3Z9V6B2W8XQJ4M7N5P0R${String(i).padStart(2, "0")}`) } });
      await new Promise((r) => setTimeout(r, 0));
      return posts.find((p) => p.id === id)!;
    };
    expect((await ask("a", LINKS_MAX)).result).toEqual(Array(LINKS_MAX).fill(null));
    expect((await ask("b", LINKS_MAX + 1)).error?.code).toBe("bad_params");
    // the window is spent for now: refused as busy, which the kit waits out (frameKit's line)
    // refused in its own words, so the kit line goes on and the links ask again by themselves
    const c = await ask("c", LINKS_MAX);
    expect(c.error).toEqual({ code: "rate_limited", message: LINKS_WAIT });
  });
});

describe("app.follow", () => {
  // the hub is the network: faked, answering when the test says
  const ID = "01KA3Z9V6B2W8XQJ4M7N5P0R1S";
  async function setup(own = false, tags: string[] = []) {
    const { saveVault, listVaults } = await import("../vault/store");
    saveVault({ issuer: "https://hub.example", vault: "kitchen", tokenEndpoint: "https://hub.example/oauth/token", clientId: "c", accessToken: "t", scope: "vault:kitchen:read", addedAt: "" } as never);
    let answer: () => void = () => {};
    const gate = new Promise<void>((r) => { answer = r; });
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => { await gate; const id = new URL(String(input instanceof Request ? input.url : input)).searchParams.get("id"); return new Response(JSON.stringify([{ id, path: "Recipes/Toast", content: "", tags }]), { status: 200, headers: { "content-type": "application/json" } }); }) as typeof fetch;
    const frame = document.createElement("iframe");
    document.body.append(frame);
    frame.getClientRects = () => [{}] as unknown as DOMRectList;
    frame.focus();
    let active = true;
    Object.defineProperty(navigator, "userActivation", { configurable: true, get: () => ({ isActive: active }) });
    const went: string[] = [];
    const kitchen = () => listVaults().find((v) => v.vault === "kitchen") ?? null;
    const d = appDeps((h) => went.push(h), () => frame, { pick: async () => [] }, own ? kitchen : () => null);
    const other = appDeps((h) => went.push(h), () => frame, { pick: async () => [] });
    return { d, other, went, answer, wearOff: () => { active = false; }, done: () => { globalThis.fetch = realFetch; frame.remove(); } };
  }
  // T-476: an applet's address, as a hub hands an AI. A hold (Open with…) on one goes to the applet as it is: its
  // address may carry a query of its own, and there is nothing to choose among.
  it("a tap or a hold on an applet's address goes to the applet with the record it names, and never gets ?with=choose", async () => {
    const NOTE = "01KA3Z9V6B2W8XQJ4M7N5P0R1N";
    for (const choose of [false, true]) {
      const s = await setup(false, ["applet"]);
      try {
        const p = s.d.follow(`https://hub.example/v/kitchen/a/${ID}?note=${NOTE}&screen=one`, undefined, choose);
        s.answer();
        expect(await p).toBe(true);
        expect(s.went).toEqual([`/v/kitchen/a/${ID}?note=${NOTE}&screen=one`]);
      } finally { s.done(); }
    }
  });
  it("the web app's own address names the person's vault by its name, whatever hub holds it; a hold on a note's still asks", async () => {
    const s = await setup();
    try {
      // jsdom's own origin stands for the web app's
      const p = s.d.follow(`${location.origin}/v/kitchen/n/${ID}`, undefined, true);
      s.answer();
      expect(await p).toBe(true);
      expect(s.went).toEqual([`/v/kitchen/n/${ID}?with=choose`]);
    } finally { s.done(); }
  });
  it("a tap whose note answers at once opens it", async () => {
    const s = await setup();
    try {
      const p = s.d.follow(`kitchen:${ID}`, undefined, false);
      s.answer();
      expect(await p).toBe(true);
      expect(s.went).toEqual([`/v/kitchen/n/${ID}`]);
    } finally { s.done(); }
  });
  it("a tap while the hub doesn't answer (off the tailnet) still opens the note's screen in the applet's own vault, before the tap wears off; another vault's goes nowhere (T-476)", async () => {
    vi.useFakeTimers();
    const s = await setup(true);
    try {
      const p = s.d.follow(`kitchen:${"01KA3Z9V6B2W8XQJ4M7N5P0R1V"}`, undefined, false);
      await vi.advanceTimersByTimeAsync(TAP_READ_MS + 1);
      expect(await p).toBe(true);
      expect(s.went).toEqual([`/v/kitchen/n/01KA3Z9V6B2W8XQJ4M7N5P0R1V`]);
      // a vault held but not the applet's: a guessed name must not move the person (it would say the name is held)
      const q = s.other.follow(`kitchen:${"01KA3Z9V6B2W8XQJ4M7N5P0R1W"}`, undefined, false);
      await vi.advanceTimersByTimeAsync(TAP_READ_MS + 1);
      expect(await q).toBe(false);
      expect(s.went).toHaveLength(1);
    } finally { s.answer(); s.done(); vi.useRealTimers(); }
  });
  it("a slow answer moves no one once the tap has worn off", async () => {
    const s = await setup();
    try {
      const p = s.d.follow(`kitchen:${"01KA3Z9V6B2W8XQJ4M7N5P0R1T"}`, undefined, false);
      s.wearOff();
      s.answer();
      expect(await p).toBe(false);
      expect(s.went).toEqual([]);
    } finally { s.done(); }
  });
});

describe("app.links while a hub can't be reached (T-476)", () => {
  it("a note in the applet's own vault is a link; one in another vault held stays nothing, so no vault name is told", async () => {
    const { saveVault, listVaults } = await import("../vault/store");
    for (const vault of ["home", "library"]) saveVault({ issuer: "https://hub.example", vault, tokenEndpoint: "https://hub.example/oauth/token", clientId: "c", accessToken: "t", scope: `vault:${vault}:read`, addedAt: "" } as never);
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => { throw new TypeError("Failed to fetch"); }) as typeof fetch;
    try {
      const home = listVaults().find((v) => v.vault === "home")!;
      const d = appDeps(() => {}, () => null, { pick: async () => [] }, () => home, [], () => true);
      expect(await d.links(["home:01KA3Z9V6B2W8XQJ4M7N5P0R2A", "library:01KA3Z9V6B2W8XQJ4M7N5P0R2B"], undefined, () => {})).toEqual(["note", null]);
    } finally { globalThis.fetch = realFetch; }
  });
});

describe("noteFinder", () => {
  it("a read the hub leaves hanging counts as not asked after READ_MS, and is asked again next time", async () => {
    vi.useFakeTimers();
    try {
      let reads = 0;
      const find = noteFinder(() => { reads++; return new Promise(() => {}); });
      const asked = find({ key: "home" } as never, "01KA3Z9V6B2W8XQJ4M7N5P0R1S");
      const failed = expect(asked).rejects.toThrow(/in time/);
      await vi.advanceTimersByTimeAsync(READ_MS + 1);
      await failed;
      void find({ key: "uni" } as never, "01KA3Z9V6B2W8XQJ4M7N5P0R1S").catch(() => {});
      expect(reads).toBe(2);
    } finally { vi.useRealTimers(); }
  });

  it("a note the lookup doesn't take is kept no longer than a miss, so a later answer's speed can't say it is there", async () => {
    vi.useFakeTimers();
    try {
      const reads: string[] = [];
      // the hub answers a path or a title for an id too
      const find = noteFinder(async (_r, p) => { reads.push(p); return p === "Passwords" ? ({ id: "01KA3Z9V6B2W8XQJ4M7N5P0R1S", path: "Passwords" } as never) : null; });
      const rec = { key: "uni" } as never;
      const byId = (word: string) => (f: { id: string }) => f.id === word;
      for (const word of ["Passwords", "Nothing"]) expect(await find(rec, word, byId(word))).toBeNull();
      await vi.advanceTimersByTimeAsync(MISS_MS + 1);
      for (const word of ["Passwords", "Nothing"]) expect(await find(rec, word, byId(word))).toBeNull();
      expect(reads).toEqual(["Passwords", "Nothing", "Passwords", "Nothing"]);
    } finally { vi.useRealTimers(); }
  });
});

describe("app.signInAgain", () => {
  it("opens its own vault's Sign in again during a tap; Settings › Vaults when asked, unknown, or not given to it", async () => {
    const { saveVault, listVaults } = await import("../vault/store");
    localStorage.clear();
    saveVault({ issuer: "https://cloud.example", vault: "kitchen", tokenEndpoint: "https://cloud.example/oauth/token", clientId: "c", accessToken: "t", scope: "vault:kitchen:read", addedAt: "" } as never);
    // another vault on the device, not given to this applet: never named by it
    saveVault({ issuer: "https://cloud.example", vault: "journal", tokenEndpoint: "https://cloud.example/oauth/token", clientId: "c", accessToken: "t", scope: "vault:journal:read", addedAt: "" } as never);
    const frame = document.createElement("iframe");
    document.body.append(frame);
    frame.getClientRects = () => [{}] as unknown as DOMRectList;
    frame.focus();
    let active = false;
    Object.defineProperty(navigator, "userActivation", { configurable: true, get: () => ({ isActive: active }) });
    const went: string[] = [];
    const kitchen = () => listVaults().find((v) => v.vault === "kitchen") ?? null;
    const d = appDeps((h) => went.push(h), () => frame, { pick: async () => [] }, kitchen);
    try {
      // without a live tap: refused
      expect(d.signInAgain?.("kitchen")).toBe(false);
      expect(went).toEqual([]);
      // during a tap: goes directly to Sign in again for that vault's Parachute
      active = true;
      expect(d.signInAgain?.("kitchen")).toBe(true);
      expect(d.signInAgain?.("kitchen", true)).toBe(true);
      expect(d.signInAgain?.("unknown")).toBe(true);
      expect(d.signInAgain?.("journal")).toBe(true);
      expect(went).toEqual([
        "/settings/vaults?again=kitchen",
        "/settings/vaults",
        "/settings/vaults",
        "/settings/vaults",
      ]);
    } finally { frame.remove(); }
  });
});

// T-676: an applet opens another at a place. Through a real session, with the shell's own answer (its tap check), and
// read back as the screen reads it (notifyLink.ts launchOf): what the opener named is what the other applet hears.
describe("app.open at a place", () => {
  async function setup() {
    const { createSession } = await import("../applet/session");
    const { createRouter } = await import("../applet/router");
    const { createAppModule } = await import("../applet/modules/app");
    const frame = document.createElement("iframe");
    document.body.append(frame);
    frame.getClientRects = () => [{}] as unknown as DOMRectList;
    frame.focus();
    let active = true;
    Object.defineProperty(navigator, "userActivation", { configurable: true, get: () => ({ isActive: active }) });
    const went: string[] = [];
    const posts: { id?: string; result?: unknown; error?: { code: string } }[] = [];
    const session = createSession({ post: (m) => posts.push(m as never), router: createRouter([createAppModule(["open"], appDeps((h) => went.push(h), () => frame, { pick: async () => [] }))]), grant: {} as never, now: () => 0 });
    let n = 0;
    const open = async (params: unknown) => {
      const id = `o${n++}`;
      session.handle({ uni: 1, id, ns: "app", method: "open", params });
      await new Promise((r) => setTimeout(r, 0));
      return posts.find((p) => p.id === id)!;
    };
    return { open, went, wearOff: () => { active = false; }, done: () => frame.remove() };
  }
  const APPLET = "/v/home/a/01KA3Z9V6B2W8XQJ4M7N5P0R1S";
  const ev = "b".repeat(64);

  it("hands the other applet its room, message, record and thread, exactly as named", async () => {
    const { launchOf } = await import("../services/notifyLink");
    const s = await setup();
    try {
      const launch = { room: "garden-1", event: ev, record: "People/Ana María & co?x=1#y", thread: "t/42 é ✓" };
      expect((await s.open({ href: APPLET, launch })).result).toBe(true);
      expect(s.went).toHaveLength(1);
      const at = new URL(s.went[0], "http://app.invalid");
      expect(at.pathname).toBe(APPLET);
      expect(launchOf(at.searchParams)).toEqual(launch);
      // one slot alone (an item-level place with no room)
      expect((await s.open({ href: APPLET, launch: { record: "01KA" } })).result).toBe(true);
      expect(launchOf(new URL(s.went[1], "http://app.invalid").searchParams)).toEqual({ record: "01KA" });
    } finally { s.done(); }
  });

  it("as before: an href alone, and a room in its query", async () => {
    const { launchOf } = await import("../services/notifyLink");
    const s = await setup();
    try {
      expect((await s.open({ href: APPLET })).result).toBe(true);
      expect((await s.open({ href: `${APPLET}?room=garden-1&event=${ev}` })).result).toBe(true);
      expect(s.went).toEqual([APPLET, `${APPLET}?room=garden-1&event=${ev}`]);
      expect(launchOf(new URL(s.went[1], "http://app.invalid").searchParams)).toEqual({ room: "garden-1", event: ev });
    } finally { s.done(); }
  });

  it("only during a tap", async () => {
    const s = await setup();
    try {
      s.wearOff();
      expect((await s.open({ href: APPLET, launch: { room: "garden-1" } })).result).toBe(false);
      expect(s.went).toEqual([]);
    } finally { s.done(); }
  });

  it("refuses a launch that isn't plain slots of plain words, and goes nowhere", async () => {
    const s = await setup();
    try {
      for (const launch of [{}, { room: "garden-1", x: "y" }, { room: 1 }, { record: ["a"] }, { record: "" }, { record: "a".repeat(201) }, { thread: "a\u0000b" }, { thread: "a\nb" },
        { record: "a\u007fb" }, { record: "a\u0085b" }, { thread: "\ud800" }, { thread: "a\u202eb" }, { record: "a\u200bb" }, { thread: "a\u2028b" }, { record: undefined }, { record: undefined, thread: undefined }, { room: "a b" }, { room: "garden-1", event: "nope" }, { event: ev }, null, "room=x", ["room"]]) {
        const r = await s.open({ href: APPLET, launch });
        expect(r.error?.code, JSON.stringify(launch)).toBe("bad_params");
      }
      // only to an applet's own address, without a query of its own
      for (const href of ["/", "/v/home", "/v/home/n/01X", `${APPLET}?room=a`]) expect((await s.open({ href, launch: { room: "garden-1" } })).error?.code, href).toBe("bad_params");
      expect((await s.open({ href: APPLET, launch: { room: "garden-1" }, x: 1 })).error?.code).toBe("bad_params");
      expect(s.went).toEqual([]);
      // at the longest, it goes
      expect((await s.open({ href: APPLET, launch: { record: "a".repeat(200), thread: "z".repeat(200) } })).result).toBe(true);
    } finally { s.done(); }
  });
});

// T-685: kept applets hide via data-kept-hidden + visibility: hidden (not display: none) so inner scrollTop survives
// tab switches. onScreen() and tappingIn() must still treat them as off screen even though getClientRects().length > 0.
describe("onScreen and tappingIn for hidden kept containers (T-685)", () => {
  it("returns false for frames inside [data-kept-hidden], [hidden], [inert], or with visibility: hidden", () => {
    const wrap = document.createElement("div");
    wrap.className = "kept-applet";
    const frame = document.createElement("iframe");
    wrap.append(frame);
    document.body.append(wrap);
    frame.getClientRects = () => [{}] as unknown as DOMRectList;
    frame.focus();
    Object.defineProperty(navigator, "userActivation", { configurable: true, value: { isActive: true } });

    try {
      expect(onScreen(frame)).toBe(true);
      expect(tappingIn(() => frame)).toBe(true);

      // data-kept-hidden (even with non-empty client rects, as with visibility: hidden)
      wrap.setAttribute("data-kept-hidden", "");
      expect(onScreen(frame)).toBe(false);
      expect(tappingIn(() => frame)).toBe(false);
      wrap.removeAttribute("data-kept-hidden");
      expect(onScreen(frame)).toBe(true);

      // inert container alone
      wrap.setAttribute("inert", "");
      expect(onScreen(frame)).toBe(false);
      expect(tappingIn(() => frame)).toBe(false);
      wrap.removeAttribute("inert");
      expect(onScreen(frame)).toBe(true);

      // HTML hidden attribute
      wrap.hidden = true;
      expect(onScreen(frame)).toBe(false);
      wrap.hidden = false;
      expect(onScreen(frame)).toBe(true);

      // CSS visibility: hidden without attribute
      frame.style.visibility = "hidden";
      expect(onScreen(frame)).toBe(false);
      expect(tappingIn(() => frame)).toBe(false);
      frame.style.visibility = "";
      expect(onScreen(frame)).toBe(true);

      // Disconnected frame
      wrap.remove();
      expect(onScreen(frame)).toBe(false);
    } finally {
      wrap.remove();
    }
  });
});
