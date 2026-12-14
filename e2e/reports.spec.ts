// Closing the loop (T-721): an applet that stops on a device says so in its own vault, `Parachute/Reports/<applet id>`,
// for the AI that wrote it; its fix, reviewed on the card with the AI's change note and the code's diff, then allowed,
// updates that note to `ok`. Against a real hub.
import { expect, test, type Page } from "./test";
import { api, hubState, record, VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });
const frame = (page: Page) => page.frameLocator("iframe.applet-frame:visible");
const card = (page: Page) => page.getByRole("region", { name: /is asking for access/ });
const ready = (page: Page, name: string) => page.getByRole("status").filter({ hasText: `A new version of ${name} is ready` });
// WALKTHROUGH_DIR: screenshots for the walkthrough (WALKTHROUGH.md)
const SHOTS = process.env.WALKTHROUGH_DIR ?? "";
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}`, fullPage: true }); };

type Report = { id: string; path: string; content: string; metadata: { applet?: string; status?: string; phase?: string | null; message?: string | null; code_hash?: string; viewport?: { w: number; h: number } } };
async function report(slug: string): Promise<Report | null> {
  const rows = await api(hubState(), "GET", `notes?path_prefix=${encodeURIComponent(`Parachute/Reports/${slug}`)}&include_content=true&include_metadata=true`) as Report[];
  return rows.find((r) => r.path === `Parachute/Reports/${slug}`) ?? null;
}

const crashing = `export default function Tally() {
  const items: string[] | undefined = undefined;
  return <main><h1>Tally</h1><p>{items!.length} items</p></main>;
}
`;
const fixed = `export default function Tally() {
  const items: string[] = [];
  return <main><h1>Tally</h1><p>{items.length} items</p></main>;
}
`;
const manifest = (name: string, id: string) => ({ applet: { contract: 2, id, name, glyph: "◌", access: [{ vault: "here", allow: [{ path: "Tally/", verbs: ["read"] }] }] } });

test("a crashing applet writes Parachute/Reports/<id>; its fix, reviewed with a change note and a diff, updates it to ok", async ({ page }) => {
  test.setTimeout(120_000);
  const hub = hubState(), stamp = Date.now().toString(36), name = `Tally ${stamp}`, slug = `tally-${stamp}`;
  const made: string[] = [];
  try {
    const { id } = await record(hub, "create", { path: `Applets/Tally ${stamp}`, extension: "tsx", tags: ["applet"], body: crashing, fields: manifest(name, slug) }) as { id: string };
    made.push(id);
    await page.goto(`/v/${VAULT}/a/${id}`);
    await card(page).getByRole("button", { name: "Allow" }).click();
    await expect(frame(page).getByText("This applet stopped")).toBeVisible();

    // the report, in the applet's own vault: the render crash, its first line, the code that ran; nothing of the vault
    await expect.poll(async () => (await report(slug))?.metadata.status ?? null, { timeout: 20_000 }).toBe("error");
    const crashed = (await report(slug))!;
    made.push(crashed.id);
    expect(crashed.metadata).toMatchObject({ applet: slug, status: "error", phase: "render" });
    expect(crashed.metadata.message).toMatch(/length/);
    expect(crashed.metadata.code_hash).toMatch(/^tsx:[0-9a-f]{64}$/);
    expect(crashed.metadata.viewport!.w).toBeGreaterThan(0);
    expect(crashed.content).toContain(`It stopped on`);
    await shot(page, "03-crashed.png");
    // the note itself, as the person (or their AI) finds it in the vault
    if (SHOTS) {
      await page.goto(`/v/${VAULT}/n/${encodeURIComponent(crashed.id)}`);
      await expect(frame(page).getByText("It stopped on").first()).toBeVisible({ timeout: 20_000 });
      await shot(page, "04-report-note.png");
      await page.goto(`/v/${VAULT}/a/${id}`);
      await page.getByRole("button", { name: `Open ${name}` }).click({ timeout: 20_000 });
      await expect(frame(page).getByText("This applet stopped")).toBeVisible();
    }

    // its AI writes the fix, with a note of what it changed: the version allowed keeps its place until Review
    const cur = await api(hub, "GET", `notes?id=${id}`) as { updatedAt: string };
    await record(hub, "update", { id, if_updated_at: cur.updatedAt, body: fixed, fields: { ...manifest(name, slug), change_note: "Counts an empty list instead of reading one that isn't there." } });
    await ready(page, name).getByRole("button", { name: "Review" }).click({ timeout: 20_000 });
    await expect(card(page)).toBeVisible();
    await expect(card(page).locator(".grant-change-note")).toHaveText("What changed: Counts an empty list instead of reading one that isn't there. (its maker's words, not checked)");
    await expect(card(page).locator(".grant-diff-line")).toContainText("+2 / -2 lines");
    await card(page).getByRole("button", { name: "See code diff" }).click();
    const diff = card(page).getByRole("region", { name: "Code diff" });
    await expect(diff.locator("p.del").first()).toContainText("const items: string[] | undefined = undefined;");
    await expect(diff.locator("p.ins").first()).toContainText("const items: string[] = [];");
    await shot(page, "01-review-diff.png");

    // allowed: it draws, and a moment later the report says ok, for the new code
    await card(page).getByRole("button", { name: /^Allow/ }).click();
    await expect(frame(page).getByText("0 items")).toBeVisible();
    await expect.poll(async () => (await report(slug))?.metadata.status ?? null, { timeout: 20_000 }).toBe("ok");
    const ok = (await report(slug))!;
    expect(ok.id).toBe(crashed.id);
    expect(ok.metadata.code_hash).not.toBe(crashed.metadata.code_hash);
    expect(ok.metadata.phase ?? null).toBeNull();
    expect(ok.content).toContain("nothing went wrong");

    // changed again with the note left as it was: that note is about the last change, so the card doesn't show it
    const now = await api(hub, "GET", `notes?id=${id}`) as { updatedAt: string };
    await record(hub, "update", { id, if_updated_at: now.updatedAt, body: fixed.replace("items</p>", "things</p>"), fields: { ...manifest(name, slug), change_note: "Counts an empty list instead of reading one that isn't there." } });
    await ready(page, name).getByRole("button", { name: "Review" }).click({ timeout: 20_000 });
    await expect(card(page).locator(".grant-diff-line")).toContainText("+1 / -1 line");
    await expect(card(page).locator(".grant-change-note")).toHaveCount(0);
  } finally {
    for (const id of made.reverse()) await api(hub, "DELETE", `notes/${id}`).catch(() => {});
  }
});

test("a call refused that the applet didn't catch is reported as a call; opening it again says nothing new", async ({ page }) => {
  test.setTimeout(90_000);
  const hub = hubState(), stamp = Date.now().toString(36), name = `Peek ${stamp}`, slug = `peek-${stamp}`;
  const made: string[] = [];
  // it reads a folder its card doesn't allow, and leaves the refusal uncaught
  const peek = `import { useEffect } from "react";
import { vault } from "parachute";
export default function Peek() {
  useEffect(() => { void vault.queryRecords({ pathPrefix: "Elsewhere/", limit: 1 }); }, []);
  return <main><h1>Peek</h1></main>;
}
`;
  try {
    const { id } = await record(hub, "create", { path: `Applets/Peek ${stamp}`, extension: "tsx", tags: ["applet"], body: peek, fields: { applet: { contract: 2, id: slug, name, glyph: "◌", access: [{ vault: "here", allow: [{ path: "Peek/", verbs: ["read"] }] }] } } }) as { id: string };
    made.push(id);
    await page.goto(`/v/${VAULT}/a/${id}`);
    await card(page).getByRole("button", { name: "Allow" }).click();
    await expect(frame(page).getByRole("heading", { name: "Peek" })).toBeVisible();
    await expect.poll(async () => (await report(slug))?.metadata.phase ?? null, { timeout: 20_000 }).toBe("call");
    const first = (await report(slug))!;
    made.push(first.id);
    // opened again on a fresh page: the same report, so the note isn't written again
    await page.reload();
    await page.getByRole("button", { name: `Open ${name}` }).click({ timeout: 20_000 });
    await expect(frame(page).getByRole("heading", { name: "Peek" })).toBeVisible();
    await page.waitForTimeout(3000);
    const again = (await report(slug))!;
    expect((again as unknown as { updatedAt: string }).updatedAt).toBe((first as unknown as { updatedAt: string }).updatedAt);
  } finally {
    for (const id of made.reverse()) await api(hub, "DELETE", `notes/${id}`).catch(() => {});
  }
});
