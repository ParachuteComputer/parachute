// The attachments API an applet has (T-684 Phase 1 slice 1), against the real hub of e2e/hub.ts, with a small applet
// (e2e/fixtures/attachments-probe.tsx): files attached by their names and served as their types, listed, a picture
// made smaller on the device, a text file read by characters, a record with its attachments, and a detach.
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "./test";
import { api, hubState, VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });

const PROBE = readFileSync(new URL("./fixtures/attachments-probe.tsx", import.meta.url), "utf8");
const frame = (page: Page) => page.frameLocator("iframe.applet-frame:visible");
const shot = (page: Page, name: string) => (process.env.WALKTHROUGH_DIR ? page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/${name}.png` }) : Promise.resolve());

test("an applet attaches, lists, shrinks, reads and detaches files on its record", async ({ page }) => {
  test.setTimeout(120_000);
  const made: string[] = [];
  try {
    const rec = await api(hubState(), "POST", "notes", { path: "Attached/Field trip", content: "A trip." });
    made.push(rec.id);
    const applet = await api(hubState(), "POST", "notes", { path: "Applets/Attachments", content: PROBE, extension: "tsx", tags: ["applet"],
      metadata: { applet: { contract: 2, id: "attachments", name: "Attachments", glyph: "📎", access: [{ vault: "here", allow: [{ path: "Attached/", verbs: ["read", "update"] }] }] }, needs: 13 } });
    made.push(applet.id);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/v/${VAULT}/a/${applet.id}`);
    await page.getByRole("button", { name: "Allow" }).click();
    await expect(frame(page).getByRole("heading", { name: "Attachments" })).toBeVisible({ timeout: 30_000 });
    await frame(page).getByRole("button", { name: "Run" }).click();
    const answers = frame(page).getByLabel("Answers");
    await expect(answers).not.toBeEmpty({ timeout: 30_000 });
    const text = (await answers.textContent()) ?? "";
    await shot(page, "04-attachments-api");
    expect(text, text).not.toMatch(/^failed/);
    const got = JSON.parse(text);
    // the answer: the name it was given; stored with its type's extension (the hub serves a stored file by it)
    expect(got.owl).toMatchObject({ name: "Owl sketch", kind: "image", width: 64, height: 48 });
    expect(got.owl.embed).toMatch(/^!\[Owl sketch\]\(\/api\/storage\/\d{4}-\d{2}-\d{2}\/.+\.png\)$/);
    expect(got.notes).toEqual({ name: "notes.txt", kind: "text" });
    expect(got.listed.map((a: string[]) => a[1]).sort()).toEqual(["image", "text"]);
    // made 32 wide on the device; the original as it is
    expect(got.thumb).toEqual({ type: "image/png", width: 32 });
    expect(got.whole).toEqual({ type: "image/png", width: 64 });
    expect(got.window).toEqual({ text: "cde", total: 10, next: 5 });
    expect(got.memo).toEqual({ name: "memo", kind: "audio" });
    // the hub's own mark (no transcriber here: pending, or failed), said as it is, never "no transcript"
    expect(got.transcript).toMatch(/isn't ready yet|transcription failed/);
    expect(got.included).toBe(3);
    // core 0.9 stores each file under a name of its own (keeping its extension) and keeps no name given with it
    expect(got.after).toHaveLength(2);
    const left = (await api(hubState(), "GET", `notes/${rec.id}/attachments`)) as { path: string; metadata?: Record<string, unknown> }[];
    expect(left.map((a) => a.path.split(".").pop()).sort()).toEqual(["png", "webm"]);
  } finally {
    for (const id of made.reverse()) await api(hubState(), "DELETE", `notes/${id}`).catch(() => {});
  }
});
