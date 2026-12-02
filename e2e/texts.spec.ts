// A prayer you practise (T-557): the food prayer (Gita 4.24 and the guru verse, from e2e/fixtures/texts, with a
// synthetic tone a line in place of the chanting) loaded by the real loader (tools/texts/load_text.py) into the real
// hub of e2e/hub.ts, then practised in Library as a person would: play and see the line marked, fade it to memory, tap
// havir for its gloss and root, add it to Languages, and see its card's back show the line it came from. A Hebrew
// text (the Shema) reads right to left. TEXTS_SHOTS=<dir> keeps phone (412x915) and desktop (1440x900) screenshots;
// with BEFORE=1 the applets are next's as they were before texts (git show 8d60a445, the commit before texts came in: one record each), for the "before" shots.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "./test";
import { appletRecord, filesOfApplet, type AppletRecord } from "../applets/record.ts";
import { api, hubState, VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });

const SHOTS = process.env.TEXTS_SHOTS || "";
const BEFORE = process.env.BEFORE === "1";
const ROOT = join(import.meta.dirname, "..");
const LOADER = join(ROOT, "tools", "texts", "load_text.py");
const FIX = join(import.meta.dirname, "fixtures", "texts");
const BOOK = "Books/A Song of the Lord";
const frame = (page: Page) => page.frameLocator("iframe.applet-frame:visible");
type F = ReturnType<typeof frame>;
const tab = (f: F, name: RegExp) => f.getByRole("navigation", { name: "Library views" }).getByRole("button", { name });
const way = (f: F, name: string) => f.getByRole("navigation", { name: "Ways in" }).getByRole("button", { name, exact: true });
type Rec = { id: string; path: string; metadata?: Record<string, unknown> };

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const [w, h, tag] of [[412, 915, "phone"], [1440, 900, "desktop"]] as const) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(SHOTS, `${BEFORE ? "before" : "after"}-${name}-${tag}.png`) });
  }
  await page.setViewportSize({ width: 412, height: 915 });
}

/** An applet as next had it before texts, for the before shots; else as it is here. */
function applet(name: string): AppletRecord {
  const now = appletRecord(name);
  if (!BEFORE) return now;
  const show = (f: string) => execFileSync("git", ["show", `8d60a445:applets/${f}`], { cwd: ROOT, encoding: "utf8" });
  const meta = JSON.parse(show(`${name}.json`));
  return { ...now, fields: meta.fields, body: show(`${name}.tsx`) };
}

const load = (src: string, key: string, h: { origin: string }) =>
  JSON.parse(execFileSync("python3", ["-I", LOADER, join(FIX, src), "--vault", VAULT, "--hub", h.origin, "--token-file", key], { encoding: "utf8" }));

async function cleanup() {
  const h = hubState();
  for (const prefix of ["Texts/", "Words/", "Cards/", BOOK, "Applets/Library", "Applets/Languages"]) {
    const rows = (await api(h, "GET", `notes?path_prefix=${encodeURIComponent(prefix)}&limit=500`).catch(() => [])) as Rec[];
    for (const r of rows.reverse()) await api(h, "DELETE", `notes/${r.id}`).catch(() => {});
  }
}

test("a prayer you practise: chant along, fade to memory, a word's gloss and root, its card in Languages", async ({ page }) => {
  test.setTimeout(300_000);
  const h = hubState();
  const dir = mkdtempSync(join(tmpdir(), "texts-"));
  try {
    const rest = await fetch(`${h.origin}/vault/${VAULT}/api/records?limit=1`, { headers: { authorization: `Bearer ${h.token}` } });
    test.skip(rest.status === 404 && process.env.E2E_CORE_NEXT !== "1", "the loader writes through core 0.9's record door");
    await cleanup();
    const key = join(dir, "key");
    writeFileSync(key, h.token, { mode: 0o600 });

    // the loader: a record and its recordings; a second run writes nothing
    expect(load("food-prayer.json", key, h).done).toBe("created");
    const again = load("food-prayer.json", key, h);
    expect(again.done).toBe("unchanged");
    expect(again.attached).toBeUndefined(); // its recordings were attached the first time
    expect(load("shema.json", key, h).done).toBe("created");
    // a line starting at 0 (a whole number, which the hub gives back as 0, not 0.0): still unchanged
    expect(load("shema.json", key, h).done).toBe("unchanged");
    const [food] = (await api(h, "GET", `notes?path_prefix=${encodeURIComponent("Texts/Food prayer")}&include_metadata=true`) as Rec[]).filter((r) => r.path === "Texts/Food prayer");
    const verses = food.metadata!.verses as { recording: { path: string } }[];
    const paths = verses.map((v) => v.recording.path);
    expect(paths).toEqual([expect.stringMatching(/^\/api\/storage\/.+\.mp3$/), expect.stringMatching(/^\/api\/storage\/.+\.mp3$/)]);
    expect(new Set(paths).size).toBe(2);

    // the reader's own copy of the Gita, made up, verse 24 in chapter four
    await api(h, "POST", "notes", { path: BOOK, content: "# A Song of the Lord\n", tags: ["book"], metadata: { author: "A Made-up Translator" } });
    await api(h, "POST", "notes", { path: `${BOOK}/04 Chapter Four`, tags: ["chapter"], metadata: { book: BOOK, order: 4, words: 400 },
      content: ["# Chapter Four", ...Array.from({ length: 23 }, (_, i) => `**${i + 1}.** A made-up verse, ${i + 1}, and a line of what it means.\n\nA paragraph of made-up commentary on it.`),
        "**24.** The offering is the whole, and the one who offers is the whole.", "Made-up commentary on verse twenty-four."].join("\n\n") });

    // Library is a folder: its own files go in first (applets/library/)
    if (!BEFORE) for (const f of filesOfApplet("library", appletRecord("library"))) await api(h, "POST", "notes", { path: f.path, content: f.body, tags: [], extension: f.extension });
    const lib = await api(h, "POST", "notes", { ...((r) => ({ path: r.path, content: r.body, tags: r.tags, metadata: r.fields, extension: r.extension }))(applet("library")) });
    const langs = await api(h, "POST", "notes", { ...((r) => ({ path: r.path, content: r.body, tags: r.tags, metadata: r.fields, extension: r.extension }))(applet("languages")) });
    await page.setViewportSize({ width: 412, height: 915 });
    await page.goto(`/v/${VAULT}/a/${lib.id}`);
    await page.getByRole("button", { name: "Allow" }).click();
    const f = frame(page);
    await expect(f.getByRole("heading", { name: "Library" })).toBeVisible({ timeout: 60_000 });

    if (BEFORE) {
      await expect(f.getByRole("button", { name: /A Song of the Lord/ }).first()).toBeVisible({ timeout: 30_000 });
      await shot(page, "01-library");
      await page.goto(`/v/${VAULT}/a/${langs.id}`);
      await page.getByRole("button", { name: "Allow" }).click();
      await expect(f.getByRole("heading", { name: "Languages" })).toBeVisible({ timeout: 60_000 });
      await shot(page, "02-languages");
      return;
    }

    // Library: Texts, the food prayer
    await tab(f, /^Texts/).click();
    await shot(page, "01-texts");
    await f.getByRole("button", { name: /Food prayer/ }).click();
    await expect(f.getByRole("heading", { name: "Food prayer" })).toBeVisible();

    // chant along: play, and the line sounding is marked
    await f.getByRole("button", { name: "Play" }).click();
    const now = f.locator(".lib-tline[aria-current='true']");
    await expect(now).toHaveCount(1, { timeout: 20_000 });
    await expect(now).toContainText("ब्रह्मार्पणं");
    await expect(now).toContainText("brahmārpaṇaṁ brahma havir");
    await expect(now).toContainText("brahmaiva tena", { timeout: 20_000 });
    await shot(page, "02-chant");
    await f.getByRole("button", { name: "Pause" }).click();

    // fade: first letters, then from memory
    await f.getByRole("group", { name: "Fade" }).getByRole("button", { name: "First letters" }).click();
    const first = f.locator(".lib-tverse").first().locator(".lib-tline-native").first();
    await expect(first).toHaveText("ब्र… ब्र… ह… ब्र… हु…");
    await shot(page, "03-first-letters");
    await f.getByRole("group", { name: "Fade" }).getByRole("button", { name: "From memory" }).click();
    await expect(first).not.toContainText("ब");
    await f.getByRole("group", { name: "Fade" }).getByRole("button", { name: "Words" }).click();

    // understand: tap havir for its gloss, its word and root, and where brahman recurs
    await way(f, "Understand").click();
    await f.getByRole("listitem", { name: /^havir:/ }).click();
    const drawer = f.getByRole("dialog");
    await expect(drawer).toContainText("the oblation, what is offered");
    await expect(drawer).toContainText("havis");
    await expect(drawer).toContainText("√hu (to pour into the fire, to offer)");
    await shot(page, "04-havir");

    // learn it: a Languages word
    await drawer.getByRole("button", { name: "Learn this word" }).click();
    await expect(drawer).toContainText("In Languages");
    const words = await api(h, "GET", `notes?path_prefix=${encodeURIComponent("Words/")}&include_metadata=true`) as Rec[];
    expect(words.map((w) => [w.path, w.metadata?.at, w.metadata?.from])).toEqual([["Words/Sanskrit/havis", "1.1.3", "Texts/Food prayer"]]);
    await page.keyboard.press("Escape");

    // brahman, in a compound, recurs in both verses; and the verse in the reader's own book
    await f.getByRole("listitem", { name: /^brahmāgnau:/ }).click();
    await expect(drawer).toContainText("brahman elsewhere");
    await expect(drawer).toContainText("guruḥ sākṣāt paraṁ brahma");
    await page.keyboard.press("Escape");

    // sit with a verse, and write what it says
    await way(f, "Sit with a verse").click();
    await f.getByRole("button", { name: "For a week" }).first().click();
    await expect(f.getByText(/day 1 of 7/i)).toBeVisible({ timeout: 20_000 });
    await f.getByRole("textbox", { name: "Your reflection" }).fill("Even the eating is an offering.");
    await f.getByRole("button", { name: "Keep" }).click();
    await expect.poll(async () => {
      const rows = (await api(h, "GET", `notes?path_prefix=${encodeURIComponent("Texts/Food prayer/Reflections/")}`)) as Rec[];
      return Promise.all(rows.map(async (r) => ((await api(h, "GET", `notes/${r.id}`)) as { content?: string }).content));
    }).toEqual(["Even the eating is an offering."]);
    await shot(page, "05-sit");

    // the loader again, after Library has written the verse he sits with: nothing to write; then a changed text is
    // updated and keeps what Library wrote
    expect(load("food-prayer.json", key, h).done).toBe("unchanged");
    const changed = join(dir, "changed");
    mkdirSync(changed);
    for (const f of ["tone-1.mp3", "tone-2.mp3"]) copyFileSync(join(FIX, f), join(changed, f));
    const src = JSON.parse(readFileSync(join(FIX, "food-prayer.json"), "utf8"));
    writeFileSync(join(changed, "food-prayer.json"), JSON.stringify({ ...src, tradition: "Said before meals." }));
    expect(JSON.parse(execFileSync("python3", ["-I", LOADER, join(changed, "food-prayer.json"), "--vault", VAULT, "--hub", h.origin, "--token-file", key], { encoding: "utf8" })).done).toBe("updated");
    const [after] = (await api(h, "GET", `notes?path_prefix=${encodeURIComponent("Texts/Food prayer")}&include_metadata=true`) as Rec[]).filter((r) => r.path === "Texts/Food prayer");
    expect(after.metadata).toMatchObject({ tradition: "Said before meals.", sit_days: 7 });
    expect(after.metadata!.sit_verse).toBeTruthy();

    // a Hebrew text reads right to left
    await f.getByRole("button", { name: "← Library" }).click();
    await tab(f, /^Texts/).click();
    await f.getByRole("button", { name: /Shema/ }).click();
    await way(f, "Chant along").click();
    const he = f.locator(".lib-ttext");
    await expect(he).toHaveAttribute("dir", "rtl");
    await expect(he).toContainText("שְׁמַע יִשְׂרָאֵל");
    // right to left: the first word (shema) is the rightmost, and the line starts at its box's right edge
    const laid = await he.locator(".lib-tline-native").first().evaluate((p) => {
      const text = p.firstChild as Text, r = document.createRange();
      const at = (from: number, to: number) => { r.setStart(text, from); r.setEnd(text, to); return r.getBoundingClientRect(); };
      const all = at(0, text.length), first = at(0, text.data.indexOf(" ")), last = at(text.data.lastIndexOf(" ") + 1, text.length);
      return { firstLeft: first.left, lastLeft: last.left, gap: p.getBoundingClientRect().right - all.right, dir: getComputedStyle(p).direction };
    });
    expect(laid.dir).toBe("rtl");
    expect(laid.firstLeft).toBeGreaterThan(laid.lastLeft);
    expect(Math.abs(laid.gap)).toBeLessThan(2);
    await shot(page, "06-hebrew");

    // the verse in the reader's own book: the chapter opens at verse 24
    await f.getByRole("button", { name: "← Library" }).click();
    await tab(f, /^Texts/).click();
    await f.getByRole("button", { name: /Food prayer/ }).click();
    await way(f, "Understand").click();
    await f.getByRole("button", { name: /In your book: Chapter Four, verse 24/ }).click();
    await expect(f.locator("[data-lib-block]").filter({ hasText: "The offering is the whole" })).toBeInViewport({ timeout: 20_000 });

    // Languages: the new word's card, its back showing the line, havir marked, and the line to play
    await page.goto(`/v/${VAULT}/a/${langs.id}`);
    await page.getByRole("button", { name: "Allow" }).click();
    await expect(f.getByRole("heading", { name: "Languages" })).toBeVisible({ timeout: 60_000 });
    const plan = f.getByRole("region", { name: "Today's plan" });
    await expect(plan).toContainText("In 1 of your texts", { timeout: 60_000 });
    await f.getByRole("button", { name: /^Start · / }).click();
    await f.getByRole("button", { name: "Show answer" }).click();
    await expect(f.getByText(/Where I met it: Food prayer, Bhagavad Gita 4.24/)).toBeVisible();
    await expect(f.locator("mark.lang-line-word")).toHaveText("havir");
    await expect(f.getByRole("button", { name: "Play the line" })).toBeVisible({ timeout: 20_000 });
    await f.getByRole("button", { name: "Play the line" }).click();
    await expect.poll(() => f.locator("audio.lang-line-audio").evaluate((x) => (x as HTMLAudioElement).currentTime), { timeout: 10_000 }).toBeGreaterThan(0.3);
    await shot(page, "07-card");
    // Languages gave the word its type when it made its cards (Library doesn't claim words)
    const typed = await api(h, "GET", `notes?path_prefix=${encodeURIComponent("Words/Sanskrit/")}`) as (Rec & { types?: string[]; tags?: string[] })[];
    expect([...(typed[0].types ?? []), ...(typed[0].tags ?? [])]).toContain("word");
  } finally {
    await cleanup();
    rmSync(dir, { recursive: true, force: true });
  }
});
