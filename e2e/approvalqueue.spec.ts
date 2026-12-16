// The card queue and "Approve all" on Parachute's approval sheet (T-765 Phase 1, docs/design/KEYRING.md "Approving
// inside an applet"), in the web build against the fake relay (e2e/services/servers.ts): Uni's cards sit in a room, the
// small rooms applet (e2e/fixtures/approvals-probe.tsx) hands each to the shell (`services.card`), and approving one
// shows the rest. Approve all answers the routine ones under one unlock; the powerful one is never in it and goes by
// itself, with its own unlock, a moment later. The native side is the test signer (src/services/e2eNative.ts), which
// mirrors cards.rs; Rust's own checks are cargo's (approvals/tests.rs `approve_all_…`).
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "./test";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { api, hubState, record, VAULT } from "./hub";
import { ui } from "./helpers";
import { startRelay } from "./services/servers";
import { makeCard, openAnswer, sealPub } from "../src/services/e2eCards";

test.use({ storageState: "e2e/.signed-in.json" });

const PROBE = readFileSync(new URL("./fixtures/approvals-probe.tsx", import.meta.url), "utf8");
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const frame = (page: Page) => page.frameLocator("iframe.applet-frame:visible");
const unlocks = (page: Page) => page.evaluate(() => (window as unknown as { __parachuteE2EUnlocks?: string[] }).__parachuteE2EUnlocks ?? []);

test("approving one of Uni's cards shows the others: Approve all takes the routine ones under one unlock, the powerful one goes by itself", async ({ page }) => {
  test.setTimeout(120_000);
  const relay = await startRelay();
  const aliceSk = generateSecretKey();
  const uniSk = generateSecretKey();
  const stamp = Date.now().toString(36);
  const room = crypto.randomUUID();
  // the room, and Uni's four cards in it: three routine, one powerful
  relay.events.push(finalizeEvent({ kind: 39000, created_at: Math.floor(Date.now() / 1000), tags: [["d", room], ["name", `Ops ${stamp}`]], content: "" }, generateSecretKey()));
  const make = (credential: string, scope: string, cls: "routine" | "powerful") => makeCard({ uni: uniSk, sealPubHex: sealPub(aliceSk), room, credential, action: `job.${credential.split("-")[0]}`, scope: `${scope} ${stamp}`, payload: { v: 1 }, class: cls, ttl_s: 600 });
  const cards = [make("mail-test", "Read the test inbox", "routine"), make("pages-deploy", "Deploy the site", "routine"), make("cloudflare-dns", "Change one DNS record", "powerful"), make("r2-read", "Read the backups", "routine")];
  for (const c of cards) relay.events.push(c.event as never);

  await page.addInitScript(([k, u]) => {
    if (window !== window.top) return;
    Object.assign(window, { __parachuteE2EKey: k, __parachuteE2EApprovers: [{ name: "Uni", pubkey: u }], __parachuteE2EUnlock: "pass" });
  }, [hex(aliceSk), getPublicKey(uniSk)] as const);
  const r = await record(hubState(), "create", {
    path: `Applets/Queue rooms ${stamp}`, extension: "tsx", tags: ["applet"], body: PROBE,
    fields: { applet: { contract: 2, id: "rooms", name: "Rooms", glyph: "◈", access: [] }, services: [{ id: "rooms", kind: "nostr-relay", url: relay.url, publish: [9], approvals: { from: [getPublicKey(uniSk)] } }] },
  });
  try {
    await page.goto(`/v/${VAULT}?with=vault`);
    await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Rooms/ }).last().click();
    await page.getByRole("button", { name: "Allow" }).click();
    const app = frame(page);
    await app.getByRole("region", { name: "Your rooms" }).getByRole("button", { name: `Ops ${stamp}` }).click({ timeout: 30_000 });
    const log = app.getByRole("log");
    const cardOf = (text: string) => log.getByRole("group", { name: "Uni asks to use a credential" }).filter({ hasText: `${text} ${stamp}` });
    for (const t of ["Read the test inbox", "Deploy the site", "Change one DNS record", "Read the backups"]) await expect(cardOf(t)).toBeVisible({ timeout: 20_000 });

    // a tap on one routine card: Parachute's sheet, over the whole app, with the other open cards (1 of 4) and Approve all
    // for the three routine ones, each in Rust's words; nothing is unlocked yet
    await cardOf("Read the test inbox").getByRole("button", { name: "Approve", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "Rooms asks" });
    await expect(sheet).toContainText("1 of 4");
    await expect(sheet).toContainText(`Uni: mail-test · job.mail, 10 min, 1 use. Read the test inbox ${stamp}.`);
    await expect(sheet).toContainText("Approve all 3 takes this one and these 2 routine requests, with one unlock:");
    await expect(sheet.getByRole("listitem")).toHaveCount(2);
    await expect(sheet.getByRole("listitem").filter({ hasText: `Deploy the site ${stamp}` })).toHaveCount(1);
    await expect(sheet.getByRole("listitem").filter({ hasText: `Read the backups ${stamp}` })).toHaveCount(1);
    await expect(sheet).not.toContainText("cloudflare-dns");
    await expect(sheet.getByRole("button", { name: "Cancel" })).toBeFocused();
    const all = sheet.getByRole("button", { name: "Approve all 3" });
    // held for its 0.7 s, then it counts
    await expect(all).toHaveAttribute("aria-disabled", "false");
    // the scrim covers the app's own bar too: what is at the foot of the screen is the scrim, not the bar
    expect(await page.evaluate(() => !!document.elementFromPoint(innerWidth / 2, innerHeight - 4)?.closest(".approval-scrim"))).toBe(true);
    // the walkthrough's picture of the queue: the real build, its own fonts
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/02-queue-approve-all.png` });
    expect(await unlocks(page)).toEqual([]);

    await all.click();
    await expect(sheet).toBeHidden();
    for (const t of ["Read the test inbox", "Deploy the site", "Read the backups"]) await expect(cardOf(t)).toContainText("Approved · open until", { timeout: 20_000 });
    // one unlock for the three, and the powerful card untouched
    const asked = await unlocks(page);
    expect(asked).toHaveLength(1);
    for (const c of ["routine mail-test", "routine pages-deploy", "routine r2-read"]) expect(asked[0]).toContain(c);
    expect(asked[0]).not.toContain("cloudflare-dns");
    await expect(cardOf("Change one DNS record").getByRole("button", { name: "Approve", exact: true })).toBeVisible();
    // Uni has the three answers, each opened as Uni opens it
    await expect.poll(() => relay.events.filter((e) => e.kind === 1059).length, { timeout: 15_000 }).toBe(3);
    const wraps = relay.events.filter((e) => e.kind === 1059);
    for (const c of [cards[0], cards[1], cards[3]]) {
      const got = wraps.flatMap((w) => { try { return [openAnswer(w as never, c.rsk, getPublicKey(aliceSk), { id: c.event.id, rid: c.fields.rid, requestDigest: c.requestDigest })]; } catch { return []; } });
      expect(got, c.fields.credential).toMatchObject([{ decision: "approve", dek: c.dek }]);
    }

    // the powerful card at once, inside that press's 5 seconds: no wait; one more press on the sheet (no queue left),
    // then its own unlock
    await cardOf("Change one DNS record").getByRole("button", { name: "Approve", exact: true }).click();
    await expect(sheet).toContainText("Approve a powerful credential");
    await expect(sheet).not.toContainText("1 of");
    await expect(sheet.getByRole("button", { name: /Approve all/ })).toHaveCount(0);
    const one = sheet.getByRole("button", { name: "Approve", exact: true });
    await expect(one).toHaveAttribute("aria-disabled", "false");
    await one.click();
    await expect(cardOf("Change one DNS record")).toContainText("Approved · open until", { timeout: 20_000 });
    expect((await unlocks(page)).slice(1)).toEqual(["powerful cloudflare-dns"]);
  } finally {
    await api(hubState(), "DELETE", `notes/${r.id}`).catch(() => {});
    await relay.close();
  }
});

// Confirm with the Parachute PIN (T-765 Phase 2): the same queue, every approval confirmed with the PIN on Parachute's
// own sheet, and the device unlock never asked (the test's unlock would refuse every time).
test("with Confirm with the Parachute PIN, a card, Approve all and a powerful card each ask the PIN, never the device unlock", async ({ page }) => {
  test.setTimeout(120_000);
  const relay = await startRelay();
  const aliceSk = generateSecretKey();
  const uniSk = generateSecretKey();
  const stamp = Date.now().toString(36);
  const room = crypto.randomUUID();
  relay.events.push(finalizeEvent({ kind: 39000, created_at: Math.floor(Date.now() / 1000), tags: [["d", room], ["name", `Ops ${stamp}`]], content: "" }, generateSecretKey()));
  const make = (credential: string, scope: string, cls: "routine" | "powerful") => makeCard({ uni: uniSk, sealPubHex: sealPub(aliceSk), room, credential, action: `job.${credential.split("-")[0]}`, scope: `${scope} ${stamp}`, payload: { v: 1 }, class: cls, ttl_s: 600 });
  const cards = [make("mail-test", "Read the test inbox", "routine"), make("pages-deploy", "Deploy the site", "routine"), make("cloudflare-dns", "Change one DNS record", "powerful")];
  for (const c of cards) relay.events.push(c.event as never);

  await page.addInitScript(([k, u]) => {
    if (window !== window.top) return;
    // this device keeps a PIN and confirms with it (pin.rs; e2eNative keeps both for the tab)
    if (!sessionStorage.getItem("parachute.e2e.levels")) sessionStorage.setItem("parachute.e2e.levels", JSON.stringify({ levels: { approvals: "unlock", code: "unlock", join: "passcode", idle: 0 }, since: 0, passcode: "135790", confirm: "pin", last: Date.now(), locked: false }));
    Object.assign(window, { __parachuteE2EKey: k, __parachuteE2EApprovers: [{ name: "Uni", pubkey: u }], __parachuteE2EUnlock: "cancel" });
  }, [hex(aliceSk), getPublicKey(uniSk)] as const);
  const r = await record(hubState(), "create", {
    path: `Applets/PIN rooms ${stamp}`, extension: "tsx", tags: ["applet"], body: PROBE,
    fields: { applet: { contract: 2, id: "rooms", name: "Rooms", glyph: "◈", access: [] }, services: [{ id: "rooms", kind: "nostr-relay", url: relay.url, publish: [9], approvals: { from: [getPublicKey(uniSk)] } }] },
  });
  const pinSheet = page.getByRole("dialog", { name: "Your Parachute PIN" });
  const typePin = async (pin: string) => { await pinSheet.locator("input").fill(pin); await pinSheet.getByRole("button", { name: "Continue" }).click(); };
  try {
    await page.goto(`/v/${VAULT}?with=vault`);
    await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /PIN rooms|Rooms/ }).last().click();
    // approving its code asks the PIN on the card itself
    await page.getByLabel("Your Parachute PIN", { exact: true }).fill("135790");
    await page.getByRole("button", { name: "Allow" }).click();
    const app = frame(page);
    await app.getByRole("region", { name: "Your rooms" }).getByRole("button", { name: `Ops ${stamp}` }).click({ timeout: 30_000 });
    const log = app.getByRole("log");
    const cardOf = (text: string) => log.getByRole("group", { name: "Uni asks to use a credential" }).filter({ hasText: `${text} ${stamp}` });
    for (const t of ["Read the test inbox", "Deploy the site", "Change one DNS record"]) await expect(cardOf(t)).toBeVisible({ timeout: 20_000 });

    // a routine card: the sheet with Approve all, which says the PIN follows, once
    await cardOf("Read the test inbox").getByRole("button", { name: "Approve", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "Rooms asks" });
    await expect(sheet).toContainText("Approve all 2 takes this one and this routine request, with your PIN once:");
    const all = sheet.getByRole("button", { name: "Approve all 2" });
    await expect(all).toHaveAttribute("aria-disabled", "false");
    await all.click();
    // the PIN, on Parachute's own sheet: a wrong one asks again in Rust's words, the right one answers both
    await expect(pinSheet).toContainText("Approve 2 of your agent's cards");
    await expect(pinSheet).toContainText("Your PIN");
    await expect(pinSheet).not.toContainText("unlock");
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/03-approval-asks-pin.png`, animations: "disabled" });
    await typePin("000000");
    await expect(pinSheet.getByRole("alert")).toHaveText("That PIN isn't it.");
    await typePin("135790");
    for (const t of ["Read the test inbox", "Deploy the site"]) await expect(cardOf(t)).toContainText("Approved · open until", { timeout: 20_000 });

    // the powerful card by itself: the press, then the PIN again (no grace with the PIN)
    await cardOf("Change one DNS record").getByRole("button", { name: "Approve", exact: true }).click();
    const one = sheet.getByRole("button", { name: "Approve", exact: true });
    await expect(one).toHaveAttribute("aria-disabled", "false");
    await one.click();
    await expect(pinSheet).toContainText("Approve your agent's card");
    await typePin("135790");
    await expect(cardOf("Change one DNS record")).toContainText("Approved · open until", { timeout: 20_000 });
    await expect.poll(() => relay.events.filter((e) => e.kind === 1059).length, { timeout: 15_000 }).toBe(3);
    // and the device unlock was never asked
    expect(await unlocks(page)).toEqual([]);
  } finally {
    await api(hubState(), "DELETE", `notes/${r.id}`).catch(() => {});
    await relay.close();
  }
});
