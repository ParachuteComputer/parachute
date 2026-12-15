// Approvals inside an applet (docs/design/KEYRING.md), against our real Buzz relay: a synthetic Uni posts a powerful
// sealed card and a secret request; alice answers both from a small room applet
// (e2e/fixtures/approvals-probe.tsx). The answer is opened and checked the way
// Uni checks it (e2eCards.openAnswer: the seal is alice's, rumor 46042 naming the card, rid and digest). The web build
// has no Rust: its test signer stands in for the native side (e2eNative.ts), with the device's trusted list and the
// unlock set by the test. The native side's own checks are cargo's (src-tauri/src/approvals), and the emulator's.
// Services workflow only: BUZZ_RELAY and BUZZ_KEYS (owner.hex, alice.hex, bob.hex).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "./test";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import * as nip44 from "nostr-tools/nip44";
import * as nip19 from "nostr-tools/nip19";
import { api, hubState, record, VAULT } from "./hub";
import { ui } from "./helpers";
import { person } from "./services/client";
import { makeCard, openAnswer, sealPub } from "../src/services/e2eCards";

const PROBE = readFileSync(new URL("./fixtures/approvals-probe.tsx", import.meta.url), "utf8");
async function installProbe(opts: { relay: string; uni: string; withApprovals?: boolean; path?: string }) {
  const svc: Record<string, unknown> = { id: "rooms", kind: "nostr-relay", url: opts.relay, publish: [9] };
  if (opts.withApprovals !== false) svc.approvals = { from: [opts.uni] };
  const r = await record(hubState(), "create", {
    path: opts.path ?? "Applets/Rooms", extension: "tsx", tags: ["applet"], body: PROBE,
    fields: { applet: { contract: 2, id: "rooms", name: "Rooms", glyph: "◈", access: [] }, services: [svc] },
  });
  return { id: r.id, remove: async () => { await api(hubState(), "DELETE", `notes/${r.id}`).catch(() => {}); } };
}

const RELAY = process.env.BUZZ_RELAY;
const KEYS = process.env.BUZZ_KEYS ?? "";
test.skip(!RELAY || !KEYS, "needs our Buzz relay (BUZZ_RELAY, BUZZ_KEYS): e2e/services/README.md");
test.use({ storageState: "e2e/.signed-in.json" });

const secret = (n: string) => readFileSync(join(KEYS, `${n}.hex`), "utf8").trim();
const bytes = (h: string) => Uint8Array.from(Buffer.from(h, "hex"));
const frame = (page: Page) => page.frameLocator("iframe.applet-frame:visible");
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

test("the rooms applet approves Uni's powerful card behind the unlock, gives a secret on the shell's sheet, and refuses a card from another key", async ({ page }) => {
  test.setTimeout(180_000);
  const aliceSk = bytes(secret("alice"));
  const alice = getPublicKey(aliceSk);
  const uniSk = generateSecretKey();
  const stamp = Date.now().toString(36);
  const owner = await person(RELAY!, secret("owner"));
  const room = crypto.randomUUID();
  const bobKey = secret("bob");
  const bob = await person(RELAY!, bobKey);
  for (const p of [alice, getPublicKey(uniSk), bob.pubkey]) await owner.publish({ kind: 9030, tags: [["p", p]] });
  expect((await owner.publish({ kind: 9007, tags: [["h", room], ["name", `Ops ${stamp}`], ["visibility", "private"], ["channel_type", "stream"]] })).ok).toBe(true);
  for (const p of [alice, getPublicKey(uniSk), bob.pubkey]) expect((await owner.publish({ kind: 9000, tags: [["h", room], ["p", p]] })).ok).toBe(true);
  owner.close();
  const uni = await person(RELAY!, hex(uniSk));

  // Uni's powerful card, sealed to alice's sealing key (her approval key is her everyday key here), and a secret request
  // a broker-worded scope (as uni-ops words a Cloudflare card): the key's true reach first, then a read key, then Uni's words
  const card = makeCard({ uni: uniSk, sealPubHex: sealPub(aliceSk), room, credential: "cloudflare-dns", action: "job.cloudflare", scope: `🔴 All of example.org · 10 min\nCan: change DNS records.\nRead key: the zone's names.\nUni says: Change one DNS record ${stamp}`, payload: { v: 1, zone: "example.org" }, class: "powerful", ttl_s: 600 });
  expect((await uni.send(card.event)).ok).toBe(true);
  // two more of Uni's, routine: answered back to back, inside one tap's few seconds (T-765)
  const second = makeCard({ uni: uniSk, sealPubHex: sealPub(aliceSk), room, credential: "mail-test", action: "job.mail", scope: `Read the test inbox ${stamp}`, payload: { v: 1 }, class: "routine", ttl_s: 600 });
  expect((await uni.send(second.event)).ok).toBe(true);
  const third = makeCard({ uni: uniSk, sealPubHex: sealPub(aliceSk), room, credential: "stripe-test", action: "job.stripe", scope: `Mint a test key ${stamp}`, payload: { v: 1 }, class: "routine", ttl_s: 600 });
  expect((await uni.send(third.event)).ok).toBe(true);
  // the same card's fields, but posted by bob: not from a key this device trusts
  const forged = makeCard({ uni: bytes(bobKey), sealPubHex: sealPub(aliceSk), room, credential: "forged-cred", action: "job.x", scope: "Not from Uni", payload: {}, class: "routine", ttl_s: 60 });
  expect((await bob.send(forged.event)).ok).toBe(true);
  const rsk = generateSecretKey();
  const rid = hex(generateSecretKey()).slice(0, 32);
  const req = { v: 1, rid, name: "garden-api", label: `The garden API token ${stamp}`, purpose: "To read the soil sensors", store: "Uni's secret folder", keep_days: 30, expires: Math.floor(Date.now() / 1000) + 3600, rpk: getPublicKey(rsk) };
  const asked = await uni.publish({ kind: 9, content: `I need the garden API token.\n\n\`\`\`uni-secret-request\n${JSON.stringify(req)}\n\`\`\``, tags: [["h", room], ["p", alice]] });
  expect(asked.ok).toBe(true);

  await page.addInitScript(([k, u]) => {
    if (window !== window.top) return;
    const w = window as unknown as Record<string, unknown>;
    w.__parachuteE2EKey = k;
    // the device's trusted list, as Settings keeps it; the unlock fails until the test says it passes
    w.__parachuteE2EApprovers = [{ name: "Uni", pubkey: u }];
    w.__parachuteE2EUnlock = "fail";
  }, [secret("alice"), getPublicKey(uniSk)] as const);
  const made = await installProbe({ relay: RELAY!, uni: getPublicKey(uniSk) });
  try {
    await page.goto(`/v/${VAULT}?with=vault`);
    await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Rooms/ }).click();
    const grant = page.getByRole("region", { name: /asking for access/ });
    await expect(grant).toContainText("High risk. With your key: answer approval cards and secret requests there from Uni. Powerful ones ask for your device unlock");
    await expect(grant).toContainText("With your everyday key: post as you in your rooms there");
    await page.getByRole("button", { name: "Allow" }).click();
    const app = frame(page);
    await app.getByRole("region", { name: "Your rooms" }).getByRole("button", { name: new RegExp(`Ops ${stamp}`) }).click({ timeout: 30_000 });
    const log = app.getByRole("log");

    // the forged card shows no buttons
    await expect(log.getByRole("group", { name: "Uni's card" }).filter({ hasText: "Not signed by Uni." })).toBeVisible({ timeout: 20_000 });

    // the powerful card: a tap asks for the unlock; a failed unlock sends nothing
    const sealed = log.getByRole("group", { name: "Uni asks to use a credential" }).filter({ hasText: `Change one DNS record ${stamp}` });
    await expect(sealed).toContainText(`Change one DNS record ${stamp}`);
    // it leads with the key's true reach (once), Uni's words under it (never as the lead), the read key once, the
    // credential once (counted in the text as written, whatever the styles), and the job id under Details
    await expect(sealed.locator(".what").first()).toHaveText("🔴 All of example.org · 10 min");
    await expect(sealed.locator(".what")).not.toContainText("Uni says:");
    const text = (await sealed.evaluate((n) => n.textContent)) ?? "";
    for (const once of ["All of example.org", "Read key: the zone's names.", "cloudflare-dns"]) expect(text.split(once).length - 1, once).toBe(1);
    await expect(sealed).toContainText(`Uni says: Change one DNS record ${stamp}`);
    const ids = sealed.getByText(/^Job [0-9a-f]{4} [0-9a-f]{4}$/);
    await expect(ids).toBeHidden();
    // the action stays on the card's face, beside the credential
    await expect(sealed.getByText(/^cloudflare-dns · job\.cloudflare, 10 min, once · asked/)).toBeVisible();
    await sealed.getByText("Details", { exact: true }).click();
    await expect(ids).toBeVisible();
    // Approve is a plain tap (no hold since 12-01): the device unlock that follows confirms it, outside the frame
    const approve = sealed.getByRole("button", { name: "Approve", exact: true });
    await approve.click();
    await expect(sealed.getByRole("alert")).toContainText(/unlock was cancelled or failed/);
    expect(await page.evaluate(() => (window as unknown as { __parachuteE2EUnlocks: string[] }).__parachuteE2EUnlocks)).toEqual(["powerful cloudflare-dns"]);
    // tapped again at once, just after that cancelled unlock: nothing asks again for the tap's few seconds, and the card
    // says so in the shell's words (no sheet, no unlock)
    await approve.click();
    await expect(sealed.getByRole("alert")).toContainText("Tap again in a moment: one tap pays for one approval.");
    expect(await page.evaluate(() => (window as unknown as { __parachuteE2EUnlocks: string[] }).__parachuteE2EUnlocks)).toEqual(["powerful cloudflare-dns"]);
    await page.evaluate(() => { (window as unknown as { __parachuteE2EUnlock: string }).__parachuteE2EUnlock = "pass"; });
    await page.waitForTimeout(5100); // the cancel's 5 seconds, the shell's and Rust's for this card
    await approve.click();
    await expect(sealed).toContainText(/Approved · open until/, { timeout: 20_000 });
    await expect(sealed).not.toContainText("not sent yet");

    // the next card at once, inside that tap's 5 seconds: no wait and no refusal. The shell asks on its own sheet, with
    // the checked card's own summary (never the applet's words), starting on Cancel; its Approve pays
    const unlocks = () => page.evaluate(() => (window as unknown as { __parachuteE2EUnlocks: string[] }).__parachuteE2EUnlocks);
    const next = log.getByRole("group", { name: "Uni asks to use a credential" }).filter({ hasText: `Read the test inbox ${stamp}` });
    await next.getByRole("button", { name: "Approve", exact: true }).click();
    const another = page.getByRole("dialog", { name: "Rooms asks" });
    await expect(another).toContainText("Approve a credential");
    // the third card (routine, open) waits behind it: 1 of 2, and Approve all for both (the powerful one, answered, is gone)
    await expect(another).toContainText("1 of 2");
    await expect(another.getByRole("button", { name: "Approve all 2" })).toBeVisible();
    await expect(another).toContainText(new RegExp(`Uni: mail-test · job\\.mail, 10 min, \\d+ uses?\\. Read the test inbox ${stamp}\\.`));
    await expect(another.getByRole("button", { name: "Cancel" })).toBeFocused();
    expect(await unlocks()).toHaveLength(2);
    await another.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(next).toContainText(/Approved · open until/, { timeout: 20_000 });
    expect(await unlocks()).toEqual(["powerful cloudflare-dns", "powerful cloudflare-dns", "routine mail-test"]);

    // a third card at once: the sheet again, and Cancel on it sends nothing. After that no, nothing asks again for
    // the tap's 5 seconds (an applet can't nag): the old refusal, in the shell's words, for a card or a secret
    const last = log.getByRole("group", { name: "Uni asks to use a credential" }).filter({ hasText: `Mint a test key ${stamp}` });
    await last.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(another).toContainText(new RegExp(`Uni: stripe-test · job\\.stripe, 10 min, \\d+ uses?\\. Mint a test key ${stamp}\\.`));
    await another.getByRole("button", { name: "Cancel" }).click();
    await expect(another).toBeHidden();
    await expect(last.getByRole("alert")).toContainText("Cancelled: nothing was sent.");
    await last.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(last.getByRole("alert")).toContainText("Tap again in a moment: one tap pays for one approval.");
    await expect(another).toBeHidden();
    expect(await unlocks()).toHaveLength(3);
    const asks = log.getByRole("group", { name: "Uni asks for a secret" });
    await asks.getByRole("button", { name: "Give it…" }).click();
    await expect(asks.getByRole("alert")).toContainText("Tap again in a moment");
    await expect(page.getByRole("dialog", { name: "Uni asks for a secret" })).toBeHidden();

    // Uni has the answer, and it checks as Uni checks it: the seal is alice's, the data key the one in the box
    const wraps = await uni.query({ kinds: [1059], "#p": [getPublicKey(uniSk)], since: Math.floor(Date.now() / 1000) - 1200 });
    const answers = wraps.flatMap((w) => { try { return [openAnswer(w as never, card.rsk, alice, { id: card.event.id, rid: card.fields.rid, requestDigest: card.requestDigest })]; } catch { return []; } });
    expect(answers).toHaveLength(1);
    expect(answers[0]).toMatchObject({ v: 1, decision: "approve", dek: card.dek, rid: card.fields.rid });

    // the secret: typed on the shell's own sheet, outside the frame; Uni opens it with its one-time key
    const ask = log.getByRole("group", { name: "Uni asks for a secret" });
    await expect(ask).toContainText(`The garden API token ${stamp}`);
    await page.waitForTimeout(5100); // the 5 seconds after that Cancel
    await ask.getByRole("button", { name: "Give it…" }).click();
    const sheet = page.getByRole("dialog", { name: "Uni asks for a secret" });
    await expect(sheet).toContainText("Uni says it keeps it in Uni's secret folder for 30 days");
    await sheet.getByLabel("The secret").fill(`soil-${stamp}`);
    await sheet.getByRole("button", { name: "Send sealed" }).click();
    await expect(ask).toContainText("Sent sealed. Only Uni can open it.", { timeout: 20_000 });
    const delivered = (await uni.query({ kinds: [1059], "#p": [getPublicKey(uniSk)], since: Math.floor(Date.now() / 1000) - 1200 })).flatMap((w) => {
      try {
        const seal = JSON.parse(nip44.decrypt(w.content, nip44.getConversationKey(rsk, w.pubkey)));
        const rumor = JSON.parse(nip44.decrypt(seal.content, nip44.getConversationKey(rsk, seal.pubkey)));
        return seal.pubkey === alice && rumor.kind === 46040 ? [JSON.parse(rumor.content)] : [];
      } catch { return []; }
    });
    expect(delivered).toEqual([{ value: `soil-${stamp}`, v: 1, rid, name: "garden-api" }]);
    // the frame never had it
    expect(await app.locator("body").innerText()).not.toContain(`soil-${stamp}`);
  } finally {
    uni.close(); bob.close();
    await made.remove();
  }
});

test("an applet without the approvals grant answers no card and can't post a bot's /approve", async ({ page }) => {
  test.setTimeout(120_000);
  const aliceSk = bytes(secret("alice"));
  const alice = getPublicKey(aliceSk);
  const uniSk = generateSecretKey();
  const stamp = Date.now().toString(36);
  const owner = await person(RELAY!, secret("owner"));
  const room = crypto.randomUUID();
  for (const p of [alice, getPublicKey(uniSk)]) await owner.publish({ kind: 9030, tags: [["p", p]] });
  expect((await owner.publish({ kind: 9007, tags: [["h", room], ["name", `Plain ${stamp}`], ["visibility", "private"], ["channel_type", "stream"]] })).ok).toBe(true);
  for (const p of [alice, getPublicKey(uniSk)]) expect((await owner.publish({ kind: 9000, tags: [["h", room], ["p", p]] })).ok).toBe(true);
  owner.close();
  const uni = await person(RELAY!, hex(uniSk));
  const card = makeCard({ uni: uniSk, sealPubHex: sealPub(aliceSk), room, credential: "cloudflare-dns", action: "job.cloudflare", scope: `No grant ${stamp}`, payload: {}, class: "routine", ttl_s: 60 });
  expect((await uni.send(card.event)).ok).toBe(true);
  expect((await uni.publish({ kind: 9, content: "**Hermes wants to run a command that needs your OK**\n```\nls\n```\nWhy it was flagged: test\n\nReply `/approve` to run it once, or `/deny` to cancel.", tags: [["h", room]] })).ok).toBe(true);
  await page.addInitScript(([k, u]) => { if (window === window.top) Object.assign(window, { __parachuteE2EKey: k, __parachuteE2EApprovers: [{ name: "Uni", pubkey: u }], __parachuteE2EUnlock: "pass" }); }, [secret("alice"), getPublicKey(uniSk)] as const);
  const made = await installProbe({ relay: RELAY!, uni: getPublicKey(uniSk), withApprovals: false, path: `Applets/Plain rooms ${stamp}` });
  try {
    await page.goto(`/v/${VAULT}?with=vault`);
    await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Rooms/ }).last().click();
    const grant = page.getByRole("region", { name: /asking for access/ });
    await expect(grant).not.toContainText("approval key");
    await page.getByRole("button", { name: "Allow" }).click();
    const app = frame(page);
    await app.getByRole("region", { name: "Your rooms" }).getByRole("button", { name: new RegExp(`Plain ${stamp}`) }).click({ timeout: 30_000 });
    const log = app.getByRole("log");
    await expect(log.getByRole("group", { name: "Uni's card" })).toContainText("This applet isn't allowed to answer approvals.", { timeout: 20_000 });
    await log.getByRole("group", { name: "Hermes asks to run a command" }).getByRole("button", { name: "Approve once" }).click();
    await expect(log.getByRole("group", { name: "Hermes asks to run a command" })).not.toContainText("You said /approve");
    await page.waitForTimeout(1500);
    const posted = await uni.query({ kinds: [9], "#h": [room], authors: [alice] });
    expect(posted.filter((e) => /\/approve/.test(e.content))).toEqual([]);
    expect(await uni.query({ kinds: [1059], "#p": [getPublicKey(uniSk)] })).toEqual([]);
  } finally {
    uni.close();
    await made.remove();
  }
});

test("on a device that doesn't trust Uni's key yet, Uni's card says so and offers it: one tap and the unlock, then it can be answered; another key's card gets no offer", async ({ page }) => {
  test.setTimeout(180_000);
  const aliceSk = bytes(secret("alice"));
  const alice = getPublicKey(aliceSk);
  const uniSk = generateSecretKey();
  const stamp = Date.now().toString(36);
  const owner = await person(RELAY!, secret("owner"));
  const room = crypto.randomUUID();
  const bobKey = secret("bob");
  const bob = await person(RELAY!, bobKey);
  for (const p of [alice, getPublicKey(uniSk), bob.pubkey]) await owner.publish({ kind: 9030, tags: [["p", p]] });
  expect((await owner.publish({ kind: 9007, tags: [["h", room], ["name", `Fresh ${stamp}`], ["visibility", "private"], ["channel_type", "stream"]] })).ok).toBe(true);
  for (const p of [alice, getPublicKey(uniSk), bob.pubkey]) expect((await owner.publish({ kind: 9000, tags: [["h", room], ["p", p]] })).ok).toBe(true);
  owner.close();
  const uni = await person(RELAY!, hex(uniSk));
  // a card as Uni's sealed broker posts it (kind 9, ```uni-sealed-approval, signed by Uni's key)
  const card = makeCard({ uni: uniSk, sealPubHex: sealPub(aliceSk), room, credential: "stripe-test", action: "job.stripe", scope: `Mint a test key ${stamp}\r\nUni says: for the checkout test`, payload: { v: 1 }, class: "routine", ttl_s: 600 });
  expect((await uni.send(card.event)).ok).toBe(true);
  // a second card from Uni: trusting the key from one card answers both, without leaving the room
  const second = makeCard({ uni: uniSk, sealPubHex: sealPub(aliceSk), room, credential: "mail-test", action: "job.mail", scope: `Read the test inbox ${stamp}`, payload: { v: 1 }, class: "routine", ttl_s: 600 });
  expect((await uni.send(second.event)).ok).toBe(true);
  const forged = makeCard({ uni: bytes(bobKey), sealPubHex: sealPub(aliceSk), room, credential: "forged-cred", action: "job.x", scope: `Not from Uni ${stamp}`, payload: {}, class: "routine", ttl_s: 60 });
  expect((await bob.send(forged.event)).ok).toBe(true);
  // a fresh install: nothing on the device's trusted list
  await page.addInitScript((k) => { if (window === window.top) Object.assign(window, { __parachuteE2EKey: k, __parachuteE2EApprovers: [], __parachuteE2EUnlock: "pass" }); }, secret("alice"));
  const made = await installProbe({ relay: RELAY!, uni: getPublicKey(uniSk) });
  try {
    await page.goto(`/v/${VAULT}?with=vault`);
    await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Rooms/ }).click();
    await page.getByRole("button", { name: "Allow" }).click();
    const app = frame(page);
    await app.getByRole("region", { name: "Your rooms" }).getByRole("button", { name: new RegExp(`Fresh ${stamp}`) }).click({ timeout: 30_000 });
    const log = app.getByRole("log");
    const cards = log.getByRole("group", { name: "Uni's card" });
    // Uni's: what is missing, and the way to it; not "Not signed by Uni."
    const offered = cards.filter({ hasText: "This device doesn't trust the key that signed this card yet." });
    await expect(offered).toHaveCount(2, { timeout: 20_000 });
    // bob's: refused, and nothing to trust
    const refused = cards.filter({ hasText: "Not signed by Uni." });
    await expect(refused).toHaveCount(1);
    await expect(refused.getByRole("button")).toHaveCount(0);
    await page.waitForTimeout(5100); // a fresh tap
    // the shell's own sheet, over the applet: which applet, the whole key, and the name is the person's to give
    await offered.first().getByRole("button", { name: "Trust Uni's key…" }).click();
    const sheet = page.getByRole("dialog", { name: "Trust a key for approvals" });
    await expect(sheet).toContainText("Rooms shows a card signed by this key");
    await expect(sheet).toContainText(nip19.npubEncode(getPublicKey(uniSk)));
    await expect(sheet.getByRole("button", { name: "Trust it" })).toBeDisabled();
    // cancelled: nothing asked, nothing kept
    await sheet.getByRole("button", { name: "Cancel" }).click();
    await expect(sheet).toBeHidden();
    await expect(offered.first().getByRole("button", { name: "Trust Uni's key…" })).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __parachuteE2EUnlocks?: string[] }).__parachuteE2EUnlocks ?? [])).toEqual([]);
    await page.waitForTimeout(5100);
    await offered.first().getByRole("button", { name: "Trust Uni's key…" }).click();
    await sheet.getByLabel("Whose key is it?").fill("Uni");
    await sheet.getByRole("button", { name: "Trust it" }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __parachuteE2EUnlocks?: string[] }).__parachuteE2EUnlocks ?? [])).toEqual(["trust Uni"]);
    expect(await page.evaluate(() => (window as unknown as { __parachuteE2EApprovers: { name: string; pubkey: string }[] }).__parachuteE2EApprovers)).toEqual([{ name: "Uni", pubkey: getPublicKey(uniSk) }]);
    // the card now reads as Uni's, with its buttons
    const sealed = log.getByRole("group", { name: "Uni asks to use a credential" });
    await expect(sealed).toHaveCount(2, { timeout: 20_000 });
    await expect(sealed.filter({ hasText: `Mint a test key ${stamp}` }).getByRole("button", { name: /Approve/ })).toBeVisible();
    // a scope of several lines with no reach line (a caller's own words): its first line leads, the rest under it
    const mint = sealed.filter({ hasText: `Mint a test key ${stamp}` });
    await expect(mint.locator(".what")).toHaveText(`Mint a test key ${stamp}`);
    await expect(mint.locator(".scope")).toHaveText("Uni says: for the checkout test");
    // the other card of Uni's, in the same room, without leaving it
    await expect(sealed.filter({ hasText: `Read the test inbox ${stamp}` }).getByRole("button", { name: /Approve/ })).toBeVisible();
    await expect(offered).toHaveCount(0);
    await expect(refused).toHaveCount(1);
  } finally {
    uni.close(); bob.close();
    await made.remove();
  }
});
