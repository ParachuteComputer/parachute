// A first run with the four applets a person's own Parachute brings (Rooms, Mail, Journal, Claude accounts, from
// applets/ as scripts/install-applets.ts puts them in), at phone size, approved-code mode (Android): each asks on one
// short card (face.ts), its risky asks in bold words on the face, the exact lines folded under Show details, Allow on
// the first screen. Then the asks again: changed code that asks for nothing new says so; an applet that asks for more
// marks what is new. The servers are fakes (e2e/services/servers.ts); Uni's key is on the device's trusted list.
// SHOTS=<dir>: screenshots of each card and the word counts, for PERMS.md.
import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "./test";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { api, hubState, record, VAULT } from "./hub";
import { installApplet, reviewUpdate, ui } from "./helpers";
import { startHttp, startRelay } from "./services/servers";

test.use({ storageState: "e2e/.signed-in.json" });
const SHOTS = process.env.SHOTS;
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const card = (page: Page) => page.getByRole("region", { name: /is asking for access/ });
const face = (page: Page) => card(page).getByRole("list", { name: "What it would do" });

/** `changed`: allowed before and changed since, it runs as allowed and the new version waits for Review (T-625). */
async function open(page: Page, label: RegExp, changed = false) {
  await page.goto(`/v/${VAULT}?with=vault`);
  await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: label }).click();
  if (changed) await reviewUpdate(page);
  await expect(card(page)).toBeVisible();
}
/** Allow is on the first screen: no scrolling to reach it (the bar at the bottom covers nothing of it). */
async function allowOnFirstScreen(page: Page) {
  const allow = card(page).getByRole("button", { name: /^Allow/ });
  await page.evaluate(() => window.scrollTo(0, 0));
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  const box = (await allow.boundingBox())!;
  const nav = await page.locator("nav.home-bar").boundingBox().catch(() => null);
  expect(box.y + box.height).toBeLessThanOrEqual(nav?.y ?? page.viewportSize()!.height);
  return allow;
}
const stats: Record<string, unknown>[] = [];
async function measure(page: Page, name: string) {
  if (!SHOTS) return;
  const words = async (sel: string) => (await page.locator(sel).evaluateAll((els) => els.map((e) => (e as HTMLElement).innerText).join(" "))).split(/\s+/).filter(Boolean).length;
  stats.push({ card: name, faceWords: await words(".grant-card > :not(.grant-details)"), detailWords: await words(".grant-card .grant-details"), faceLines: await card(page).locator(".grant-face li").count() });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

test("first run: four applets, four short cards; changed code says whether it asks for anything new", async ({ page }) => {
  test.setTimeout(120_000);
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  const relay = await startRelay(); const http = await startHttp();
  const sk = generateSecretKey(); const uni = getPublicKey(generateSecretKey());
  await page.addInitScript(([k, u]) => { if (window !== window.top) return; const w = window as unknown as Record<string, unknown>; w.__parachuteE2EKey = k; w.__parachuteE2EApprovers = [{ name: "Uni", pubkey: u }]; }, [hex(sk), uni] as const);
  const vars = { relay: relay.url, mail: `${http.origin}/mail/`, uni, push: `${http.origin}/push/` };
  const body = `import { Page } from "parachute"; export default function A() { return <Page title="ok"><p>ok</p></Page>; }\n`;
  const mk = async (path: string, fields: Record<string, unknown>) => {
    const r = await record(hubState(), "create", { path, extension: "tsx", tags: ["applet"], body, fields });
    return { id: r.id, remove: async () => { await api(hubState(), "DELETE", `notes/${r.id}`).catch(() => {}); } };
  };
  const made: { id: string; remove: () => Promise<void> }[] = [];
  try {
    made.push(await mk("Applets/Rooms", {
      applet: { contract: 2, id: "rooms", name: "Rooms", glyph: "◈", access: [], reach: ["voice"] },
      app: ["links", "open", "save", "attach", "storage"],
      services: [{ id: "rooms", kind: "nostr-relay", url: vars.relay, publish: [9, 7, 5, 40003, 20002], media: true, private: [{ kind: 30078, d: "read-state:", t: "read-state" }], approvals: { from: [vars.uni] }, notify: { mentions: true, from: [vars.uni], gateway: vars.push } }],
    }));
    made.push(await mk("Applets/Mail", {
      applet: { contract: 2, id: "mail", name: "Mail", glyph: "✉", access: [] },
      app: ["links", "save", "storage"],
      services: [{ id: "mail", kind: "http", url: vars.mail, auth: "nip98", approve: { field: "op", ops: ["send.approve"] } }],
    }));
    made.push(await installApplet("journal"));
    made.push(await mk("Applets/Claude accounts", {
      applet: { contract: 2, id: "accounts", name: "Claude accounts", glyph: "◐", access: [{ vault: "here", allow: [{ path: "System/", verbs: ["read"] }] }] },
    }));
    const relayHost = new URL(relay.url.replace(/^ws/, "http")).host;

    // Rooms: what it does as you, the approvals and the push gateway each on a line of their own, in bold words
    await open(page, /Rooms/);
    await expect(card(page).getByRole("heading")).toHaveText("Allow Rooms?");
    await expect(face(page).getByText(`As you on ${relayHost} on this device`)).toBeVisible();
    await expect(face(page).locator("strong", { hasText: "High risk, with your key:" })).toBeVisible();
    await expect(face(page)).toContainText("from Uni there. Powerful ones ask for your device unlock.");
    await expect(face(page)).toContainText("which gets your public key and where to reach this phone");
    await expect(face(page).locator("strong", { hasText: "Opens web addresses" })).toBeVisible();
    await expect(card(page).getByText("Also: the microphone when you press record, photos and files you pick, saving to Downloads, drafts and unsent files")).toBeVisible();
    // in a browser: said for a browser, after what it does, never as bold as what it does
    await expect(card(page).getByText("Only this version runs, since in a browser an applet could still send what it reads online.")).toBeVisible();
    await expect(card(page)).not.toContainText("Android");
    // the exact lines are there, folded: hidden until Show details
    const exact = card(page).getByText(`With your everyday key: sign in to ${relayHost} on this device as you`);
    await expect(exact).toBeHidden();
    await measure(page, "rooms");
    await card(page).getByRole("button", { name: "Show details" }).click();
    await expect(exact).toBeVisible();
    await expect(card(page).getByText("Keep private notes there (read-state:…), sealed to your key: other apps of yours may share them")).toBeVisible();
    await card(page).getByRole("button", { name: "Hide details" }).click();
    await (await allowOnFirstScreen(page)).click();
    await expect(page.locator("iframe.applet-frame:visible")).toHaveCount(1);

    await open(page, /Mail/);
    await expect(face(page).locator("strong", { hasText: "High risk, with your key:" })).toBeVisible();
    await expect(face(page)).toContainText("signs its send.approve requests to");
    await measure(page, "mail");
    await (await allowOnFirstScreen(page)).click();
    await expect(page.locator("iframe.applet-frame:visible")).toHaveCount(1);

    await open(page, /Journal/);
    await expect(face(page).getByText("Read, add and change notes in Journal/")).toBeVisible();
    await expect(card(page).getByText("Also: opens journal notes you tap, the microphone when you press record")).toBeVisible();
    await measure(page, "journal");
    await (await allowOnFirstScreen(page)).click();
    await expect(page.locator("iframe.applet-frame:visible")).toHaveCount(1);

    await open(page, /Claude accounts/);
    await expect(face(page).getByText("Read notes outside its own folder, in System/")).toBeVisible();
    await measure(page, "accounts");
    await (await allowOnFirstScreen(page)).click();
    await expect(page.locator("iframe.applet-frame:visible")).toHaveCount(1);

    // Journal's code changes, its asks don't: the card says so, and nothing is marked new
    const st = hubState();
    const journal = await api(st, "GET", `notes?id=${made[2].id}`);
    await api(st, "PATCH", `notes/${made[2].id}`, { content: `${journal.content}\n// a new line of code`, if_updated_at: journal.updatedAt });
    await open(page, /Journal/, true);
    await expect(card(page).getByRole("heading")).toHaveText("Journal changed");
    await expect(card(page).getByRole("status")).toHaveText("This applet's code changed since you allowed it. In a browser an applet could send what it reads to the internet, so only code you've approved runs. It asks for no new permissions.");
    await expect(card(page).locator(".grant-new")).toHaveCount(0);
    await expect(page.locator("iframe.applet-frame:visible")).toHaveCount(0);
    await measure(page, "journal-code-changed");
    await (await allowOnFirstScreen(page)).click();
    await expect(page.locator("iframe.applet-frame:visible")).toHaveCount(1);

    // Claude accounts asks for more: the new line is marked, and nothing runs until Allow
    const accounts = await api(st, "GET", `notes?id=${made[3].id}`);
    const applet = { ...accounts.metadata.applet, access: [{ vault: "here", allow: [{ path: "System/", verbs: ["read"] }, { path: "Workers/", verbs: ["read", "update"] }] }] };
    await api(st, "PATCH", `notes/${made[3].id}`, { metadata: { ...accounts.metadata, applet }, if_updated_at: accounts.updatedAt });
    await open(page, /Claude accounts/, true);
    await expect(card(page).getByRole("heading")).toHaveText("Claude accounts asks again");
    await expect(card(page).getByRole("status")).toHaveText("It now asks for something other than what you allowed. What is new is marked New.");
    await expect(face(page).locator(".grant-fresh .grant-row-line")).toHaveText("New Read and change notes in Workers/");
    await expect(face(page).locator(".grant-fresh")).toHaveCount(1);
    await expect(page.locator("iframe.applet-frame:visible")).toHaveCount(0);
    await measure(page, "accounts-asks-more");
    await (await allowOnFirstScreen(page)).click();
    await expect(page.locator("iframe.applet-frame:visible")).toHaveCount(1);
  } finally {
    if (SHOTS) writeFileSync(`${SHOTS}/stats.json`, JSON.stringify(stats, null, 1));
    for (const m of made.reverse()) await m.remove();
    await relay.close(); await http.close();
  }
});
