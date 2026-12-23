// Start now, on the real hub of e2e/hub.ts: from Vault's Types and tables, a person moving off ChatGPT pastes what it
// knows about them, a key in it goes before it is saved, and the note is in their vault under its name with who wrote
// it first; another answer gets a number and the first stays; the line to copy, Connect an AI and back, and the note.
import { expect, test, type Page } from "./test";
import { api, hubState, mintToken, VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });
const frame = (page: Page) => page.frameLocator("iframe.applet-frame:visible");
const shot = (page: Page, name: string) => (process.env.WALKTHROUGH_DIR ? page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/${name}.png` }) : Promise.resolve());
const hub = () => ({ origin: hubState().origin, token: mintToken(`vault:${VAULT}:write`) });
const mine = async () => ((await api(hub(), "GET", "notes?include_content=true&limit=500")) as { id: string; path: string; content: string }[]).filter((n) => n.path?.startsWith("About me (from "));
const cleanup = async () => { for (const n of await mine()) await api(hub(), "DELETE", `notes/${n.id}`).catch(() => {}); };
// made up, and put together here so no scanner takes it for a leak
const KEY = ["ghp", "aB3dE5gH7jK9mN2pQ4rS6tU8vWaB3dE5gH7j"].join("_");
const ANSWER = `**Who you are.** A potter in Leith with a small shop.\n\n**What you're working on.** A kiln shelf, and a site for the shop. Your deploy token is ${KEY}.\n\n**What you've decided.** To sell direct, no galleries. Studio wifi password: teapot-1912\n\n**How you like answers.** Short, with the reason first. *(Unsure: metric or imperial.)*`;

test.beforeAll(cleanup);
test.afterAll(cleanup);

test("what ChatGPT knows about you, pasted, checked and saved as your note", async ({ page }) => {
  test.setTimeout(180_000);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(`/v/${encodeURIComponent(VAULT)}/a/parachute%3Avault`);
  await frame(page).getByRole("button", { name: "Types and tables" }).click({ timeout: 30_000 });
  await expect(frame(page).getByRole("button", { name: "Import from Notion" })).toBeVisible({ timeout: 30_000 });
  await frame(page).getByRole("button", { name: "From ChatGPT or Claude" }).scrollIntoViewIfNeeded();
  await shot(page, "01-beside-notion");
  await frame(page).getByRole("button", { name: "From ChatGPT or Claude" }).click();
  await expect(page).toHaveURL(new RegExp(`/v/${VAULT}[^/]*/start-now$`));
  await page.getByRole("button", { name: "Copy what to ask" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^Write what you know about me: who I am/);
  await shot(page, "02-start-now");

  const save = async (answer = ANSWER) => {
    await page.getByRole("radio", { name: "ChatGPT" }).check();
    await page.getByLabel("Its answer").fill(answer);
    await expect(page.getByLabel("Its answer")).toHaveValue(answer.replace(KEY, "[key removed]"));
    await expect(page.getByRole("status").filter({ hasText: "looks like a key" })).toContainText("1 thing may be private.");
    await page.getByRole("button", { name: "Show 1: A password" }).click();
    // nothing on the page is wider than the phone
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    if (answer === ANSWER) await shot(page, "03-checked");
    await page.getByRole("button", { name: "Save", exact: true }).click();
  };
  await save();
  await expect(page.getByText("Read About me (from ChatGPT) in my Parachute first.")).toBeVisible({ timeout: 30_000 });
  await shot(page, "04-saved");
  const [first] = await mine();
  const day = new Date();
  expect(first.path).toBe("About me (from ChatGPT)");
  expect(first.content).toBe(`Written by ChatGPT on ${day.getDate()} ${day.toLocaleString("en-GB", { month: "long" })}, checked by me.\n\n${ANSWER.replace(KEY, "[key removed]")}`);

  await page.getByRole("link", { name: "Connect an AI" }).click();
  await expect(page).toHaveURL(/\/connect$/);
  await page.goBack();
  await expect(page.getByText("Read About me (from ChatGPT) in my Parachute first.")).toBeVisible();
  await page.getByRole("link", { name: "Open the note" }).click();
  await expect(frame(page).getByRole("article", { name: "About me (from ChatGPT)" })).toContainText("A potter in Leith", { timeout: 30_000 });
  await shot(page, "05-the-note");

  // another answer: beside the first, which stays as it is
  await page.goto(`/v/${encodeURIComponent(VAULT)}/start-now`);
  await expect(page.getByLabel("Its answer")).toHaveValue("");
  await save(`${ANSWER}\n\nYou have a cat.`);
  await expect(page.getByText("Read About me (from ChatGPT) 2 in my Parachute first.")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("You already had a note called About me (from ChatGPT).")).toBeVisible();
  const now = await mine();
  expect(now.map((n) => n.path).sort()).toEqual(["About me (from ChatGPT)", "About me (from ChatGPT) 2"]);
  expect(now.find((n) => n.id === first.id)?.content).toBe(first.content);
});
