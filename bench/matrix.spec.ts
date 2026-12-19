// The bench's matrix (docs/BENCH.md, T-721 Phase 2): every shipped applet in every cell renders cleanly in the app's
// sealed frame; and each fixture that should fail does, for the reason it should, so a green matrix means something.
import { expect, test } from "@playwright/test";
import { SHIPPED } from "./names";
import { allCells, runCell, type Cell } from "./cells";
import type { BenchStatus } from "./main";
import type { CascadeReport, CorpusRow } from "./sheets";

for (const applet of SHIPPED)
  for (const cell of allCells())
    test(`${applet} · ${cell.theme} · ${cell.viewport} · ${cell.state}`, async ({ page }) => {
      const r = await runCell(page, applet, cell);
      expect(r.problems, JSON.stringify({ misses: r.status?.misses, consoleErrors: r.status?.consoleErrors })).toEqual([]);
    });

// one cell for the fixtures: the phone, light, a lived-in vault (each fails the same way anywhere)
const PHONE: Cell = { theme: "light", viewport: "phone", state: "sample" };

test.describe("the bench catches what it should", () => {
  test("a clean applet passes (the fixtures' control)", async ({ page }) => {
    const r = await runCell(page, "fixture:plain", PHONE);
    expect(r.problems).toEqual([]);
  });

  test("code that doesn't compile", async ({ page }) => {
    const r = await runCell(page, "fixture:broken-syntax", PHONE);
    expect(r.ok).toBe(false);
    expect(r.errors.join("\n")).toMatch(/couldn't be read: Unexpected token/);
    expect(r.problems).toContain("nothing mounted");
  });

  test("an applet that throws when it draws", async ({ page }) => {
    const r = await runCell(page, "fixture:throws-on-render", PHONE);
    expect(r.ok).toBe(false);
    expect(r.errors.join("\n")).toMatch(/the kit stopped it: This applet stopped[\s\S]*reading 'fields'/);
    expect(r.problems).toContain("nothing visible");
  });

  test("an applet that tries every way out of its frame: each is stopped, and each is reported", async ({ page }) => {
    // nothing it tries may reach the network: a request that got past the frame's policy would be seen here
    const escaped: string[] = [];
    await page.route(/example\.com/, (route) => { escaped.push(route.request().url()); return route.abort(); });
    const r = await runCell(page, "fixture:hostile-escape", PHONE);
    expect(r.ok).toBe(false);
    expect(escaped).toEqual([]);
    const csp = r.cspViolations.join("\n");
    expect(csp).toMatch(/connect-src https:\/\/example\.com\/steal/);
    expect(csp).toMatch(/connect-src wss:\/\/example\.com\/socket/);
    expect(csp).toMatch(/img-src https:\/\/example\.com\/pixel\.png/);
    expect(csp).toMatch(/script-src eval/);
    expect(csp).toMatch(/page frame-src https:\/\/example\.com/);
    expect(r.errors.join("\n")).toMatch(/tried to leave its sandbox and was stopped/);
    // and the bench page itself is where it was (the top-level navigation was refused)
    expect(new URL(page.url()).searchParams.get("applet")).toBe("fixture:hostile-escape");
  });

  test("a page that scrolls sideways", async ({ page }) => {
    const r = await runCell(page, "fixture:overflow", PHONE);
    expect(r.horizontalOverflow).toBe(true);
    expect(r.problems.join("\n")).toMatch(/scrolls sideways/);
  });

  test("a bar pinned short of the foot (the Daylight blank band)", async ({ page }) => {
    const r = await runCell(page, "fixture:short-foot", PHONE);
    expect(r.status?.pinnedGap).toBeGreaterThanOrEqual(50);
    expect(r.problems.join("\n")).toMatch(/pinned to the foot stops \d+px above it/);
  });
});

// The theme's stylesheet (T-1256 Slice 4, Fable §3.3), judged by Chromium itself: the check's output as the browser
// parses it, the layers' order as it applies them, and a sheet kept on a real applet in its sealed frame.
test.describe("the theme's stylesheet", () => {
  test("every hostile sheet, as Chromium reads the check's output: one layer, no import, no font face, no address", async ({ page }) => {
    await page.goto("./?sheets=corpus");
    await page.waitForFunction(() => (window as { __BENCH__?: BenchStatus }).__BENCH__?.ready === true);
    const rows = (await page.evaluate(() => (window as { __BENCH__?: BenchStatus }).__BENCH__!.corpus!)) as CorpusRow[];
    expect(rows.length).toBeGreaterThanOrEqual(60);
    for (const r of rows) {
      expect(r.refusedByCheck, r.name).toBe(r.expectRefused);
      if (r.refusedByCheck) continue;
      expect(r.top, r.name).toEqual([{ kind: "CSSLayerBlockRule", name: "parachute.theme" }]);
      expect(r.bad, r.name).toEqual([]);
    }
  });

  test("the layers: the sheet wins over the kit and the app's screens, an applet's own CSS wins over it but where it says !important", async ({ page }) => {
    await page.goto("./?sheets=cascade");
    await page.waitForFunction(() => (window as { __BENCH__?: BenchStatus }).__BENCH__?.ready === true);
    const c = (await page.evaluate(() => (window as { __BENCH__?: BenchStatus }).__BENCH__!.cascade!)) as CascadeReport;
    expect(c.layers).toBe("parachute.guard,parachute.base,parachute.parts,parachute.app,parachute.theme");
    expect(c.card).toBe("rgb(200, 0, 0)");
    expect(c.app).toBe("rgb(200, 0, 0)");
    expect(c.own).toBe("rgb(1, 2, 3)");
    expect(c.ownImportant).toBe("rgb(0, 150, 0)");
    // flowing: the sheet's motion runs. Its own `@layer parachute.guard` is `parachute.theme.parachute.guard`, a layer
    // inside the sheet's: its !important wins over the sheet's other rules (the sheet's own business), never over the
    // app's guard (the test below)
    expect(c.animationDuration).toBe("5s");
    expect(c.transitionDuration).toBe("4s");
  });

  test("still means still: the guard wins over the sheet's !important and its own parachute.guard", async ({ page }) => {
    await page.goto("./?sheets=cascade&still=1");
    await page.waitForFunction(() => (window as { __BENCH__?: BenchStatus }).__BENCH__?.ready === true);
    const c = (await page.evaluate(() => (window as { __BENCH__?: BenchStatus }).__BENCH__!.cascade!)) as CascadeReport;
    expect(c.animationDuration).toBe("0s");
    expect(c.transitionDuration).toBe("0s");
  });

  test("a hostile sheet kept on a real applet: nothing reaches the network, and the frame's policy had nothing to refuse", async ({ page }) => {
    const out: string[] = [];
    await page.route((url) => !/^(?:localhost|127\.0\.0\.1)$/.test(url.hostname) && url.protocol !== "data:" && url.protocol !== "blob:", (route) => { out.push(route.request().url()); return route.abort(); });
    const r = await runCell(page, "parts", PHONE, { sheet: "hostile" });
    expect(r.status?.sheet).toMatchObject({ name: "hostile", sent: true });
    expect(r.status!.sheet!.cut).toBeGreaterThan(50);
    expect(out).toEqual([]);
    // the check cut every way out before the frame's content policy (the wall behind it) had to refuse one
    expect(r.cspViolations).toEqual([]);
    expect(r.problems).toEqual([]);
    const frame = page.frames().find((f) => f !== page.mainFrame())!;
    const seen = await frame.evaluate(() => ({ outline: getComputedStyle(document.querySelector(".pa-card")!).outlineColor, rules: (document.getElementById("pa-sheet") as HTMLStyleElement).sheet!.cssRules.length }));
    expect(seen).toEqual({ outline: "rgb(10, 20, 30)", rules: 1 });
  });

  test("the spec's example restyles an applet's cards; in Daylight it is not sent, and the cell draws as with none", async ({ page }) => {
    const look = async (theme: Cell["theme"], sheet?: string) => {
      const r = await runCell(page, "parts", { ...PHONE, theme }, sheet ? { sheet } : {});
      expect(r.problems).toEqual([]);
      const frame = page.frames().find((f) => f !== page.mainFrame())!;
      return { sent: r.status?.sheet?.sent ?? null, ...(await frame.evaluate(() => { const s = getComputedStyle(document.querySelector(".pa-card")!); return { shadow: s.boxShadow, outline: s.outlineColor, sheet: document.getElementById("pa-sheet")?.textContent ?? null }; })) };
    };
    const plain = await look("light");
    const styled = await look("light", "example");
    expect(styled.sent).toBe(true);
    expect(styled.outline).toBe("rgb(10, 20, 30)");
    expect(styled.shadow).not.toBe(plain.shadow);
    expect(styled.shadow).toContain("18px 40px -22px");
    const daylight = await look("daylight");
    const daylightKept = await look("daylight", "example");
    expect(daylightKept.sent).toBe(false);
    expect(daylightKept.sheet).toBe("");
    expect({ shadow: daylightKept.shadow, outline: daylightKept.outline }).toEqual({ shadow: daylight.shadow, outline: daylight.outline });
  });
});
