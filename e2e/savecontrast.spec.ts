// The Save of a box to write in reads at every moment (Journal's then, Capture's since T-582) (T-476 sims: after a save the label was dark text on the coral fill, near
// invisible, shots/dev/40-journal-saved.png). A tap on Save empties the box and the button turns to its quiet disabled
// look: its words went muted at once while the coral faded out under them. Sampled on every frame from the tap until
// the line is saved: the words always stand out from what is behind them (3:1, a large label's floor).
import { expect, test } from "./test";
import { api, hubState, VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });

test("Capture's Save: its words stand out from its fill on every frame, through the save", async ({ page }) => {
  const stamp = Date.now().toString(36);
  await page.goto(`/v/${VAULT}/a/parachute%3Acapture`);
  const app = page.frameLocator("iframe.applet-frame:visible");
  await app.getByLabel("Write it down").fill(`Contrast check ${stamp}`);
  const save = app.getByRole("button", { name: /^Save/ });
  // start sampling in the frame, then tap
  await save.evaluate((el) => {
    const w = window as unknown as { samples: { color: string; bg: string; op: string; page: string }[]; sampling: boolean };
    w.samples = []; w.sampling = true;
    const pageBg = getComputedStyle(document.body).backgroundColor;
    const tick = () => { const c = getComputedStyle(el); w.samples.push({ color: c.color, bg: c.backgroundColor, op: c.opacity, page: pageBg }); if (w.sampling) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
  await save.click();
  await expect(app.getByText(`Contrast check ${stamp}`).first()).toBeVisible();
  await page.waitForTimeout(400);
  const worst = await save.evaluate(() => {
    const w = window as unknown as { samples: { color: string; bg: string; op: string; page: string }[]; sampling: boolean };
    w.sampling = false;
    const rgba = (s: string) => { const m = s.match(/[\d.]+/g)!.map(Number); return [m[0], m[1], m[2], m[3] ?? 1]; };
    const lum = ([r, g, b]: number[]) => { const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const over = (top: number[], under: number[]) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3]));
    let min = Infinity, at = "";
    for (const s of w.samples) {
      // the button's own opacity (a busy one is faded) lets the page through both its fill and its words
      const op = Number(s.op), fade = (c: number[]) => [c[0], c[1], c[2], c[3] * op];
      const page = rgba(s.page), fill = over(fade(rgba(s.bg)), page), text = over(fade(rgba(s.color)), over(fade(rgba(s.bg)), page));
      const [a, b] = [lum(text), lum(fill)].sort((x, y) => y - x);
      const ratio = (a + 0.05) / (b + 0.05);
      if (ratio < min) { min = ratio; at = JSON.stringify(s); }
    }
    return { min, at, n: w.samples.length };
  });
  console.log(JSON.stringify(worst));
  expect(worst.n).toBeGreaterThan(5);
  expect(worst.min, worst.at).toBeGreaterThanOrEqual(3);
  const rows = await api(hubState(), "GET", `notes?path_prefix=${encodeURIComponent("Inbox/")}&include_content=true&limit=50`) as { id: string; content?: string }[];
  for (const r of rows.filter((x) => x.content?.includes(`Contrast check ${stamp}`))) await api(hubState(), "DELETE", `notes/${r.id}`);
});

// the other way: the first words typed turn Save on. Its words go light at once, so its fill must not fade in under
// them (a slow screen met the first test's tap still in this fade)
test("Capture's Save: turned on by the first words typed, its words stand out from its fill on every frame", async ({ page }) => {
  await page.goto(`/v/${VAULT}/a/parachute%3Acapture`);
  const app = page.frameLocator("iframe.applet-frame:visible");
  const box = app.getByLabel("Write it down");
  await box.fill("");
  const save = app.getByRole("button", { name: /^Save/ });
  await expect(save).toBeDisabled();
  await save.evaluate((el) => {
    const w = window as unknown as { samples: { color: string; bg: string }[]; sampling: boolean };
    w.samples = []; w.sampling = true;
    const tick = () => { const c = getComputedStyle(el); w.samples.push({ color: c.color, bg: c.backgroundColor }); if (w.sampling) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
  await box.fill("A first word");
  await expect(save).toBeEnabled();
  await page.waitForTimeout(400);
  const lows = await save.evaluate(() => {
    const w = window as unknown as { samples: { color: string; bg: string }[]; sampling: boolean };
    w.sampling = false;
    const rgb = (s: string) => s.match(/[\d.]+/g)!.slice(0, 3).map(Number);
    const lum = ([r, g, b]: number[]) => { const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    return w.samples.map((s) => { const [a, b] = [lum(rgb(s.color)), lum(rgb(s.bg))].sort((x, y) => y - x); return { r: (a + 0.05) / (b + 0.05), s }; }).filter((x) => x.r < 3);
  });
  expect(lows, JSON.stringify(lows[0])).toEqual([]);
  await box.fill("");
});
