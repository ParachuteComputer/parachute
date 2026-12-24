// A page another editor wrote in the same vault (Prism keeps pages as Markdown, a callout as one line of HTML), read here:
// a wikilink beside a link, a table, tasks and a callout all drawn, in the app's plain view and in Vault; no tag shown,
// nothing in it run. A words-only table is wider than a phone: it scrolls in its own frame, never the page.
// WALKTHROUGH_DIR: where its screenshots go, when set; WALK_PREFIX: a prefix for their names.
import { expect, test, type Page } from "./test";
import { api, hubState, VAULT } from "./hub";
import { ui } from "./helpers";

test.use({ storageState: "e2e/.signed-in.json" });

const WALK = process.env.WALKTHROUGH_DIR;
const PREFIX = process.env.WALK_PREFIX ?? "";
const shot = async (page: Page, name: string) => {
  if (!WALK) return;
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${WALK}/${PREFIX}${name}.png` });
};

const CALLOUT = `<div data-emoji="💡" data-type="callout"><p>Water <strong>early</strong>.</p></div>`;
// as Prism saved it (the Prism-on-Parachute spike's saved-page.md)
const SAVED = `# Spring garden

Notes for the *shared* bed. The agent checked the frost dates. See [[Garden/Tools]] and [the seed list](https://example.org/seeds).

* Peas by the fence
* Beans in bed_two

- [x] Buy twine
- [ ] Dig the bed

| Bed | Crop | Sown |
|---|---|---|
| 1 | Peas | March |
| 2 | Beans | April |

\`\`\`js
const beds = 2;
\`\`\`

${CALLOUT}

Ask about the gate. Soon.
`;
// no tasks and no numbers, so the plain renderer draws it, not rich-notes-kit
const WORDS = `# Who waters

See [[Garden/Tools]] and [the seed list](https://example.org/seeds).

| Person | Bed | When they come by | What they bring | If it rains |
|---|---|---|---|---|
| Ana | South fence | Mornings before work | Watering_can_with_the_long_spout | Skips |
| Ben | Greenhouse | Weekend afternoons | Seedlings_from_the_windowsill | Comes anyway |

${CALLOUT}

<div data-emoji="⚠️" data-type="callout"><p>Mind the hose <img src="x" onerror="window.top.__ran = 1; window.__ran = 1"><a href="javascript:window.__ran=1">tap</a></p></div>
`;

const made: string[] = [];
test.afterAll(async () => { for (const id of made) await api(hubState(), "DELETE", `notes/${encodeURIComponent(id)}`).catch(() => {}); });

for (const scheme of ["light", "dark"] as const) {
  test(`a page from another editor reads whole, in the plain view and in Vault (${scheme})`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.emulateMedia({ colorScheme: scheme });
    const make = async (path: string, content: string) => { const id = ((await api(hubState(), "POST", "notes", { path: `${path} ${scheme}`, content })) as { id: string }).id; made.push(id); return id; };
    const saved = await make("Garden/Spring garden", SAVED);
    const words = await make("Garden/Who waters", WORDS);
    const vaultUi = page.frameLocator('iframe.applet-frame[title="Vault"]:visible');
    const views = [
      { name: "plain", at: (id: string) => `/v/${VAULT}/n/${id}?with=vault`, root: ui(page) },
      { name: "vault", at: (id: string) => `/v/${VAULT}/a/parachute%3Avault?vault=${VAULT}&record=${id}`, root: vaultUi },
    ];
    for (const v of views) {
      for (const [what, id] of [["saved-page", saved], ["words", words]] as const) {
        await page.goto(v.at(id));
        const note = v.root.locator(".rich-note, .prose-note").first();
        await expect(note.getByText("the seed list", { exact: true })).toBeVisible({ timeout: 20_000 });
        await shot(page, `${v.name}-${what}-${scheme}`);
        // two links, neither inside the other
        await expect(note.locator(".wikilink, .rn-wikilink")).toHaveText(/^(Garden\/)?Tools$/);
        await expect(note.locator('a[href="https://example.org/seeds"]')).toHaveText("the seed list");
        await expect(note.locator("table tbody tr")).toHaveCount(2);
        if (what === "saved-page") {
          await expect(note.getByRole("checkbox")).toHaveCount(2);
          await expect(note.getByRole("checkbox").first()).toBeChecked();
        }
        const callout = note.locator("aside.sr-callout").first();
        await expect(callout).toContainText("💡");
        await expect(callout.locator("strong")).toHaveText("early");
        if (what === "saved-page") {
          // (the note is drawn again once its wikilinks' answers are in)
          await expect(() => callout.scrollIntoViewIfNeeded({ timeout: 1000 })).toPass({ timeout: 10_000 });
          await shot(page, `${v.name}-callout-${scheme}`);
        }
        expect(await note.textContent()).not.toContain("data-type");
        expect(await note.locator("img, script").count()).toBe(0);
        // the table's cells are told apart, and the page itself never scrolls sideways
        expect(await note.locator("td").first().evaluate((e) => parseFloat(getComputedStyle(e).borderBottomWidth))).toBeGreaterThan(0);
        expect(await v.root.locator("html").evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
        if (what === "words") {
          await note.locator("aside.sr-callout").nth(1).getByText("tap", { exact: true }).click();
          expect(await v.root.locator("html").evaluate(() => (window as unknown as { __ran?: number }).__ran)).toBeUndefined();
          expect(await page.evaluate(() => (window as unknown as { __ran?: number }).__ran)).toBeUndefined();
        }
      }
    }
  });
}

test("a wikilink inside a link: one tap opens the link, and the note stays", async ({ page, context }) => {
  test.setTimeout(120_000);
  await context.route("https://example.org/**", (r) => r.fulfill({ contentType: "text/html", body: "seeds" }));
  // the first is drawn by the plain renderer; the task makes the second one rich-notes-kit's
  for (const [kind, more] of [["plain", ""], ["rich", "\n- [ ] Dig the bed\n"]] as const) {
    const content = `# Seeds\n\nLead.\n\n<div data-type="callout"><p>See <a href="https://example.org/seeds">[[Welcome]]</a></p></div>\n${more}`;
    const { id } = await api(hubState(), "POST", "notes", { path: `Garden/Linked ${kind}`, content }) as { id: string };
    made.push(id);
    for (const at of [`/v/${VAULT}/n/${id}?with=vault`, `/v/${VAULT}/a/parachute%3Avault?vault=${VAULT}&record=${id}`]) {
      await page.goto(at);
      const root = at.includes("with=vault") ? ui(page) : page.frameLocator('iframe.applet-frame[title="Vault"]:visible');
      const words = root.locator("aside.sr-callout").getByText("Welcome", { exact: true });
      await expect(words).toBeVisible({ timeout: 20_000 });
      const was = page.url();
      const [out] = await Promise.all([page.waitForEvent("popup", { timeout: 10_000 }), words.click()]);
      expect(out.url()).toBe("https://example.org/seeds");
      await out.close();
      await page.waitForTimeout(700); // (a second move would come after the first)
      expect(page.url()).toBe(was);
      await expect(words).toBeVisible();
    }
  }
});
