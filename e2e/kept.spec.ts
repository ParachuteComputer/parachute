// Applets kept running while the person is elsewhere (src/shell/kept.tsx): back to one is the same running frame, at
// once; hidden, it is told so and gets no tap; shown again, its note is read again, so changed code asks on the card.
import { expect, test, type Page } from "./test";
import { api, hubState, record, VAULT } from "./hub";
import { fromAppletMenu, ui } from "./helpers";

test.use({ storageState: "e2e/.signed-in.json" });
const frame = (page: Page) => page.frameLocator("iframe.applet-frame:visible");

// It says when it booted (a new frame boots again), each time it was hidden or shown, and what a call that needs a tap
// gets while it is hidden.
const CODE = `import { useEffect, useState } from "react";
import { app, onShown } from "parachute";
const booted = Math.random().toString(36).slice(2, 8);
export default function Kept() {
  const [seen, setSeen] = useState<string[]>([]);
  useEffect(() => onShown((on: boolean) => {
    setSeen((s) => [...s, on ? "shown" : "hidden"]);
    if (!on) Promise.resolve(app.open("/v/" + "x" + "/a/" + "y")).then((r: unknown) => setSeen((s) => [...s, "open while hidden: " + String(r)]), () => setSeen((s) => [...s, "open while hidden: refused"]));
  }), []);
  return <main><h1>Kept</h1><p id="booted">Booted {booted}</p><p id="seen">{seen.join(", ")}</p></main>;
}
`;
const ARGS = { path: "Applets/Kept", extension: "tsx", tags: ["applet"], body: CODE,
  fields: { applet: { contract: 2, id: "kept", name: "Kept", glyph: "◇", note: "a test applet", access: [] }, app: ["open"] } };
const OTHER = { ...ARGS, path: "Applets/Kept too", body: CODE.replace("<h1>Kept</h1>", "<h1>Kept too</h1>"), fields: { ...ARGS.fields, applet: { ...ARGS.fields.applet, id: "kept-too", name: "Kept too" } } };
const openChip = async (page: Page, name: RegExp) => {
  await page.goto(`/v/${VAULT}?with=vault`);
  await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name }).click();
};

test("an applet left for another screen keeps running hidden, and is the same frame when the person comes back", async ({ page }) => {
  const note = await record(hubState(), "create", ARGS);
  try {
    await page.goto(`/v/${VAULT}?with=vault`);
    await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Kept/ }).click();
    await page.getByRole("button", { name: "Allow" }).click();
    const booted = (await frame(page).locator("#booted").textContent())!;
    const own = page.url();
    expect(booted).toMatch(/^Booted \w+$/);

    // elsewhere in the app (the bar's Applets): its frame stays, hidden; it is told, and a tap-only call is refused
    await page.getByRole("navigation", { name: "Bar" }).getByRole("link", { name: "Applets" }).click();
    await expect(page).toHaveURL(/\/applets$/);
    await expect(page.locator("iframe.applet-frame")).toHaveCount(1);
    await expect(page.locator("iframe.applet-frame")).toBeHidden();

    // back: the same frame (not booted again), shown at once, and it heard both changes
    await page.goBack();
    await expect(frame(page).locator("#booted")).toHaveText(booted, { timeout: 1_000 });
    await expect(frame(page).locator("#seen")).toHaveText("hidden, open while hidden: false, shown");
    await expect(page).toHaveURL(own); // still the applet's own address: what it tried to open while hidden didn't

    // its code changes while it is kept: shown again, it runs as allowed, and the new version waits for Review (T-625)
    await page.getByRole("navigation", { name: "Bar" }).getByRole("link", { name: "Applets" }).click();
    const cur = await api(hubState(), "GET", `notes?id=${note.id}`);
    await record(hubState(), "update", { id: note.id, body: CODE.replace("<h1>Kept</h1>", "<h1>Kept, changed</h1>"), if_updated_at: cur.updatedAt });
    await page.goBack();
    const ready = page.getByRole("status").filter({ hasText: /A new version of Kept.* is ready/ });
    await expect(ready).toBeVisible();
    await expect(frame(page).locator("#booted")).toHaveText(booted);
    await ready.getByRole("button", { name: "Review" }).click();
    await expect(page.getByText("code changed since you allowed it")).toBeVisible();
    await expect(page.locator("iframe.applet-frame")).toHaveCount(0);
    await page.getByRole("button", { name: "Allow this version" }).click();
    await expect(frame(page).getByRole("heading", { name: "Kept, changed" })).toBeVisible();
  } finally {
    await api(hubState(), "DELETE", `notes/${note.id}`);
  }
});

test("an applet that is stopped or asking is not kept: back to it is as before", async ({ page }) => {
  const note = await record(hubState(), "create", ARGS);
  try {
    await page.goto(`/v/${VAULT}?with=vault`);
    await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Kept/ }).click();
    await expect(page.getByRole("region", { name: /asking for access/ })).toBeVisible();
    await page.getByRole("navigation", { name: "Bar" }).getByRole("link", { name: "Applets" }).click();
    await expect(page.locator("iframe.applet-frame")).toHaveCount(0);
    await expect(page.locator(".kept-applet")).toHaveCount(0);
    // allowed and then stopped: it goes when the person leaves, and back is the stopped screen
    await page.goBack();
    await page.getByRole("button", { name: "Allow" }).click();
    await expect(frame(page).locator("#booted")).toBeVisible();
    await fromAppletMenu(page, "Stop");
    await page.getByRole("navigation", { name: "Bar" }).getByRole("link", { name: "Applets" }).click();
    await expect(page.locator("iframe.applet-frame")).toHaveCount(0);
    await page.goBack();
    await expect(page.getByText("Kept is stopped.")).toBeVisible();
  } finally {
    await api(hubState(), "DELETE", `notes/${note.id}`);
  }
});

test("two applets kept: back and forth between them, each is the frame it was, booted once", async ({ page }) => {
  const a = await record(hubState(), "create", ARGS), b = await record(hubState(), "create", OTHER);
  try {
    // A allowed (then left, kept), B allowed; in-app moves only from here (a reload would start everything again)
    await openChip(page, /Kept(?! too)/);
    await page.getByRole("button", { name: "Allow" }).click();
    const bootA = (await frame(page).locator("#booted").textContent())!;
    const atA = page.url();
    await page.goBack();
    await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Kept too/ }).click();
    await page.getByRole("button", { name: "Allow" }).click();
    await expect(frame(page).getByRole("heading", { name: "Kept too" })).toBeVisible();
    const bootB = (await frame(page).locator("#booted").textContent())!;
    await expect(page.locator("iframe.applet-frame")).toHaveCount(2);
    // back to A, then to B again, by their chips: neither frame is loaded again (moving a frame in the page would reload it)
    const chip = (name: RegExp) => ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name });
    await page.goBack();
    await chip(/Kept(?! too)/).click();
    await expect(page).toHaveURL(atA);
    await expect(frame(page).locator("#booted")).toHaveText(bootA, { timeout: 1_000 });
    await page.goBack();
    await chip(/Kept too/).click();
    await expect(frame(page).locator("#booted")).toHaveText(bootB, { timeout: 1_000 });
    await expect(frame(page).locator("#seen")).toHaveText("hidden, open while hidden: false, shown");
  } finally {
    await api(hubState(), "DELETE", `notes/${a.id}`);
    await api(hubState(), "DELETE", `notes/${b.id}`);
  }
});

// Review finding (T-476): a recheck that finds the applet's note changed but its code and grant as allowed (another
// field, a page's embeds) takes the note, and leaves the running frame's session as it is: no second `ready`, so its
// subscriptions and waiting calls go on.
test("an applet whose note changes, its code and grant as they were, keeps its frame and its session", async ({ page }) => {
  const SESSION = `import { useEffect, useState } from "react";
const booted = Math.random().toString(36).slice(2, 8);
export default function Kept() {
  const [readies, setReadies] = useState(0);
  useEffect(() => { const f = (e: MessageEvent) => { if (e.source === parent && (e.data as { event?: string } | null)?.event === "ready") setReadies((n) => n + 1); }; addEventListener("message", f); return () => removeEventListener("message", f); }, []);
  return <main><h1>Kept</h1><p id="booted">Booted {booted}</p><p id="readies">Ready again {readies}</p></main>;
}
`;
  const note = await record(hubState(), "create", { ...ARGS, body: SESSION });
  try {
    await page.goto(`/v/${VAULT}?with=vault`);
    await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Kept/ }).click();
    await page.getByRole("button", { name: "Allow" }).click();
    const booted = (await frame(page).locator("#booted").textContent())!;
    await expect(frame(page).locator("#readies")).toHaveText("Ready again 0");
    // a field of its note changes on the hub (not its code, not what it asks)
    const cur = await api(hubState(), "GET", `notes?id=${note.id}`);
    await record(hubState(), "update", { id: note.id, fields: { ...((Array.isArray(cur) ? cur[0] : cur).metadata ?? {}), shelf: "changed" }, if_updated_at: (Array.isArray(cur) ? cur[0] : cur).updatedAt });
    await page.getByRole("navigation", { name: "Bar" }).getByRole("link", { name: "Applets" }).click();
    await page.goBack();
    // the hub's answer comes back changed, and is taken: the same frame, never told ready again
    await page.waitForTimeout(2500);
    await expect(frame(page).locator("#booted")).toHaveText(booted);
    await expect(frame(page).locator("#readies")).toHaveText("Ready again 0");
  } finally {
    await api(hubState(), "DELETE", `notes/${note.id}`);
  }
});

// Review finding (T-476): a page that gains its first embed while it runs starts again, so its frame knows it has embeds
// (it learns that as it starts) and is drawn at its content's height, not squeezed.
test("a page that gains its first embed while kept starts again, drawn at its content's height", async ({ page }) => {
  const comp = await api(hubState(), "POST", "notes", { path: "Components/Hello kept", extension: "tsx", tags: ["component"], content: "export default function Hello() { return <p>Hello from a component</p>; }",
    metadata: { component: { contract: 1, id: "hello-kept", name: "Hello", access: [] } } });
  const PAGE = CODE.replace("<h1>Kept</h1>", "<h1>Kept</h1><p>One line.</p><p>Another line.</p><p>A third line.</p>");
  const note = await record(hubState(), "create", { ...ARGS, body: PAGE });
  try {
    await page.goto(`/v/${VAULT}?with=vault`);
    await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Kept/ }).click();
    await page.getByRole("button", { name: "Allow" }).click();
    await expect(frame(page).locator("#booted")).toBeVisible();
    await page.getByRole("navigation", { name: "Bar" }).getByRole("link", { name: "Applets" }).click();
    // its record gains an embed: one of the person's own components
    const cur = await api(hubState(), "GET", `notes?id=${note.id}`);
    const n = Array.isArray(cur) ? cur[0] : cur;
    await record(hubState(), "update", { id: note.id, fields: { ...(n.metadata ?? {}), embeds: [{ name: "hello", record: "Components/Hello kept" }] }, if_updated_at: n.updatedAt });
    await page.goBack();
    await expect(page.locator('.embed-place[data-embed="hello"]')).toBeVisible({ timeout: 10_000 });
    await expect.poll(async () => (await page.locator("iframe.applet-frame:visible").first().boundingBox())?.height ?? 0, { timeout: 10_000 }).toBeGreaterThan(100);
  } finally {
    await api(hubState(), "DELETE", `notes/${note.id}`).catch(() => {});
    await api(hubState(), "DELETE", `notes/${comp.id}`).catch(() => {});
  }
});

// T-685: hiding a kept applet with data-kept-hidden + visibility: hidden (instead of display: none) preserves inner
// overflow-y: auto scrollTop across tab switches (both partway and at the bottom, on mobile and desktop layouts),
// while clearing focus on hide and blocking clicks / tappingIn / onScreen while hidden.
test("a kept applet retains inner overflow-y scrollTop across tab switches, clears focus on hide, and blocks hidden taps", async ({ page }) => {
  const SCROLL_CODE = `import { useEffect, useState } from "react";
import { app, onShown } from "parachute";
export default function ChatScroll() {
  const [seen, setSeen] = useState<string[]>([]);
  const [clicks, setClicks] = useState(0);
  useEffect(() => onShown((on: boolean) => {
    setSeen((s) => [...s, on ? "shown" : "hidden"]);
    if (!on) Promise.resolve(app.open("/v/x/a/y")).then((r: unknown) => setSeen((s) => [...s, "open:" + String(r)]), () => setSeen((s) => [...s, "open:refused"]));
  }), []);
  return (
    <main style={{ display: "flex", flexDirection: "column", height: "100vh", margin: 0 }}>
      <p id="seen">{seen.join(",")}</p>
      <p id="clicks">{clicks}</p>
      <button id="tap-me" type="button" onClick={() => setClicks((c) => c + 1)}>Tap me</button>
      <div id="scroller" style={{ flex: 1, overflowY: "auto", minHeight: 0 }}>
        {Array.from({ length: 60 }, (_, i) => <p key={i} style={{ margin: "12px 0", lineHeight: "28px" }}>Message {i} — long enough to wrap and scroll cleanly in a chat view.</p>)}
      </div>
      <input id="composer" aria-label="Message" />
    </main>
  );
}
`;
  const note = await record(hubState(), "create", {
    path: "Applets/Chat scroll", extension: "tsx", tags: ["applet"], body: SCROLL_CODE,
    fields: { applet: { contract: 2, id: "chat-scroll", name: "Chat scroll", glyph: "◇", note: "scroll test", access: [] }, app: ["open"] },
  });
  try {
    await page.goto(`/v/${VAULT}?with=vault`);
    await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Chat scroll/ }).click();
    await page.getByRole("button", { name: "Allow" }).click();
    const app = frame(page);
    const scroller = app.locator("#scroller");
    await expect(scroller).toBeVisible();

    // Scroll partway down and focus an input inside the iframe
    await scroller.evaluate((el) => { el.scrollTop = 420; });
    const midBefore = await scroller.evaluate((el) => el.scrollTop);
    expect(Math.abs(midBefore - 420)).toBeLessThanOrEqual(1);
    await app.locator("#composer").focus();
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("IFRAME");

    // Switch away to Settings via the bar
    await page.getByRole("navigation", { name: "Bar" }).getByRole("link", { name: "Settings" }).click();
    await expect(page).toHaveURL(/\/settings$/);

    // Security & layout invariants while hidden:
    // 1. Focus cleared out of the hidden iframe
    expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe("IFRAME");
    // 2. Hidden via data-kept-hidden + visibility: hidden + inert (not display: none)
    const hiddenState = await page.evaluate(() => {
      const slot = document.querySelector<HTMLElement>(".kept-applet")!;
      const cs = getComputedStyle(slot);
      return {
        hasHiddenAttr: slot.hasAttribute("hidden"),
        hasKeptHidden: slot.hasAttribute("data-kept-hidden"),
        ariaHidden: slot.getAttribute("aria-hidden"),
        inert: slot.hasAttribute("inert") || (slot as HTMLElement & { inert?: boolean }).inert === true,
        display: cs.display,
        visibility: cs.visibility,
        pointerEvents: cs.pointerEvents,
      };
    });
    expect(hiddenState).toEqual({
      hasHiddenAttr: false,
      hasKeptHidden: true,
      ariaHidden: "true",
      inert: true,
      display: "block",
      visibility: "hidden",
      pointerEvents: "none",
    });
    await expect(page.locator("iframe.applet-frame")).toBeHidden();

    // Switch back: exact mid-scroll preserved, hidden app.open() refused (onScreen/tappingIn=false), no leaked clicks
    await page.goBack();
    await expect(scroller).toBeVisible();
    const midAfter = await scroller.evaluate((el) => el.scrollTop);
    expect(Math.abs(midAfter - midBefore)).toBeLessThanOrEqual(1);
    await expect(app.locator("#seen")).toHaveText("hidden,open:false,shown");
    await expect(app.locator("#clicks")).toHaveText("0");

    // Now scroll all the way to the bottom and verify across a tab switch on mobile and desktop sidebar layouts
    for (const vp of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
      await page.setViewportSize(vp);
      const bottomBefore = await scroller.evaluate((el) => { el.scrollTop = el.scrollHeight; return el.scrollTop; });
      expect(bottomBefore).toBeGreaterThan(200);
      await page.getByRole("navigation", { name: "Bar" }).getByRole("link", { name: "Settings" }).click();
      await expect(page).toHaveURL(/\/settings$/);
      // Hidden kept applet never causes horizontal page overflow
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      await page.goBack();
      await expect(scroller).toBeVisible();
      const bottomAfter = await scroller.evaluate((el) => el.scrollTop);
      expect(Math.abs(bottomAfter - bottomBefore)).toBeLessThanOrEqual(1);
    }
  } finally {
    await api(hubState(), "DELETE", `notes/${note.id}`).catch(() => {});
  }
});
