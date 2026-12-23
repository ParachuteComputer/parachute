// Links out of the vault on a record (T-1527): a note given links out through core's own `links.add` ({href, label}),
// opened in Vault. https, mailto and matrix: (as its matrix.to page) are links; mid: is its words. A legacy file: link,
// which core no longer writes (core #347) but an older core may still send, is added to the hub's answer here and must
// be plain words too. A tap on a link out asks the shell to open it (window.open in a browser), and only those three do.
import { expect, test, type Page } from "./test";
import { api, hubState, VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });

const vaultFrame = (page: Page) => page.frameLocator('iframe.applet-frame[title="Vault"]');

test("links out on a record: https, mailto and matrix: open; mid: and a legacy file: are plain words", async ({ page }, info) => {
  test.setTimeout(90_000);
  // links out ({href} in links.add, state 'external') are schema 35, core #255: an older hub has neither to show
  const schema = await fetch(`${hubState().origin}/vault/${VAULT}/api/vault`, { headers: { authorization: `Bearer ${hubState().token}` } })
    .then((r) => r.json()).then((b: { schema_version?: unknown }) => b.schema_version);
  // no schema_version (core 0.8) is before 35 too, as the app reads it (src/vault/links.ts linksShapeOfVersion); a 35+
  // hub always says its schema, so a 500 there still fails
  test.skip(!(typeof schema === "number" && schema >= 35), `this hub's vault is schema ${String(schema ?? "unsaid")}: links out came with schema 35 (parachute-core #255)`);
  const made = await api(hubState(), "POST", "notes", { path: "Notes/Analytical Engine reading", content: "Notes from the reading group on Menabrea's paper." });
  const add = [
    { href: "https://example.com/menabrea-1842", label: "Menabrea's paper", relationship: "cites" },
    { href: "mailto:reading-group@example.com", relationship: "contact" },
    { href: "matrix:roomid/abc123:example.org/e/$ev1", label: "Reading group thread", relationship: "discussed-in" },
    { href: "mid:0123.abc@mail.example.com", label: "Ada's email about it", relationship: "discussed-in" },
  ];
  try {
    const patched = await api(hubState(), "PATCH", `notes/${made.id}`, { force: true, links: { add } });
    expect(patched, JSON.stringify(patched)).toBeTruthy();
    // an older core's stored file: link, as it would answer
    await page.route(/\/api\/(records|notes)/, async (route) => {
      const res = await route.fetch();
      const body = await res.text();
      let json: unknown;
      try { json = JSON.parse(body); } catch { return route.fulfill({ response: res, body }); }
      const add1 = (n: unknown) => {
        const l = (n as { id?: string; links?: { out?: { relationship: string; via: string; count: number; items: unknown[] }[] } });
        if (l?.id !== made.id || !l.links || !Array.isArray(l.links.out)) return;
        l.links.out.push({ relationship: "attachment", via: "direct", count: 1, items: [{ href: "file:///Users/ada/notes.txt" }] });
      };
      add1(json);
      for (const n of (json as { notes?: unknown[]; records?: unknown[] })?.notes ?? (json as { records?: unknown[] })?.records ?? []) add1(n);
      if (Array.isArray(json)) json.forEach(add1);
      return route.fulfill({ response: res, body: JSON.stringify(json) });
    });
    const opened: string[] = [];
    await page.exposeFunction("__opened", (u: string) => { opened.push(u); });
    await page.addInitScript(() => { window.open = ((u?: string | URL) => { (window as unknown as { __opened(u: string): void }).__opened(String(u)); return null; }) as typeof window.open; });

    await page.goto(`/v/${VAULT}/a/parachute%3Avault`);
    await vaultFrame(page).getByText("Analytical Engine reading").first().click();
    const links = vaultFrame(page).getByRole("region", { name: "Links to" });
    await expect(links).toBeVisible({ timeout: 20_000 });
    await expect(links.getByRole("link", { name: "Menabrea's paper" })).toHaveAttribute("href", "https://example.com/menabrea-1842");
    await expect(links.getByRole("link", { name: "reading-group@example.com" })).toHaveAttribute("href", "mailto:reading-group@example.com");
    await expect(links.getByRole("link", { name: "Reading group thread" })).toHaveAttribute("href", "https://matrix.to/#/!abc123%3Aexample.org/%24ev1");
    await expect(links).toContainText("Ada's email about it");
    await expect(links).toContainText("file:///Users/ada/notes.txt");
    await expect(links.getByRole("link")).toHaveCount(3);

    await links.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath("external-links.png"), fullPage: false });
    await page.emulateMedia({ colorScheme: "light" });
    await page.addStyleTag({ content: "html { filter: grayscale(1) }" });
    await page.screenshot({ path: info.outputPath("external-links-greyscale.png"), fullPage: false });

    // the plain words open nothing; the matrix link opens its matrix.to page
    await links.getByText("Ada's email about it").click();
    await links.getByText("file:///Users/ada/notes.txt").click();
    await links.getByRole("link", { name: "Reading group thread" }).click();
    await expect.poll(() => opened).toEqual(["https://matrix.to/#/!abc123%3Aexample.org/%24ev1"]);
  } finally { await api(hubState(), "DELETE", `notes/${made.id}`).catch(() => {}); }
});
