// Download my vault on a Parachute of one's own (T-700 P1-6): Settings › Vaults offers it on the person's own vault,
// not only on Parachute Cloud, and a tap saves the vault's own export (a tar) from the real hub of e2e/hub.ts.
import { readFileSync } from "node:fs";
import { expect, test } from "./test";
import { VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });

/** The names and contents of a tar's files (ustar: a 512-byte header each, the name at 0, the size in octal at 124). */
function untar(bytes: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  for (let at = 0; at + 512 <= bytes.length;) {
    const head = bytes.subarray(at, at + 512);
    if (head.every((b) => b === 0)) break;
    const field = (from: number, len: number) => head.subarray(from, from + len).toString("latin1").replace(/\0.*$/s, "");
    const name = [field(345, 155), field(0, 100)].filter(Boolean).join("/");
    const size = parseInt(field(124, 12).trim() || "0", 8);
    out.set(name, bytes.subarray(at + 512, at + 512 + size));
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}

test("a self-hosted owner downloads their vault from Settings › Vaults", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/settings/vaults");
  const row = page.locator("li.vault-row").filter({ has: page.locator(".vault-name", { hasText: new RegExp(`^${VAULT}$`) }) });
  await row.locator("summary").click();
  const button = row.getByRole("button", { name: `Download my vault: ${VAULT}` });
  await expect(button).toHaveText("Download my vault");
  // one place: Settings has no Your account page on a Parachute of one's own, so no second button
  await expect(page.getByRole("button", { name: /^Download my vault/ })).toHaveCount(1);

  // a hub from before the export (core 0.8 has none): the tap says so plainly, with what to do, and nothing hangs.
  // Whichever comes, a download or that line, is what this hub does
  const downloading = page.waitForEvent("download", { timeout: 60_000 }).catch(() => null);
  await button.click();
  const old = row.getByRole("alert").filter({ hasText: "doesn't offer a download" });
  const first = await Promise.race([downloading.then((d) => (d ? { d } : null)), old.waitFor({ timeout: 60_000 }).then(() => "old" as const)]);
  if (first === "old") {
    await expect(row.getByRole("alert")).toHaveText(`This Parachute doesn't offer a download of ${VAULT}. Parachute 0.9 or later does: update it, then try again.`);
    await expect(button).toBeEnabled();
    return;
  }
  expect(first, "a download, or the plain line").not.toBeNull();
  const file = first!.d;
  expect(file.suggestedFilename()).toMatch(new RegExp(`^${VAULT}-export-\\d{4}-\\d\\d-\\d\\d\\.tar$`));
  await expect(row.getByRole("status")).toHaveText(new RegExp(`^Your browser is saving ${VAULT}-export-\\d{4}-\\d\\d-\\d\\d\\.tar\\.$`));
  await row.screenshot({ path: test.info().outputPath("downloaded.png") });
  const bytes = readFileSync(await file.path());
  // a tar (its magic at 257), the vault's own export: its manifest names the vault and the export's format, and its
  // notes are Markdown files
  expect(bytes.subarray(257, 262).toString("latin1")).toBe("ustar");
  const files = untar(bytes);
  const manifest = files.get(".parachute/vault.yaml")?.toString("utf8") ?? "";
  expect(manifest).toMatch(new RegExp(`^name: ${VAULT}$`, "m"));
  expect(manifest).toMatch(/^export_format_version: \d+$/m);
  expect(files.has("Welcome.md")).toBe(true);
});
