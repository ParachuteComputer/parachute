// The phone's bar keeps every label readable (T-476 sims, FINDINGS 16: once one thing was pinned, the bar read "Clie",
// "ault", "ojects boa"). At a 390 px phone, Parachute Simplified with a pin and a New applet: every place is whole on
// screen (none cut by the bar's edge or passing under the held Settings), and each name reads from its first letter.
import { expect, test, type Page } from "./test";
import { aiThatMakesApplets, api, writersListed, hubState } from "./hub";

test.use({ storageState: "e2e/.signed-in.json", viewport: { width: 390, height: 844 } });

type Row = { id: string; metadata?: Record<string, any> };
const tagged = async (tag: string) => { const r = await api(hubState(), "GET", `notes?tag=${tag}&include_metadata=true`); return (Array.isArray(r) ? r : r.notes ?? []) as Row[]; };
const clean = async () => { for (const t of ["parachute-settings", "parachute-setup", "parachute-bundle", "parachute-app"]) for (const n of await tagged(t)) await api(hubState(), "DELETE", `notes/${n.id}`); };
const bar = (page: Page) => page.getByRole("navigation", { name: "Bar" });

test("at 390 px, Parachute Simplified with a pin and a New applet: every place on the bar is whole, its name readable", async ({ page }) => {
  test.setTimeout(90_000);
  test.skip(!(await writersListed()), "a vault that doesn't list its writers, nor makes an AI's key of kind agent (core before GET /api/writers)");
  const hub = hubState();
  const stamp = Date.now().toString(36);
  await clean();
  await api(hub, "POST", "notes", { path: "Parachute/Settings", tags: ["parachute-settings"], content: "settings", metadata: { parachute: { bundle: "simple" } } });
  const ai = { origin: hub.origin, token: await aiThatMakesApplets(page, `claude-${stamp}`) };
  let made: string | null = null;
  try {
    made = (await api(ai, "POST", "notes", { path: `Applets/Clients board ${stamp}`, extension: "html", tags: ["applet"], content: "<h1>Clients</h1>",
      metadata: { applet: { contract: 2, id: `clients-${stamp}`, name: "Clients board", glyph: "☷" } } }) as Row).id;
    await page.goto("/settings/you");
    const onBar = page.getByRole("group", { name: "On the bar" });
    await onBar.getByText("Pin another applet").click();
    await onBar.getByRole("button", { name: "Pin Recipe box" }).click();
    await expect(onBar.getByRole("button", { name: "Unpin Recipe box" })).toBeVisible();
    await page.goto("/");
    await expect(bar(page).getByRole("link", { name: /Clients board/ })).toBeVisible({ timeout: 20_000 });
    await expect(bar(page).getByRole("link", { name: /Recipe box/ })).toBeVisible();
    // (SHOTS: a folder for the walkthrough's pictures)
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/a-02-new-on-the-phone-bar.png` });
    const places = await bar(page).locator(".home-bar-place").evaluateAll((els) => {
      const nav = els[0].closest("nav")!.getBoundingClientRect();
      const held = els[0].closest("nav")!.querySelector(".home-bar-held")!.getBoundingClientRect();
      return els.map((el) => {
        const r = el.getBoundingClientRect();
        const name = el.querySelector(".home-bar-name") as HTMLElement | null;
        const inHeld = !!el.closest(".home-bar-held");
        return { text: (name ?? el).textContent?.trim() ?? "", whole: r.left >= nav.left - 0.5 && r.right <= nav.right + 0.5 && (inHeld || r.right <= held.left + 0.5),
          from: name ? name.scrollLeft === 0 : true, fits: name ? name.scrollWidth <= name.clientWidth + 1 && name.scrollHeight <= name.clientHeight + 1 : el.scrollWidth <= el.clientWidth + 1 };
      });
    });
    console.log(JSON.stringify(places));
    // the New mark is whole inside its place
    const mark = await bar(page).locator(".home-bar-new").evaluate((el) => { const r = el.getBoundingClientRect(), p = el.closest(".home-bar-place")!.getBoundingClientRect(); return r.left >= p.left - 0.5 && r.right <= p.right + 0.5 && r.top >= p.top - 0.5; });
    expect(mark, "New is whole").toBe(true);
    expect(places.length).toBeGreaterThanOrEqual(6);
    for (const p of places) expect(p.whole, `${p.text} is whole on screen`).toBe(true);
    // and every name reads whole (a name of two words on two lines)
    for (const p of places) expect(p.fits, `${p.text} reads whole`).toBe(true);
  } finally {
    if (made) await api(hub, "DELETE", `notes/${made}`).catch(() => {});
    await clean();
  }
});
