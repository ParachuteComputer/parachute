// Tier-2 kept folders offline end-to-end (T-679 Phase 2 Slice 1), against a real hub:
//   - manifest `offline.keep` shows "Keeps <folder> on this device" on the approval card;
//   - once allowed, syncs records into the Tier-2 kept store (IndexedDB `parachute-kept-v1`);
//   - `vault.keep` refuses folders outside the applet's read grants (`out_of_scope`);
//   - with the hub cut off AND Tier-1 `parachute-reads` cleared, local query evaluator answers
//     field/tag/search/order queries offline and merges pending outbox writes (read your own writes);
//   - Settings → Storage displays kept folder usage and "Remove from this device" clears it.
import { expect, test, type Page } from "./test";
import { api, hubState, record, VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });

/** WALKTHROUGH_DIR: screenshots of the key screens for the walkthrough (WALKTHROUGH.md), else none. */
const WALK = process.env.WALKTHROUGH_DIR;
const shot = async (page: Page, name: string) => { if (WALK) await page.screenshot({ path: `${WALK}/${name}.png` }); };

const PROBE = `import { useState } from "react";
import { Page, vault } from "parachute";
export default function KeptProbe() {
  const [out, setOut] = useState("ready");
  const [folder, setFolder] = useState("");
  const [term, setTerm] = useState("");
  const [newPath, setNewPath] = useState("");
  const [newBody, setNewBody] = useState("");
  const say = (p: Promise<unknown>) =>
    p.then((r) => setOut(JSON.stringify(r)), (e) => setOut("error: " + String((e && (e.code || e.message)) || e)));
  return <Page title="Kept Probe">
    <input aria-label="folder" value={folder} onChange={(e) => setFolder(e.target.value)} />
    <input aria-label="term" value={term} onChange={(e) => setTerm(e.target.value)} />
    <input aria-label="newPath" value={newPath} onChange={(e) => setNewPath(e.target.value)} />
    <input aria-label="newBody" value={newBody} onChange={(e) => setNewBody(e.target.value)} />
    <button onClick={() => say(vault.kept!())}>List kept</button>
    <button onClick={() => say(vault.keep!({ pathPrefix: folder, files: "all" }))}>Keep folder</button>
    <button onClick={() => say(vault.queryRecords({ pathPrefix: folder, search: term || undefined, includeFields: true, includeBody: true }))}>Search local</button>
    <button onClick={() => say(vault.queryRecords({ pathPrefix: folder, fields: { status: "reading" }, orderBy: "path", sort: "asc", includeFields: true }))}>Filter field</button>
    <button onClick={() => say(vault.queue!({ path: newPath, body: newBody, fields: { status: "reading" } }))}>Queue note</button>
    <pre id="out">{out}</pre>
  </Page>;
}
`;

type Note = { id: string; path: string };
const listed = async (prefix: string): Promise<Note[]> =>
  (await api(hubState(), "GET", `notes?path_prefix=${encodeURIComponent(prefix)}&limit=100`)) as Note[];

const folders = new Set<string>(), probes = new Set<string>();
test.afterEach(async () => {
  for (const folder of folders) for (const n of await listed(`${folder}/`).catch(() => [])) await api(hubState(), "DELETE", `notes/${n.id}`).catch(() => {});
  for (const id of probes) await api(hubState(), "DELETE", `notes/${id}`).catch(() => {});
  folders.clear(); probes.clear();
});

test("manifest offline.keep, scope-checked vault.keep, offline local query + outbox merge, and Settings → Storage removal", async ({ page }: { page: Page }) => {
  test.setTimeout(120_000);
  const stamp = Date.now().toString(36);
  const folder = `KeptBooks${stamp}`;
  folders.add(folder);

  const b1 = await api(hubState(), "POST", "notes", {
    path: `${folder}/Dune`,
    content: `Fear is the mind-killer ${stamp}.`,
    tags: ["book"],
    metadata: { status: "reading", author: "Frank Herbert" },
  });
  const b2 = await api(hubState(), "POST", "notes", {
    path: `${folder}/Foundation`,
    content: `Psychohistory ${stamp}.`,
    tags: ["book"],
    metadata: { status: "done", author: "Isaac Asimov" },
  });
  expect(b1.id && b2.id).toBeTruthy();

  const applet = await record(hubState(), "create", {
    path: `Applets/Kept Probe ${stamp}`,
    extension: "tsx",
    tags: ["applet"],
    body: PROBE,
    fields: {
      needs: 18,
      applet: {
        contract: 2,
        id: `kept-probe-${stamp}`,
        name: "Kept Probe",
        access: [{ vault: "here", allow: [{ path: `${folder}/`, verbs: ["read", "create", "update"] }] }],
      },
      offline: { keep: [{ folder: `${folder}/`, files: "all" }] },
    },
  });
  probes.add(applet.id);

  try {
    // 1. Approval card displays "Keeps <folder>/ on this device"
    await page.goto(`/v/${VAULT}/a/${applet.id}`);
    await expect(page.getByRole("list", { name: "What it would do" }).getByText(`Keeps ${folder}/ on this device`)).toBeVisible({ timeout: 20_000 });
    await shot(page, "t679-30-card-keeps");
    await page.getByRole("button", { name: "Allow" }).click();

    const f = page.frameLocator("iframe.applet-frame:visible");
    await expect(f.locator("#out")).toHaveText("ready", { timeout: 30_000 });

    // Wait for Tier-2 sync to finish populating both records
    await expect.poll(async () => {
      await f.getByRole("button", { name: "List kept" }).click();
      return (await f.locator("#out").textContent()) ?? "";
    }, { timeout: 30_000 }).toContain('"itemCount":2');

    // 2. Scope check: keeping a folder outside read grant is refused
    await f.getByLabel("folder").fill("Private/");
    await f.getByRole("button", { name: "Keep folder" }).click();
    await expect(f.locator("#out")).toContainText("out_of_scope", { timeout: 10_000 });

    // 3. Cut off the hub AND delete Tier-1 readCache so ONLY Tier-2 kept store can answer
    const hub = hubState().origin;
    await page.route(`${hub}/**`, (route) => route.abort("internetdisconnected"));
    await page.evaluate(() => new Promise<void>((res) => {
      const r = indexedDB.deleteDatabase("parachute-reads");
      r.onsuccess = r.onerror = r.onblocked = () => res();
    }));

    // Local plain-word search works offline over kept records
    await f.getByLabel("folder").fill(`${folder}/`);
    await f.getByLabel("term").fill("herbert mind-killer");
    await f.getByRole("button", { name: "Search local" }).click();
    await expect(f.locator("#out")).toContainText(`${folder}/Dune`, { timeout: 15_000 });
    await expect(f.locator("#out")).not.toContainText("Foundation");
    await shot(page, "t679-31-offline-search");

    // Queue a new note offline -> immediately appears in local field-filtered query (read your own writes!)
    await f.getByLabel("newPath").fill(`${folder}/Arrakis Highlight`);
    await f.getByLabel("newBody").fill("Offline highlight on the train.");
    await f.getByRole("button", { name: "Queue note" }).click();
    await expect(f.locator("#out")).toContainText('"waiting":true', { timeout: 15_000 });

    await f.getByRole("button", { name: "Filter field" }).click();
    await expect(f.locator("#out")).toContainText(`${folder}/Arrakis Highlight`, { timeout: 15_000 });
    await expect(f.locator("#out")).toContainText(`${folder}/Dune`, { timeout: 15_000 });
    await expect(f.locator("#out")).not.toContainText("Foundation");

    // 4. Settings → Storage shows the kept folder and "Remove from this device" removes it
    await page.unrouteAll({ behavior: "ignoreErrors" });
    // Settings → Applets: the folder it keeps, with a toggle and its size
    await page.goto("/settings/applets");
    const toggle = page.getByRole("checkbox", { name: `Keep ${folder}/ offline for Kept Probe` });
    await expect(toggle).toBeChecked({ timeout: 20_000 });
    await toggle.scrollIntoViewIfNeeded();
    await shot(page, "t679-32-applet-toggle");
    await page.goto("/settings/storage");
    // the two records, and the one queued offline once it reached the hub
    await expect(page.getByText(new RegExp(`${folder}/ · [23] items · `))).toBeVisible({ timeout: 20_000 });
    await shot(page, "t679-33-storage");
    await page.getByRole("button", { name: `Remove ${folder}/ from this device` }).click();
    await expect(page.getByText(new RegExp(`${folder}/ · `))).toHaveCount(0, { timeout: 15_000 });
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
  }
});
