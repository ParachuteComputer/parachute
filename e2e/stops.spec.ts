// An applet that fails says so, in the app's words, where the person looks (T-476 gptsim: 4 of 37 Cloud runs ended
// on a blank frame or "Reading…" forever while the AI said the applet was ready). And what an AI writes first for a
// list of its own kind, vault.queryRecords({ type }), reads that kind, inside the applet's folders only.
import { expect, test, type Page } from "./test";
import { api, hubState, record, VAULT } from "./hub";
import { ui } from "./helpers";

test.use({ storageState: "e2e/.signed-in.json" });
const frame = (page: Page) => page.frameLocator("iframe.applet-frame:visible");
const openChip = async (page: Page, name: RegExp) => {
  await page.goto(`/v/${VAULT}?with=vault`);
  await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name }).click();
};
const SHOTS = process.env.WALKTHROUGH_DIR ?? "";
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}` }); };
const HINT = "Tell the AI that made it what this says, so it can fix it.";
const applet = (id: string, name: string, body: string, access = "Shelf/") => record(hubState(), "create", { path: `Applets/${name}`, extension: "tsx", tags: ["applet"], body,
  fields: { applet: { contract: 2, id, name, access: [{ vault: "here", allow: [{ path: access, verbs: ["read"] }] }] } } }) as Promise<{ id: string }>;
const gone = (...ids: string[]) => Promise.all(ids.map((id) => api(hubState(), "DELETE", `notes/${id}`).catch(() => undefined)));

test("a read the app refuses, left unhandled, says so over the applet instead of Reading… forever", async ({ page }) => {
  const body = `import { useEffect, useState } from "react";
import { vault } from "parachute";
export default function App() {
  const [rows, setRows] = useState<unknown[] | null>(null);
  useEffect(() => { vault.queryRecords({ orderBy: "link_count" }).then(setRows); }, []);
  return <p>{rows ? rows.length + " books" : "Reading…"}</p>;
}
`;
  const a = await applet("reads-wrong", "Reads wrong", body);
  try {
    await openChip(page, /Reads wrong/);
    await expect(page.getByRole("region", { name: /asking for access/ })).toContainText("Only this version runs, since in a browser");
    await shot(page, "01-allow-card.png");
    await page.getByRole("button", { name: "Allow" }).click();
    const said = frame(page).getByRole("alert");
    await expect(said).toContainText("This applet couldn't do something.");
    await expect(said).toContainText("Parachute didn't take how it asked your vault for something.");
    await expect(said).toContainText("bad_params");
    await expect(said).toContainText(HINT);
    await shot(page, "02-refused-call.png");
    // what it drew stays: the line is over it, and it closes
    await expect(frame(page).getByText("Reading…")).toBeVisible();
    await said.getByRole("button", { name: "Hide" }).click();
    await expect(said).toHaveCount(0);
  } finally { await gone(a.id); }
});

test("an applet that throws after it drew stops with the reason and what to do, not a blank frame", async ({ page }) => {
  const body = `import { useEffect, useState } from "react";
export default function App() {
  const [n, setN] = useState(0);
  useEffect(() => { const t = setTimeout(() => setN(1), 300); return () => clearTimeout(t); }, []);
  if (n) throw new Error("the shelf fell over\\n    at App (applet.tsx:5:9)");
  return <h1>Shelf</h1>;
}
`;
  const a = await applet("falls-over", "Falls over", body);
  try {
    await openChip(page, /Falls over/);
    await page.getByRole("button", { name: "Allow" }).click();
    const said = frame(page).getByRole("alert");
    await expect(said.locator("strong")).toHaveText("This applet stopped");
    await expect(said).toContainText("the shelf fell over");
    await expect(said).toContainText(HINT);
    await expect(said).not.toContainText("applet.tsx");
    await shot(page, "03-stopped.png");
  } finally { await gone(a.id); }
});

test("vault.queryRecords({ type }) lists that type in the applet's folders, none from outside them", async ({ page }) => {
  const st = hubState();
  const made = await Promise.all([
    api(st, "POST", "notes", { path: "Shelf/Dune", content: "spice", tags: ["book"] }),
    api(st, "POST", "notes", { path: "Shelf/Emma", content: "a novel", tags: ["book", "novel"] }),
    api(st, "POST", "notes", { path: "Shelf/Lamp", content: "a lamp", tags: ["thing"] }),
    api(st, "POST", "notes", { path: "Private/Diary", content: "a secret book", tags: ["book"] }),
  ]) as { id: string }[];
  const body = `import { useEffect, useState } from "react";
import { vault } from "parachute";
type R = { path: string };
const names = (rows: R[]) => rows.map((r) => r.path).sort().join(", ");
export default function App() {
  const [said, setSaid] = useState<string[]>([]);
  useEffect(() => {
    Promise.all([vault.queryRecords({ type: "book" }), vault.queryRecords({ pathPrefix: "Shelf/", type: ["thing", "novel"], includeBody: true }), vault.queryRecords({ type: "book", tag: "novel" })])
      .then(([a, b, c]: R[][]) => setSaid([names(a), names(b), names(c)]), (e: Error) => setSaid(["refused: " + e.message]));
  }, []);
  return <ul>{said.map((s, i) => <li key={i}>{s}</li>)}</ul>;
}
`;
  const a = await applet("by-type", "By type", body);
  try {
    await openChip(page, /By type/);
    await page.getByRole("button", { name: "Allow" }).click();
    await expect(frame(page).getByRole("listitem")).toHaveText(["Shelf/Dune, Shelf/Emma", "Shelf/Emma, Shelf/Lamp", "Shelf/Emma"]);
    await shot(page, "04-by-type.png");
  } finally { await gone(a.id, ...made.map((m) => m.id)); }
});

test("an ungranted app.* call left unhandled surfaces a clear notice instead of failing silently", async ({ page }) => {
  const body = `import { useEffect, useState } from "react";
import { app } from "parachute";
export default function App() {
  const [n, setN] = useState<number | null>(null);
  useEffect(() => { app.recent().then((r) => setN(r.length)); }, []);
  return <p>{n === null ? "Waiting…" : n + " recent"}</p>;
}
`;
  const a = await applet("asks-recent", "Asks recent", body);
  try {
    await openChip(page, /Asks recent/);
    await page.getByRole("button", { name: "Allow" }).click();
    const said = frame(page).getByRole("alert");
    await expect(said).toContainText("This applet couldn't do something.");
    await expect(said).toContainText('app: ["recent"]');
    await expect(said).toContainText(HINT);
    await shot(page, "04-ungranted-call.png");
  } finally { await gone(a.id); }
});

test("an applet with an unreadable manifest appears in Applets with why instead of vanishing silently", async ({ page }) => {
  const bad = await record(hubState(), "create", {
    path: "Parachute/Applets/Broken card",
    extension: "tsx",
    tags: ["applet"],
    body: `export default function App() { return <p>hi</p>; }\n`,
    fields: { applet: { contract: 2, id: "NOT KEBAB", name: "Broken card" } },
  }) as { id: string };
  try {
    await page.goto("/applets");
    const list = ui(page).getByRole("list", { name: "Applets" });
    await expect(list).toContainText("Broken card");
    await expect(list).toContainText("Can't be read:");
    await expect(list).toContainText("kebab-case");
    await expect(list.getByRole("link", { name: /Broken card/ })).toHaveCount(0);
    await shot(page, "01-cant-be-read.png");
  } finally { await gone(bad.id); }
});
