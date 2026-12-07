// Keys when you need them (T-570, DESIGN-t570.md), end to end in the web build with a stand-in for the device's key
// store (src/services/e2eKeys.ts): an email-only person (no key on this device) opens an applet that talks on a Nostr
// relay and is offered Make your key right there, backs it up, and the applet then posts signed with that key; a later
// backup from Settings asks the device unlock, and the recovery key brings back the same key after it was removed; a
// Techne applet whose key isn't turned on in Techne shows the three steps, and Check again lets it in once it is.
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "./test";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { decode, npubEncode } from "nostr-tools/nip19";
import { api, hubState, record, VAULT } from "./hub";
import { ui } from "./helpers";
import { startRelay } from "./services/servers";
import { startTechne, type Account } from "./services/techne";

test.use({ storageState: "e2e/.signed-in.json" });

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
/** A device with a key store: empty, or holding `key` (kept from an earlier run: its backup asks the unlock). */
const device = (page: Page, key?: Uint8Array) => page.addInitScript((k) => {
  if (window !== window.top) return;
  (window as unknown as { __parachuteE2EKeyStore: boolean }).__parachuteE2EKeyStore = true;
  if (k && !sessionStorage.getItem("parachute.e2e.keystore")) sessionStorage.setItem("parachute.e2e.keystore", JSON.stringify({ hex: k, made: null }));
}, key ? hex(key) : null);
const frame = (page: Page) => page.frameLocator("iframe.applet-frame:visible");
const open = async (page: Page, name: RegExp) => {
  await page.goto(`/v/${VAULT}?with=vault`);
  await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name }).click();
};

const ROOMS = `import { useState } from "react";
import { Button, Page, services } from "parachute";
export default function Rooms() {
  const [said, setSaid] = useState("ready");
  const hi = async () => { await services.relay("chat").publish({ kind: 9, content: "hello from a new key", tags: [["h", "room-a"]] }); setSaid("sent"); };
  return <Page title="Rooms"><Button onClick={() => void hi()}>Say hello</Button><p id="said">{said}</p></Page>;
}
`;

test("an email-only person opening a Buzz applet makes their key there, backs it up, and the applet posts with it", async ({ page }) => {
  test.setTimeout(90_000);
  const relay = await startRelay();
  await device(page);
  const note = await record(hubState(), "create", {
    path: "Applets/Rooms", extension: "tsx", tags: ["applet"], body: ROOMS,
    fields: { applet: { contract: 2, id: "rooms-key", name: "Rooms", glyph: "◈", access: [] },
      services: [{ id: "chat", kind: "nostr-relay", url: relay.url, publish: [9], rooms: [{ id: "room-a", name: "Room A" }] }] },
  });
  try {
    // no key met before: the first screen and Settings offered none (the vault list opened straight away)
    await open(page, /Rooms/);
    const card = page.getByRole("region", { name: "Rooms needs your key" });
    await expect(card).toContainText("It talks on Buzz as you");
    await expect(card.getByRole("link", { name: "Pair from another device" })).toHaveAttribute("href", /^\/key\/pair\?back=%2Fv%2F/);
    await expect(card.getByText("Use an existing key")).toBeVisible();
    await expect(page.getByRole("button", { name: "Allow" })).toHaveCount(0);
    await expect(page.locator("iframe.applet-frame")).toHaveCount(0);

    await card.getByRole("button", { name: "Make your key" }).click();
    // the backup step, right after: shown without the unlock (the key was just made here)
    await expect(card).toContainText("Your key is made. Now back it up.");
    await expect(card.getByRole("button", { name: "I saved it" })).toBeDisabled();
    await card.getByRole("button", { name: "Show my recovery key" }).click();
    const recovery = (await card.getByLabel("Your recovery key").textContent())!;
    expect(recovery).toMatch(/^nsec1/);
    await card.getByLabel("Check you have it: type its last 6 characters").fill(recovery.slice(-6));
    await expect(card.getByRole("status")).toHaveText("That's it.");
    expect(await page.evaluate(() => (window as unknown as { __parachuteE2EUnlocks?: string[] }).__parachuteE2EUnlocks ?? [])).toEqual([]);
    await card.getByRole("button", { name: "I saved it" }).click();
    await expect(page.getByText(recovery)).toHaveCount(0);

    // then the applet goes on as it would have: its card, then it runs and posts signed with the new key
    await page.getByRole("button", { name: "Allow" }).click();
    await frame(page).getByRole("button", { name: "Say hello" }).click();
    await expect(frame(page).locator("#said")).toHaveText("sent", { timeout: 20_000 });
    const pub = getPublicKey(decode(recovery).data as Uint8Array);
    await expect.poll(() => relay.events.some((e) => e.pubkey === pub && e.content === "hello from a new key")).toBe(true);
    // the recovery key never reached the page's storage
    const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify(Object.fromEntries(Object.entries(sessionStorage).filter(([k]) => k !== "parachute.e2e.keystore"))));
    expect(stored).not.toContain(recovery);
  } finally {
    await api(hubState(), "DELETE", `notes/${note.id}`).catch(() => {});
    await relay.close();
  }
});

test("Back up your key in Settings asks the unlock; the recovery key brings back the same key", async ({ page }) => {
  const sk = generateSecretKey();
  const npub = npubEncode(getPublicKey(sk));
  await device(page, sk);
  await page.goto("/settings/you");
  const section = page.getByRole("region", { name: "Your key" });
  await expect(section).toContainText(npub);
  // a key that came from elsewhere is never nagged
  await expect(section).not.toContainText("Not backed up yet");
  await section.getByRole("button", { name: "Back up your key" }).click();
  await section.getByRole("button", { name: "Show my recovery key" }).click();
  // the device unlock was cancelled: nothing shows
  await expect(section.getByRole("alert")).toHaveText("The device unlock was cancelled, so nothing was shown.");
  await expect(section.getByLabel("Your recovery key")).toHaveCount(0);
  await page.evaluate(() => { (window as unknown as { __parachuteE2EUnlock: string }).__parachuteE2EUnlock = "pass"; });
  await section.getByRole("button", { name: "Show my recovery key" }).click();
  const recovery = (await section.getByLabel("Your recovery key").textContent())!;
  expect(recovery).toMatch(/^nsec1/);
  expect(await page.evaluate(() => (window as unknown as { __parachuteE2EUnlocks?: string[] }).__parachuteE2EUnlocks)).toEqual(["key backup", "key backup"]);
  await section.getByRole("button", { name: "Hide" }).click();
  await expect(section.getByLabel("Your recovery key")).toHaveCount(0);
  await section.getByRole("button", { name: "Done" }).click();

  // removed from this device, then brought back with the recovery key
  await section.getByRole("button", { name: "Remove from this device" }).click();
  await section.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(section).toContainText("None on this device.");
  await section.getByRole("link", { name: "Add your key" }).click();
  await page.getByText("Use an existing key").click();
  await page.getByLabel("Your recovery key").fill(npub);
  await page.getByRole("button", { name: "Use this key" }).click();
  await expect(page.getByRole("alert")).toHaveText("That's your public key, which anyone may see. Paste your recovery key instead.");
  await page.getByLabel("Your recovery key").fill(recovery);
  await page.getByRole("button", { name: "Use this key" }).click();
  await page.goto("/settings/you");
  await expect(page.getByRole("region", { name: "Your key" })).toContainText(npub);
});

test("a Techne applet whose key isn't turned on shows the three steps; Check again lets it in once it is", async ({ page }) => {
  test.setTimeout(120_000);
  const sk = generateSecretKey();
  const ME = getPublicKey(sk);
  const CIRCLE = "did:plc:e2ekeystepcircle2aaaaaaa";
  // made up; the switch starts off
  const ana: Account = { did: "did:plc:e2eana", handle: "ana.techne.example", displayName: "Ana Example", bio: "", programs: false };
  const ap = await startTechne({ [ME]: ana }, { circle: CIRCLE });
  await device(page, sk);
  const body = readFileSync(new URL("./fixtures/techne-minimal.tsx", import.meta.url), "utf8").replaceAll("{{circle}}", CIRCLE).replaceAll("{{circleName}}", "Garden");
  const note = await record(hubState(), "create", {
    path: "Applets/Techne key step", extension: "tsx", tags: ["applet"], body,
    fields: { applet: { contract: 2, id: "techne-key-step", name: "Circle", glyph: "◈" }, needs: 8, techne: { at: `${ap.origin}/`, can: ["read"], circles: [{ id: CIRCLE, name: "Garden" }] } },
  });
  try {
    await open(page, /Circle/);
    await page.getByRole("region", { name: /asking for access/ }).getByRole("checkbox", { name: "«Garden»" }).check();
    await page.evaluate(() => { (window as unknown as { __parachuteE2EUnlock: string }).__parachuteE2EUnlock = "pass"; });
    await page.getByRole("button", { name: "Allow" }).click();
    const step = page.getByRole("region", { name: "Turn on your key in Techne" });
    await expect(step).toBeVisible({ timeout: 30_000 });
    await expect(step).toContainText(npubEncode(ME));
    await expect(step).toContainText("Programs can sign in with this key");
    await step.getByRole("button", { name: "Check again" }).click();
    await expect(step.getByRole("alert")).toHaveText("Techne still says no. Check the key you added is this one, and that its switch is on.");
    // the person turns the switch on in Techne
    ana.programs = true;
    await step.getByRole("button", { name: "Check again" }).click();
    await expect(step).toHaveCount(0);
    await expect(frame(page).getByRole("heading", { name: "Ana Example" })).toBeVisible({ timeout: 30_000 });
  } finally {
    await api(hubState(), "DELETE", `notes/${note.id}`).catch(() => {});
    await ap.close();
  }
});

test("Make your key, then Later: Settings says Not backed up yet until the backup is done there", async ({ page }) => {
  await device(page);
  await page.goto("/key?back=%2Fsettings%2Fyou");
  await page.getByRole("button", { name: "Make your key" }).click();
  await expect(page.getByText("Your key is made. Now back it up.")).toBeVisible();
  await page.getByRole("button", { name: "Later" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/settings\/you$/);
  const section = page.getByRole("region", { name: "Your key" });
  await expect(section).toContainText("Not backed up yet");
  // it outlives a restart of the app
  await page.reload();
  await expect(section).toContainText("Not backed up yet");
  await section.getByRole("button", { name: "Back up your key" }).click();
  await expect(section.getByRole("button", { name: "I saved it" })).toBeDisabled();
  await page.evaluate(() => { (window as unknown as { __parachuteE2EUnlock: string }).__parachuteE2EUnlock = "pass"; });
  await section.getByRole("button", { name: "Show my recovery key" }).click();
  await expect(section.getByLabel("Your recovery key")).toHaveText(/^nsec1/);
  await section.getByRole("button", { name: "I saved it" }).click();
  await expect(section.getByLabel("Your recovery key")).toHaveCount(0);
  await expect(section).not.toContainText("Not backed up yet");
  await page.reload();
  await expect(section.getByRole("button", { name: "Back up your key" })).toBeVisible();
  await expect(section).not.toContainText("Not backed up yet");
});
