// What an applet writes for later (T-679 Phase 1, docs/design/OUTBOX.md), against a real hub: `vault.queue` keeps the
// write on the device and the shell's sender takes it to the hub, whatever happens on the way.
//   0. written offline: kept, a quiet line, sent by itself when the device is online again
//   1. the answer to a create is lost (the hub made it, the line dropped): one record, never two
//   2. a change meets a body changed on the hub since it was read: an offline copy beside it, theirs untouched
//   3. the hub refuses one (422): it waits in Needs you while the rest are sent
//   4. the hub itself refuses one for what the sign-in may do (403): that one waits, the rest go; Try again sends it
//   5. the hub refuses the sign-in mid-queue (401, and the refresh too): they wait for sign-in, kept; renewed, they go
// A test applet calls the kit as any applet would; the hub's answers are cut or replaced with page.route.
import { expect, test, type Page, type Route } from "./test";
import { api, hubState, mintToken, record, VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });

/** WALKTHROUGH_DIR: screenshots of the key screens for the walkthrough (WALKTHROUGH.md), else none. */
const WALK = process.env.WALKTHROUGH_DIR;
const shot = async (page: Page, name: string) => { if (WALK) await page.screenshot({ path: `${WALK}/${name}.png` }); };

const PROBE = `import { useState } from "react";
import { Page, vault, useQueued } from "parachute";
export default function OutboxProbe() {
  const [path, setPath] = useState("");
  const [body, setBody] = useState("");
  const [out, setOut] = useState("ready");
  const [rec, setRec] = useState<{ id: string; updatedAt?: string; body_rev?: string } | null>(null);
  const queued = useQueued();
  const say = (p: Promise<unknown>) => p.then((r) => setOut(JSON.stringify(r)), (e) => setOut("error: " + String(e && e.message || e)));
  return <Page title="Outbox probe">
    <input aria-label="path" value={path} onChange={(e) => setPath(e.target.value)} />
    <textarea aria-label="body" value={body} onChange={(e) => setBody(e.target.value)} />
    <button onClick={() => say(vault.queue!({ path, body }))}>Queue new</button>
    <button onClick={() => say(vault.getRecord(path).then((r) => { setRec(r as never); return { id: r && r.id }; }))}>Read</button>
    <button onClick={() => say(vault.queue!({ id: rec!.id, body, if_updated_at: rec!.updatedAt, if_body_rev: rec!.body_rev }))}>Queue change</button>
    <pre id="out">{out}</pre>
    <pre id="queued">{queued.map((q) => q.state).join(",")}</pre>
  </Page>;
}
`;

type Note = { id: string; path: string; content?: string; metadata?: Record<string, unknown> };
const listed = async (prefix: string): Promise<Note[]> => (await api(hubState(), "GET", `notes?path_prefix=${encodeURIComponent(prefix)}&include_content=true&include_metadata=true&limit=100`)) as Note[];
/** A create's call to the hub (the record door, or /api/notes before it). */
const isCreate = (r: { method(): string; url(): string }) => r.method() === "POST" && /\/vault\/[^/]+\/api\/(?:records|notes)$/.test(new URL(r.url()).pathname);

// what each test made in the shared vault goes after it (its folder and its probe applet): later specs read the same
// vault (vault.spec's search for "beans" finds one note, not this spec's Plan and its offline copy)
const folders = new Set<string>(), probes = new Set<string>();
test.afterEach(async () => {
  for (const folder of folders) for (const n of await listed(`${folder}/`).catch(() => [])) await api(hubState(), "DELETE", `notes/${n.id}`).catch(() => {});
  for (const id of probes) await api(hubState(), "DELETE", `notes/${id}`).catch(() => {});
  folders.clear(); probes.clear();
});

async function openProbe(page: Page, folder: string) {
  folders.add(folder);
  const applet = await record(hubState(), "create", {
    path: `Applets/Outbox Probe ${folder}`, extension: "tsx", tags: ["applet"], body: PROBE,
    fields: { needs: 18, applet: { contract: 2, id: `outbox-probe-${folder.toLowerCase()}`, name: "Outbox Probe", access: [{ vault: "here", allow: [{ path: `${folder}/`, verbs: ["read", "create", "update"] }] }] } },
  });
  probes.add(applet.id);
  await page.goto(`/v/${VAULT}/a/${applet.id}`);
  await page.getByRole("button", { name: "Allow" }).click();
  const f = page.frameLocator("iframe.applet-frame:visible");
  await expect(f.locator("#out")).toHaveText("ready", { timeout: 30_000 });
  const queueNew = async (path: string, body: string) => {
    await f.getByLabel("path").fill(path);
    await f.getByLabel("body").fill(body);
    await f.getByRole("button", { name: "Queue new" }).click();
    await expect(f.locator("#out")).toContainText('"waiting":true');
    return JSON.parse((await f.locator("#out").textContent())!) as { id: string; path: string };
  };
  return { applet, f, queueNew };
}

test("written offline: kept, said quietly, and sent by itself when the device is back online", async ({ page }) => {
  test.setTimeout(120_000);
  const folder = `OutboxOffline${Date.now().toString(36)}`;
  const { f, queueNew } = await openProbe(page, folder);
  await page.context().setOffline(true);
  await queueNew(`${folder}/Train`, "Written in the tunnel.");
  await queueNew(`${folder}/Train later`, "And out the other side.");
  const line = page.getByRole("button", { name: "2 waiting to send" });
  await expect(line).toBeVisible({ timeout: 15_000 });
  await shot(page, "t679-10-waiting-line");
  await line.click();
  const sheet = page.getByRole("dialog", { name: "Waiting to send" });
  await expect(sheet.getByText("Kept on this device. It goes to your vault when it can be reached.")).toBeVisible();
  await expect(sheet.getByText("Train later", { exact: true })).toBeVisible();
  await shot(page, "t679-11-waiting-sheet");
  await sheet.getByRole("button", { name: "Close" }).click();
  expect(await listed(`${folder}/`)).toHaveLength(0);
  // back online: the browser says so, and the sender goes (no clock)
  await page.context().setOffline(false);
  await expect(f.locator("#queued")).toHaveText("done,done", { timeout: 30_000 });
  await expect(line).toHaveCount(0);
  expect((await listed(`${folder}/`)).map((n) => n.content).sort()).toEqual(["And out the other side.", "Written in the tunnel."]);
});

test("a create whose answer is lost on the way back is one record, not two", async ({ page }) => {
  test.setTimeout(120_000);
  const folder = `OutboxLost${Date.now().toString(36)}`;
  const { f, queueNew } = await openProbe(page, folder);
  // the hub makes the record, then the line drops before the app hears
  let cut = 0;
  await page.route("**/vault/**", async (route: Route) => {
    if (cut === 0 && isCreate(route.request())) { cut++; await route.fetch(); await route.abort("connectionreset"); return; }
    await route.fallback();
  });
  const made = await queueNew(`${folder}/Walk`, "A walk by the river.");
  expect(made.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  // the applet reads its own record back at once, before the hub has answered
  await f.getByLabel("path").fill(made.id);
  await f.getByRole("button", { name: "Read" }).click();
  await expect(f.locator("#out")).toContainText(made.id);
  // the sender tries again (2 s on): it finds the record and makes no second
  await expect(f.locator("#queued")).toHaveText("done", { timeout: 30_000 });
  expect(cut).toBe(1);
  const there = await listed(`${folder}/`);
  expect(there.filter((n) => n.content === "A walk by the river.")).toHaveLength(1);
  await expect(page.getByRole("complementary", { name: "Waiting to send" })).toHaveCount(0);
});

test("a change that meets a body changed on the hub since it was read: an offline copy beside it, theirs untouched", async ({ page }) => {
  test.setTimeout(120_000);
  const folder = `OutboxCopy${Date.now().toString(36)}`;
  const theirs = await api(hubState(), "POST", "notes", { path: `${folder}/Plan`, content: "Beans first." }) as Note;
  const { f } = await openProbe(page, folder);
  await f.getByLabel("path").fill(`${folder}/Plan`);
  await f.getByRole("button", { name: "Read" }).click();
  await expect(f.locator("#out")).toContainText(theirs.id);
  // someone else changes its words after this device read them
  await api(hubState(), "PATCH", `notes/${theirs.id}`, { content: "Squash first, then beans.", force: true });
  await f.getByLabel("body").fill("Beans first, then the peas.");
  await f.getByRole("button", { name: "Queue change" }).click();
  await expect(f.locator("#queued")).toHaveText("conflict", { timeout: 30_000 });
  const there = await listed(`${folder}/`);
  expect(there.find((n) => n.id === theirs.id)?.content).toBe("Squash first, then beans.");
  const copy = there.find((n) => /^.+\/Plan \(offline copy \d\d-\d\d \d\d-\d\d\)$/.test(n.path));
  expect(copy?.content).toBe("Beans first, then the peas.");
  expect(copy?.metadata?.offline_copy_of).toBe(theirs.id);
  // the person is told, quietly, and can open both
  await page.getByRole("button", { name: "1 needs you" }).click();
  const sheet = page.getByRole("dialog", { name: "Waiting to send" });
  await expect(sheet.getByText("It changed elsewhere while you were offline. Your version is saved beside it.")).toBeVisible();
  await expect(sheet.getByRole("link", { name: "Open your copy" })).toBeVisible();
  await shot(page, "t679-12-conflict-copy");
  await sheet.getByRole("button", { name: "Done" }).click();
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("button", { name: /needs you/ })).toHaveCount(0);
});

test("a write the hub refuses (422) waits in Needs you while the rest are sent", async ({ page }) => {
  test.setTimeout(120_000);
  const folder = `OutboxRefused${Date.now().toString(36)}`;
  const { f, queueNew } = await openProbe(page, folder);
  await page.route("**/vault/**", async (route: Route) => {
    if (isCreate(route.request()) && (route.request().postData() ?? "").includes("Not this one.")) {
      await route.fulfill({ status: 422, contentType: "application/json", body: JSON.stringify({ error: "invalid", message: "that field isn't one this vault takes" }) });
      return;
    }
    await route.fallback();
  });
  await queueNew(`${folder}/Refused`, "Not this one.");
  await queueNew(`${folder}/Fine`, "This one.");
  await expect(f.locator("#queued")).toHaveText(/^(rejected,done|done,rejected)$/, { timeout: 30_000 });
  const there = await listed(`${folder}/`);
  expect(there.map((n) => n.content)).toEqual(["This one."]);
  await page.getByRole("button", { name: "1 needs you" }).click();
  const sheet = page.getByRole("dialog", { name: "Waiting to send" });
  await expect(sheet.getByText("Your vault refused it: that field isn't one this vault takes.")).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Save as plain note" })).toBeVisible();
  await shot(page, "t679-13-refused");
  // Discard asks first, then it goes from this device
  await sheet.getByRole("button", { name: "Discard" }).click();
  await sheet.getByRole("button", { name: "Discard" }).click();
  await expect(sheet.getByText("Nothing waits: everything you wrote has reached your vaults.")).toBeVisible();
});

test("a write the hub itself doesn't allow (403) waits alone, never asked again by itself; Try again sends it once it is allowed", async ({ page }) => {
  test.setTimeout(120_000);
  const folder = `OutboxForbidden${Date.now().toString(36)}`;
  const { f, queueNew } = await openProbe(page, folder);
  // this one reaches the hub under a key that only reads: the 403 is the hub's own
  const reads = mintToken(`vault:${VAULT}:read`);
  let allowed = false, asked = 0;
  const statuses: number[] = [];
  await page.route("**/vault/**", async (route: Route) => {
    const r = route.request();
    if (!allowed && isCreate(r) && (r.postData() ?? "").includes("Not allowed yet.")) {
      asked++;
      const answer = await route.fetch({ headers: { ...r.headers(), authorization: `Bearer ${reads}` } });
      statuses.push(answer.status());
      await route.fulfill({ response: answer });
      return;
    }
    await route.fallback();
  });
  await queueNew(`${folder}/Plan`, "Not allowed yet.");
  await queueNew(`${folder}/Fine`, "This one.");
  await expect(f.locator("#queued")).toHaveText("needs-sign-in,done", { timeout: 30_000 });
  // what is written after it goes too, and it isn't asked again
  await queueNew(`${folder}/Later`, "And this one.");
  await expect(f.locator("#queued")).toHaveText("needs-sign-in,done,done", { timeout: 30_000 });
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForTimeout(3000);
  expect({ asked, statuses }).toEqual({ asked: 1, statuses: [403] });
  expect((await listed(`${folder}/`)).map((n) => n.content).sort()).toEqual(["And this one.", "This one."]);
  await page.getByRole("button", { name: "1 needs you" }).click();
  const sheet = page.getByRole("dialog", { name: "Waiting to send" });
  await expect(sheet.getByText("This device may only read this vault now: sign in again with write to send it.")).toBeVisible();
  for (const name of [`Sign in to ${VAULT}`, "Try again", "Save as file", "Discard"]) await expect(sheet.getByRole("button", { name })).toBeVisible();
  await shot(page, "t679-15-not-allowed");
  // still refused: it comes back, its words kept
  await sheet.getByRole("button", { name: "Try again" }).click();
  await expect.poll(() => asked).toBe(2);
  await expect(sheet.getByRole("button", { name: "Try again" })).toBeVisible();
  // allowed now
  allowed = true;
  await sheet.getByRole("button", { name: "Try again" }).click();
  await expect(sheet.getByText("Nothing waits: everything you wrote has reached your vaults.")).toBeVisible({ timeout: 30_000 });
  await shot(page, "t679-16-sent");
  expect((await listed(`${folder}/`)).map((n) => n.content).sort()).toEqual(["And this one.", "Not allowed yet.", "This one."]);
});

test("the hub refuses the sign-in mid-queue: kept, waiting for sign-in; renewed, they go", async ({ page }) => {
  test.setTimeout(120_000);
  const folder = `OutboxSignIn${Date.now().toString(36)}`;
  const { f, queueNew } = await openProbe(page, folder);
  // every write refused as a dead token, and the refresh too
  let refused = true;
  await page.route("**/*", async (route: Route) => {
    const r = route.request(), u = new URL(r.url());
    if (refused && isCreate(r)) { await route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: "unauthorized" }) }); return; }
    if (refused && u.pathname === "/oauth/token") { await route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "invalid_grant" }) }); return; }
    await route.fallback();
  });
  await queueNew(`${folder}/One`, "First thought.");
  await queueNew(`${folder}/Two`, "Second thought.");
  await expect(f.locator("#queued")).toHaveText("needs-sign-in,needs-sign-in", { timeout: 30_000 });
  await expect(page.getByRole("button", { name: "2 need you" })).toBeVisible();
  await page.getByRole("button", { name: "2 need you" }).click();
  const sheet = page.getByRole("dialog", { name: "Waiting to send" });
  await expect(sheet.getByRole("button", { name: `Sign in to ${VAULT}` }).first()).toBeVisible();
  await shot(page, "t679-14-needs-sign-in");
  await sheet.getByRole("button", { name: "Close" }).click();
  expect(await listed(`${folder}/`)).toHaveLength(0);
  // the sign-in renewed: the next read the hub refuses is refreshed, and a fresh token is the sign-in back
  refused = false;
  let once = true;
  await page.route("**/vault/**", async (route: Route) => {
    if (once && route.request().method() === "GET") { once = false; await route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: "unauthorized" }) }); return; }
    await route.fallback();
  });
  await f.getByLabel("path").fill(`${folder}/Nothing`);
  await f.getByRole("button", { name: "Read" }).click();
  await expect(f.locator("#queued")).toHaveText("done,done", { timeout: 30_000 });
  expect((await listed(`${folder}/`)).map((n) => n.content).sort()).toEqual(["First thought.", "Second thought."]);
});

/** Two lines stacked above the bar: the outbox's whole line over the other's, the two and the bar never overlapping. */
async function stacked(page: Page, below: string) {
  const top = page.getByLabel("Waiting to send"), under = page.getByLabel(below);
  await expect(top.getByRole("button", { name: "1 needs you" })).toBeVisible();
  await expect(under).toBeVisible();
  const [a, b] = [(await top.boundingBox())!, (await under.boundingBox())!];
  expect(Math.round(a.height)).toBe(44);
  expect(Math.round(b.height)).toBe(44);
  expect(Math.abs(a.y + a.height - b.y)).toBeLessThanOrEqual(1);
  // the room the foot keeps is both lines', so nothing on the screen is under either
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--update-h").trim())).toBe("88px");
}

test("what needs the person stays in sight above a look's preview and a frame's preview (T-679 P0-5, T-1256)", async ({ page }) => {
  test.setTimeout(120_000);
  const folder = `OutboxStacked${Date.now().toString(36)}`;
  const { queueNew } = await openProbe(page, folder);
  await page.route("**/vault/**", async (route: Route) => {
    if (isCreate(route.request())) { await route.fulfill({ status: 422, contentType: "application/json", body: JSON.stringify({ error: "refused", message: "Refused for the test" }) }); return; }
    await route.fallback();
  });
  await queueNew(`${folder}/Refused`, "Kept on this device.");
  await expect(page.getByRole("button", { name: "1 needs you" })).toBeVisible({ timeout: 30_000 });

  await page.goto("/settings/look");
  await page.getByRole("group", { name: "Bundled looks" }).getByRole("button", { name: /^Studio\b/ }).click();
  await stacked(page, "Look preview");
  await shot(page, "t1256-outbox-above-look-preview");
  await page.getByLabel("Look preview").getByRole("button", { name: "Done" }).click();
  await expect(page.getByLabel("Look preview")).toHaveCount(0);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--update-h").trim())).toBe("44px");

  // a frame's preview draws its own line (FrameArea.tsx), offered only where frames run sealed (as in frame.spec.ts)
  const frame = await record(hubState(), "create", { path: "Parachute/Frame", extension: "tsx", tags: ["parachute-frame"], body: "export default function Draft() { return <main><h1>Draft preview</h1></main>; }" });
  probes.add(frame.id);
  await page.evaluate(() => { const k = "parachute.applets.selftest.v1"; localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k)!), mode: "sealed" })); });
  await page.goto("/applets");
  await page.getByRole("button", { name: "Preview it first" }).click();
  await stacked(page, "Frame preview");
  await shot(page, "t1256-outbox-above-frame-preview");
  // the keyboard up: the preview's line alone, as before
  await page.evaluate(() => document.documentElement.classList.add("keyboard-up"));
  await expect(page.getByLabel("Waiting to send")).toBeHidden();
  expect(Math.round((await page.getByLabel("Frame preview").boundingBox())!.height)).toBe(44);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--update-h").trim())).toBe("44px");
});
