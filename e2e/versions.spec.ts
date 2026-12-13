// An older app opening records written for a newer one (docs/design/VERSIONS.md): install order must not matter. Each
// record here is one a newer Parachute would write; this build is the older app. It says "Update Parachute to open …"
// and runs nothing of them, where it used to ask for and run code it couldn't draw, or hide the applet.
import { expect, test, type Page } from "./test";
import { api, hubState, onV34, record, VAULT } from "./hub";
import { installApplet, ui } from "./helpers";

test.use({ storageState: "e2e/.signed-in.json" });
const frame = (page: Page) => page.frameLocator("iframe.applet-frame:visible");
const openChip = async (page: Page, name: RegExp) => {
  await page.goto(`/v/${VAULT}?with=vault`);
  await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name }).click();
};
// WALKTHROUGH_DIR: screenshots of the T-721 steps, for the walkthrough (WALKTHROUGH.md)
const shot = (page: Page, name: string) => (process.env.WALKTHROUGH_DIR ? page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/${name}.png` }) : Promise.resolve());
const card = (page: Page) => page.getByRole("region", { name: /asking for access/ });
/** The frame of an applet that used a call of a newer kit: one short line in the app's look, what is missing in a
 *  quieter line under it, and none of the error that stopped it. */
const expectUpdateLine = async (page: Page, name: string) => {
  const box = frame(page).getByRole("status");
  await expect(box.locator("strong")).toHaveText(`Update Parachute to open ${name}.`);
  await expect(box.locator(".quiet")).toHaveText("It uses reachLater, which this Parachute doesn't have.");
  await expect(frame(page).locator("#root")).not.toContainText(/stopped|React|error|https?:/i);
  // styled on the theme's tokens: the app's sans and its muted colour, not the browser's default serif in black
  const look = await box.evaluate((el) => {
    const q = getComputedStyle(el.querySelector(".quiet")!), root = getComputedStyle(document.documentElement);
    const muted = document.createElement("i"); muted.style.color = root.getPropertyValue("--muted"); el.append(muted);
    const want = getComputedStyle(muted).color; muted.remove();
    return { font: getComputedStyle(el).fontFamily, sans: root.getPropertyValue("--sans"), quiet: q.color, muted: want };
  });
  expect(look.font.replace(/\s/g, "")).toBe(look.sans.replace(/\s/g, ""));
  expect(look.quiet).toBe(look.muted);
};
/** The frame of an applet that drew a part this app has no such name for (misspelled, invented, or newer): it says so
 *  and to tell the AI, and none of React's own error for drawing it. */
const expectNoPartLine = async (page: Page, part: string) => {
  const box = frame(page).getByRole("alert");
  await expect(box.locator("strong")).toHaveText("This applet stopped");
  await expect(box).toContainText(`This Parachute has no part called ${part}.`);
  await expect(box.locator(".quiet")).toHaveText("Tell the AI that made it what this says, so it can fix it. If the part is from a newer Parachute, updating opens it.");
  await expect(frame(page).locator("#root")).not.toContainText(/Update Parachute to open|React|https?:/i);
};

test("a record that needs a newer app is listed, and says to update instead of asking or running", async ({ page }) => {
  const later = await installApplet("journal", {}, (r) => ({ ...r, path: "Applets/Later journal", fields: { ...r.fields, needs: 99, applet: { ...(r.fields.applet as object), id: "later-journal", name: "Later journal" } } }));
  try {
    await openChip(page, /Later journal/);
    await expect(page.getByText("Update Parachute to open Later journal.")).toBeVisible();
    await expect(card(page)).toHaveCount(0);
    await expect(page.locator("iframe.applet-frame:visible")).toHaveCount(0);
  } finally { await later.remove(); }
});

test("a manifest with a key this app doesn't know is listed and says to update, not hidden or refused", async ({ page }) => {
  // on schema 34 an applet's manifest is its record's flat fields: a key this app doesn't know is a field like any other
  // (a newer applet says so with `needs`, the test above)
  test.skip(await onV34(hubState()), "schema 34 keeps no manifest blob for an unknown key to sit in");
  const later = await installApplet("journal", {}, (r) => ({ ...r, path: "Applets/Later notes", fields: { ...r.fields, applet: { ...(r.fields.applet as object), id: "later-notes", name: "Later notes", later: { anything: true } } } }));
  try {
    await openChip(page, /Later notes/);
    await expect(page.getByText("Update Parachute to open Later notes.")).toBeVisible();
    await expect(card(page)).toHaveCount(0);
  } finally { await later.remove(); }
});

test("code that uses an unknown part name says there is no such part, not to update Parachute", async ({ page }) => {
  const body = `import { Page, Modal } from "parachute";\nexport default function App() {\n  return <Page title="Later page"><Modal /></Page>;\n}\n`;
  const note = await record(hubState(), "create", { path: "Applets/Later page", extension: "tsx", tags: ["applet"], body, fields: { applet: { contract: 2, id: "later-page", name: "Later page" } } });
  try {
    await openChip(page, /Later page/);
    await page.getByRole("button", { name: "Allow" }).click();
    await expectNoPartLine(page, "Modal");
    await shot(page, "02-no-such-part");
  } finally { await api(hubState(), "DELETE", `notes/${note.id}`); }
  // the same through a namespace import, which the transpiler reads differently
  const ns = `import * as P from "parachute";\nexport default function App() {\n  return <P.Page title="Later too"><P.Modal /></P.Page>;\n}\n`;
  const two = await record(hubState(), "create", { path: "Applets/Later too", extension: "tsx", tags: ["applet"], body: ns, fields: { applet: { contract: 2, id: "later-too", name: "Later too" } } });
  try {
    await openChip(page, /Later too/);
    await page.getByRole("button", { name: "Allow" }).click();
    await expectNoPartLine(page, "Modal");
  } finally { await api(hubState(), "DELETE", `notes/${two.id}`); }
});

test("code that uses a call of a newer kit says to update in one short line, not that it broke", async ({ page }) => {
  const body = `import { Page, reachLater } from "parachute";\nexport default function App() {\n  reachLater();\n  return <Page title="Later call" />;\n}\n`;
  const note = await record(hubState(), "create", { path: "Applets/Later call", extension: "tsx", tags: ["applet"], body, fields: { applet: { contract: 2, id: "later-call", name: "Later call" } } });
  try {
    await openChip(page, /Later call/);
    await page.getByRole("button", { name: "Allow" }).click();
    await expectUpdateLine(page, "Later call");
    await shot(page, "03-newer-call-update");
  } finally { await api(hubState(), "DELETE", `notes/${note.id}`); }
  // the same through a namespace import, which the transpiler reads differently
  const ns = `import * as P from "parachute";\nexport default function App() {\n  P.reachLater();\n  return <P.Page title="Later call too" />;\n}\n`;
  const two = await record(hubState(), "create", { path: "Applets/Later call too", extension: "tsx", tags: ["applet"], body: ns, fields: { applet: { contract: 2, id: "later-call-too", name: "Later call too" } } });
  try {
    await openChip(page, /Later call too/);
    await page.getByRole("button", { name: "Allow" }).click();
    await expectUpdateLine(page, "Later call too");
  } finally { await api(hubState(), "DELETE", `notes/${two.id}`); }
});

test("any other failure says the first line of its error, never a stack", async ({ page }) => {
  const body = `export default function App() {\n  throw new Error("the shelf is empty\\n    at App (applet.tsx:3:9)");\n}\n`;
  const note = await record(hubState(), "create", { path: "Applets/Empty shelf", extension: "tsx", tags: ["applet"], body, fields: { applet: { contract: 2, id: "empty-shelf", name: "Empty shelf" } } });
  try {
    await openChip(page, /Empty shelf/);
    await page.getByRole("button", { name: "Allow" }).click();
    await expect(frame(page).getByRole("alert").locator("strong")).toHaveText("This applet stopped");
    await expect(frame(page).getByRole("alert")).toContainText("the shelf is emptyTell the AI that made it what this says, so it can fix it.");
    await expect(frame(page).locator("#root")).not.toContainText(/Update Parachute|applet\.tsx/);
  } finally { await api(hubState(), "DELETE", `notes/${note.id}`); }
});

test("an applet that imports a component made for a newer app says to update, and runs nothing", async ({ page }) => {
  const part = await record(hubState(), "create", { path: "Components/Later card", extension: "tsx", tags: ["component"],
    body: `export default function LaterCard() { return <p>later</p>; }\n`, fields: { needs: 99, component: { contract: 1, id: "later-card", name: "Later card" } } });
  const note = await record(hubState(), "create", { path: "Applets/Uses later", extension: "tsx", tags: ["applet"],
    body: `import LaterCard from "component:later-card";\nexport default function App() { return <LaterCard />; }\n`, fields: { applet: { contract: 2, id: "uses-later", name: "Uses later" } } });
  try {
    await openChip(page, /Uses later/);
    await expect(page.getByText("Update Parachute to open Uses later.")).toBeVisible();
    await expect(page.getByText(/Later card.*newer Parachute/)).toBeVisible();
    await expect(card(page)).toHaveCount(0);
    await expect(page.locator("iframe.applet-frame:visible")).toHaveCount(0);
  } finally {
    await api(hubState(), "DELETE", `notes/${note.id}`);
    await api(hubState(), "DELETE", `notes/${part.id}`);
  }
});
