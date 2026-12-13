// The bench's matrix (docs/BENCH.md, T-721 Phase 2): every shipped applet in every cell renders cleanly in the app's
// sealed frame; and each fixture that should fail does, for the reason it should, so a green matrix means something.
import { expect, test } from "@playwright/test";
import { SHIPPED } from "./names";
import { allCells, runCell, type Cell } from "./cells";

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
