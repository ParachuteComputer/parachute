// One cell of the bench (an applet in one look, on one screen, with one vault), as the matrix (bench/matrix.spec.ts) and
// the agent CLI (scripts/applet-bench.ts) both run it: open the bench page, wait for its verdict in `window.__BENCH__`
// (no sleeps: the probe in the frame says when it has settled), and judge it.
import type { Page } from "@playwright/test";
import type { BenchApplet } from "./applets";
import type { BenchState } from "./inMemoryVault";
import type { BenchStatus, BenchTheme } from "./main";

/** The screens: a phone, a tablet (an iPad Air upright), the Daylight DC-1 and a desktop. `touch`: the page is opened
 *  with a touch screen (Playwright's `hasTouch`, which makes the pointer coarse), as those devices have one. */
export const VIEWPORTS = {
  phone: { width: 390, height: 844, touch: true },
  tablet: { width: 820, height: 1180, touch: true },
  daylight: { width: 600, height: 800, touch: true },
  desktop: { width: 1440, height: 900, touch: false },
} as const;
export type BenchViewport = keyof typeof VIEWPORTS;
export const THEME_NAMES: readonly BenchTheme[] = ["light", "dark", "daylight"];
export const STATE_NAMES: readonly BenchState[] = ["empty", "sample", "refused"];
export const VIEWPORT_NAMES = Object.keys(VIEWPORTS) as BenchViewport[];

/** How far a part pinned to the foot, or the frame itself, may stop short of the screen's foot (px). */
export const GAP_TOLERANCE = 2;
/** How many of each kind of failure a cell lists (the rest are counted). */
export const LIST_AT_MOST = 5;

/** What a cell's page is opened with: its screen's size, and a touch screen where it has one. The matrix sets these per
 *  screen with `test.use`; the CLI opens a context per cell with them. */
export const contextOptions = (v: BenchViewport) => ({ viewport: { width: VIEWPORTS[v].width, height: VIEWPORTS[v].height }, hasTouch: VIEWPORTS[v].touch });

export type Cell = { theme: BenchTheme; viewport: BenchViewport; state: BenchState };
export type CellResult = Cell & {
  ok: boolean;
  /** Why it failed, in plain words: one per broken rule. */
  problems: string[];
  errors: string[];
  cspViolations: string[];
  horizontalOverflow: boolean;
  screenshot?: string;
  /** All the bench saw (absent when the cell couldn't be run at all). */
  status?: BenchStatus;
};

/** The bench page's address for an applet in one cell. The Daylight DC-1's screen gets its WebView too (older than
 *  Chromium 108: e2e/oldwebview.ts), so its cells read the kit's sheets as that WebView does. */
export const cellUrl = (applet: string, c: Cell, sheet?: string) =>
  `./?applet=${encodeURIComponent(applet)}&theme=${c.theme}&state=${c.state}${c.viewport === "daylight" ? "&webview=old" : ""}${sheet ? `&sheet=${encodeURIComponent(sheet)}` : ""}`;

/** What is wrong with what the bench saw: nothing, for a clean cell. */
export function problemsOf(s: BenchStatus): string[] {
  const out: string[] = [];
  if (!s.ready) out.push("the bench never finished");
  for (const e of s.errors) out.push(`error: ${e}`);
  for (const v of s.cspViolations) out.push(`content policy: ${v}`);
  if (!s.mounted) out.push("nothing mounted");
  else if (!s.hasVisibleContent) out.push("nothing visible");
  if (s.horizontalOverflow) out.push(`scrolls sideways (${s.scrollWidth}px in ${s.clientWidth}px)`);
  if (s.pinnedGap > GAP_TOLERANCE) out.push(`a part pinned to the foot stops ${s.pinnedGap}px above it`);
  const listed = <T>(items: T[], total: number, line: (x: T) => string) => {
    for (const x of items.slice(0, LIST_AT_MOST)) out.push(line(x));
    if (total > LIST_AT_MOST) out.push(`and ${total - LIST_AT_MOST} more like that`);
  };
  listed(s.contrast.failing, s.contrast.total, (x) => `text at ${x.ratio.toFixed(1)}:1 contrast${x.need < 4.5 ? ` (large text, needs ${x.need}:1)` : ""}: '${x.text}' (${x.fg} on ${x.bg}, ${x.at})`);
  if (s.coarse) listed(s.targets.small, s.targets.total, (x) => `a control ${x.width}×${x.height}px on a touch screen: ${x.at}${x.name ? ` '${x.name}'` : ""}`);
  // Daylight is still (theme.ts): every motion token is 0ms, so nothing should be moving once it has settled
  if (s.theme === "daylight") listed(s.animations.running, s.animations.total, (x) => `moves in a still look: ${x.name} on ${x.at || "the page"} (${x.duration}ms, ${x.iterations === null ? "forever" : `${x.iterations} times`})`);
  return out;
}

/** Run one cell in `page` (whose base URL is the bench's server). `applet`: a custom one, handed in before the page loads. */
export async function runCell(page: Page, appletName: string, c: Cell, o: { applet?: BenchApplet; screenshot?: string; timeoutMs?: number; /** A stylesheet kept on the device (bench/sheets.ts). */ sheet?: string } = {}): Promise<CellResult> {
  if (o.applet) await page.addInitScript((a) => { (window as { __BENCH_APPLET__?: unknown }).__BENCH_APPLET__ = a; }, o.applet);
  await page.setViewportSize(contextOptions(c.viewport).viewport);
  await page.goto(cellUrl(o.applet ? "custom" : appletName, c, o.sheet));
  await page.waitForFunction(() => (window as { __BENCH__?: BenchStatus }).__BENCH__?.ready === true, undefined, { timeout: o.timeoutMs ?? 40_000 });
  const status = await page.evaluate(() => JSON.parse(JSON.stringify((window as { __BENCH__?: BenchStatus }).__BENCH__)) as BenchStatus);
  if (o.screenshot) await page.screenshot({ path: o.screenshot });
  const problems = problemsOf(status);
  // a touch screen's cell run in a page opened without one would skip the 44px rule without a word
  if (VIEWPORTS[c.viewport].touch && status.mounted && !status.coarse) problems.push("the page wasn't opened with a touch screen (hasTouch: contextOptions)");
  return { ...c, ok: problems.length === 0, problems, errors: status.errors, cspViolations: status.cspViolations, horizontalOverflow: status.horizontalOverflow, ...(o.screenshot ? { screenshot: o.screenshot } : {}), status };
}

export const allCells = (themes: readonly BenchTheme[] = THEME_NAMES, viewports: readonly BenchViewport[] = VIEWPORT_NAMES, states: readonly BenchState[] = STATE_NAMES): Cell[] =>
  themes.flatMap((theme) => viewports.flatMap((viewport) => states.map((state) => ({ theme, viewport, state }))));
