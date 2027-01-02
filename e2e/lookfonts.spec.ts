// Each bundled Look draws in its own faces (T-1256, docs/LOOK.md): a tap on a Look loads its chunk — a lazy CSS sheet
// from 'self' for the shell, and data: URLs for sealed frames already running (the frame, an applet's screen). Nothing
// leaves this origin, and sealed frames fetch no fonts at all.
import { expect, test, type Frame, type Page } from "./test";
import { VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });

const LOOKS = {
  ink: ["Inter", "Source Serif 4", "IBM Plex Mono"],
  studio: ["Space Grotesk", "IBM Plex Sans", "IBM Plex Mono"],
  gallery: ["Bricolage Grotesque", "Figtree", "Source Serif 4"],
  broadsheet: ["Instrument Serif", "Newsreader", "Instrument Sans"],
  paper: ["Fraunces", "Literata", "Instrument Sans"],
} as const;

/** The families of these that the document can draw now (a face of it loaded). */
const drawn = (doc: Page | Frame, families: readonly string[]) => doc.evaluate(async (fams) => {
  const out: string[] = [];
  for (const f of fams) if ((await document.fonts.load(`16px "${f}"`, "Aa")).some((x) => x.family.replace(/"/g, "") === f && x.status === "loaded")) out.push(f);
  return out;
}, families);
/** The families whose faces a drawing has loaded (without asking for them: a face loads only when text uses it). */
const used = (doc: Page | Frame, families: readonly string[]) => doc.evaluate((fams) =>
  fams.filter((f) => [...document.fonts].some((x) => x.family.replace(/"/g, "") === f && x.status === "loaded")), families);
const sealed = (page: Page) => page.frames().filter((f) => f !== page.mainFrame() && f.url() === "about:srcdoc");
const kindOf = (f: Frame) => f.evaluate(() => ("__ParachuteFrame" in window ? "frame" : "applet"));

for (const [start, kind] of [[`/v/${VAULT}?with=vault`, "frame"], ["/", "applet"]] as const) {
  test(`a Look's own faces reach the shell and the ${kind} already running, with nothing fetched`, async ({ page, baseURL }) => {
    // a font fetched from outside this origin (or non-data: inside a sealed frame), or anything outside this machine while the Looks change
    const origin = new URL(baseURL ?? "http://localhost:4173").origin;
    const fetched: string[] = [];
    let switching = false;
    page.on("request", (r) => {
      const u = r.url();
      if (r.resourceType() === "font" && !u.startsWith("data:")) {
        const isShellAsset = r.frame() === page.mainFrame() && u.startsWith(`${origin}/assets/`);
        if (!isShellAsset) fetched.push(u);
      }
      if (switching && /^https?:/.test(u) && !/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(u)) fetched.push(u);
    });
    await page.goto(start);
    await expect.poll(async () => (await Promise.all(sealed(page).map(kindOf))).includes(kind)).toBe(true);
    // Settings → Look inside the app (a reload would end a preview), the sealed frame kept running behind it
    await page.evaluate(() => { history.pushState(null, "", "/settings/look"); dispatchEvent(new PopStateEvent("popstate")); });
    const tiles = page.getByRole("group", { name: "Bundled looks" });
    await expect(tiles.getByRole("button")).toHaveCount(5);
    // Settings → Look draws each tile in its Look's own faces, whichever Look is on: each tile's heading names its
    // Look's display face first, and that face is loaded by the drawing itself
    const display = { paper: "Fraunces", ink: "Inter", studio: "Space Grotesk", gallery: "Bricolage Grotesque", broadsheet: "Instrument Serif" };
    expect(await tiles.locator(".look-tile-heading").evaluateAll((els) => els.map((el) => getComputedStyle(el).fontFamily.split(",")[0].replace(/"/g, "").trim())))
      .toEqual(Object.values(display));
    await expect.poll(() => used(page, Object.values(display)), "the tiles").toEqual(Object.values(display));
    // and every Look's families are in the shell (each chunk loaded whole)
    const every = [...new Set(Object.values(LOOKS).flat())];
    expect(await drawn(page, every)).toEqual(every);
    const frame = (await Promise.all(sealed(page).map(async (f) => [f, await kindOf(f)] as const))).find(([, k]) => k === kind)?.[0];
    expect(frame, kind).toBeTruthy();

    switching = true;
    for (const [id, families] of Object.entries(LOOKS)) {
      await tiles.getByRole("button", { name: new RegExp(`^${id}\\b`, "i") }).click();
      await expect.poll(() => drawn(page, families), `the shell in ${id}`).toEqual(families);
      await expect.poll(() => drawn(frame!, families), `the ${kind} in ${id}`).toEqual(families);
    }
    // back on the Look the document was made with (Paper): nothing of the others is left in it
    expect(await frame!.evaluate(() => document.getElementById("pa-look-fonts")?.textContent ?? "")).toBe("");
    expect(fetched).toEqual([]);
  });
}
