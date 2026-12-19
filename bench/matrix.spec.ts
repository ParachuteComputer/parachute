// The bench's matrix (docs/BENCH.md, T-721 Phase 2): every shipped applet in every cell renders cleanly in the app's
// sealed frame; and each fixture that should fail does, for the reason it should, so a green matrix means something.
import { expect, test } from "@playwright/test";
import { SHIPPED } from "./names";
import { allCells, contextOptions, problemsOf, runCell, VIEWPORT_NAMES, type Cell } from "./cells";

// What the gate's newer checks (T-1256) found in files another branch holds, each with the fix and who owns it. Such
// a cell is expected to fail, so the matrix stays green while it waits; once fixed it passes, and Playwright fails it
// as "expected to fail": then take its line out. Nothing else goes here.
const KNOWN: readonly { applet: string; when: (c: Cell) => boolean; why: string }[] = [
  { applet: "vault", when: (c) => c.state === "empty" && c.viewport !== "desktop",
    why: "applets/vault.tsx (T-679): 'Read the five-minute guide' is a lone 19px link on a touch screen; make it a List row or a Button" },
  { applet: "vault", when: (c) => c.theme === "daylight" && c.viewport === "desktop" && c.state === "sample",
    why: "applets/vault/styles.css (Vault polish): `.vlt .np .pa-row-meta/-aside` muted colour beats the current row's `inherit` in Daylight (1.2:1); add `.vlt .np .pa-row[aria-current=\"true\"] :is(.pa-row-meta, .pa-row-aside) { color: inherit; }`" },
];

// each screen opens its pages as that device would (its size; a touch screen on the phone, the tablet and the DC-1)
for (const viewport of VIEWPORT_NAMES)
  test.describe(viewport, () => {
    test.use(contextOptions(viewport));
    for (const applet of SHIPPED)
      for (const cell of allCells(undefined, [viewport]))
        test(`${applet} · ${cell.theme} · ${cell.viewport} · ${cell.state}`, async ({ page }) => {
          const known = KNOWN.find((k) => k.applet === applet && k.when(cell));
          test.fail(!!known, known?.why);
          const r = await runCell(page, applet, cell);
          expect(r.problems, JSON.stringify({ misses: r.status?.misses, consoleErrors: r.status?.consoleErrors })).toEqual([]);
        });
  });

// one cell for the fixtures: the phone, light, a lived-in vault (each fails the same way anywhere)
const PHONE: Cell = { theme: "light", viewport: "phone", state: "sample" };

test.describe("the bench catches what it should", () => {
  test.use(contextOptions("phone"));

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

  test("text too faint to read: under 4.5:1 against what is behind it", async ({ page }) => {
    const r = await runCell(page, "fixture:low-contrast", PHONE);
    expect(r.ok).toBe(false);
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toMatch(/^text at [1-3]\.\d:1 contrast: 'Faint words' \(#aaa on #[0-9a-f]+, p\)$/);
    // the large heading at the same grey needs only 3:1, and the plain words beside it pass
    expect(r.status?.contrast.checked).toBeGreaterThanOrEqual(3);
  });

  test("a 30px button on a touch screen, and not on a desktop", async ({ page }) => {
    const r = await runCell(page, "fixture:small-target", PHONE);
    expect(r.problems).toEqual(["a control 30×30px on a touch screen: button 'More'"]);
    // a mouse can hit it: the 44px rule is a touch screen's
    expect(problemsOf({ ...r.status!, coarse: false })).toEqual([]);
  });

  test("an animation that never stops, in a still look (Daylight) but not in a flowing one", async ({ page }) => {
    const r = await runCell(page, "fixture:still-motion", { ...PHONE, theme: "daylight" });
    expect(r.problems).toEqual(["moves in a still look: bench-spin on span (1000ms, forever)"]);
    const flowing = await runCell(page, "fixture:still-motion", PHONE);
    expect(flowing.problems).toEqual([]);
    expect(flowing.status?.animations.total).toBe(1);
  });
});
