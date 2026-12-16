// Security levels (docs/design/APP-RECORD.md "Security levels"): Settings → Security in plain words; the idle lock
// covers the app after its minutes and only the device unlock opens it; a stricter level is a tap and goes to the app's
// record; a looser one is signed and kept beside the applets' approvals; a record edited by someone without the key
// raises a device but never lowers it; a PIN level refuses the unlock alone; and with Confirm with the Parachute PIN
// (T-765 Phase 2) every gate asks the PIN alone, the idle lock opens with it, and a forgotten one is set again with the
// recovery key, never the device unlock.
// The native side here is the test signer (src/services/e2eNative.ts), which mirrors src-tauri/src/levels.rs; the
// device unlock passes only when the test says so (window.__parachuteE2EUnlock = "pass").
import { devices, expect, test, type Browser, type Page } from "./test";
import { api, hubState, record, VAULT } from "./hub";
import { reviewUpdate, setupBody, setupField, setupRecord, SETUP_TAGS, ui } from "./helpers";
import { newKey } from "./keys";
import { appletRecord } from "./applets.ts";
import { nsecEncode } from "nostr-tools/nip19";

const { defaultBrowserType: _b, ...phone } = devices["Pixel 7"];
async function device(browser: Browser, key: string): Promise<Page> {
  const ctx = await browser.newContext({ ...phone, storageState: "e2e/.signed-in.json" });
  await ctx.addInitScript((k) => { if (window === window.top) (window as unknown as { __parachuteE2EKey: string }).__parachuteE2EKey = k; }, key);
  return ctx.newPage();
}
type Row = { id: string; path: string; updatedAt: string; metadata: Record<string, any> };
const tagged = async (tag: string) => { const r = await api(hubState(), "GET", `notes?tag=${tag}&include_metadata=true`); return (Array.isArray(r) ? r : r.notes ?? []) as Row[]; };
// the open setup's record, under whichever name it has (Parachute/Setups, or Parachute/Bundles on a core that doesn't
// declare parachute/setup yet; Parachute/Apps from older builds): shell/homeSettings.ts changeBundle
const appRecord = async () => (await setupRecord("start")) as Row | undefined;
const keyOf = (r: { path: string; metadata: Record<string, any> }) => setupField(r);
const bodyOf = (r: { metadata: Record<string, any> } | undefined) => r && setupBody(r);
const security = (p: Page) => p.locator("section", { has: p.getByRole("heading", { name: "Security" }) });
const group = (p: Page, name: string) => security(p).getByRole("group", { name });
const locked = (p: Page) => p.getByRole("dialog", { name: "Parachute is locked" });
const pin = (p: Page) => p.getByLabel("Your Parachute PIN", { exact: true });
/** A first Parachute PIN for this device: 6+ digits, behind the device unlock (pin.rs `passcode_set`). */
async function setPin(p: Page, code: string) {
  await unlockPasses(p, true);
  await security(p).getByLabel("New PIN", { exact: true }).fill(code);
  await security(p).getByRole("button", { name: "Set PIN" }).click();
  await expect(security(p).getByRole("status")).toHaveText("PIN kept.");
}
const unlocksAsked = (p: Page) => p.evaluate(() => (window as unknown as { __parachuteE2EUnlocks?: string[] }).__parachuteE2EUnlocks ?? []);
const unlockPasses = (p: Page, yes: boolean) => p.evaluate((y) => { (window as unknown as { __parachuteE2EUnlock?: string }).__parachuteE2EUnlock = y ? "pass" : "cancel"; }, yes);

test.describe.configure({ mode: "serial" });
test.afterEach(async () => {
  for (const t of SETUP_TAGS) for (const n of await tagged(t)) await api(hubState(), "DELETE", `notes/${n.id}`);
  for (const n of await tagged("parachute-approval")) if (n.path.includes("/security-")) await api(hubState(), "DELETE", `notes/${n.id}`);
});

test("the idle lock engages after its minutes, only the unlock opens it, turning it off is signed, and an unsigned record edit weakens nothing", async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await device(browser, newKey());
  await page.clock.install();
  try {
    await page.goto("/settings/device");
    await expect(group(page, "Lock after").getByRole("button", { name: "Off" })).toHaveAttribute("aria-pressed", "true");
    await expect(group(page, "Approval cards").getByRole("button", { name: "Unlock", exact: true })).toHaveAttribute("aria-pressed", "true");
    // T-616: no applet declares `join` and `join` is at its default, so the toggle is hidden while enforcement stays intact
    await expect(group(page, "Joining a network")).toHaveCount(0);

    // stricter is a tap: kept here, and in the app's record for the other devices
    await group(page, "Lock after").getByRole("button", { name: "1 min", exact: true }).click();
    await expect(security(page).getByRole("status")).toContainText("Kept");
    await expect.poll(async () => bodyOf(await appRecord())?.security).toEqual({ approvals: "unlock", code: "unlock", join: "passcode", idle: 1 });

    // a minute untouched: locked, over everything
    await page.clock.runFor(30_000);
    await expect(locked(page)).toHaveCount(0);
    await page.clock.runFor(31_000);
    await expect(locked(page)).toBeVisible();
    // a cancelled unlock leaves it locked; a touch doesn't open it
    await unlockPasses(page, false);
    await locked(page).getByRole("button", { name: "Unlock" }).click();
    await expect(locked(page).getByRole("alert")).toContainText("cancelled");
    await page.mouse.click(10, 10);
    await expect(locked(page)).toBeVisible();
    await unlockPasses(page, true);
    await locked(page).getByRole("button", { name: "Unlock" }).click();
    await expect(locked(page)).toHaveCount(0);

    // turning it off is less careful: the unlock, then signed with the person's key and kept in the home vault
    await group(page, "Lock after").getByRole("button", { name: "Off" }).click();
    await security(page).getByRole("button", { name: "Change", exact: true }).click();
    await expect(security(page).getByRole("status")).toContainText("signed for your other devices");
    const signed = (await tagged("parachute-approval")).find((n) => n.path.endsWith("/security-start"));
    expect(JSON.parse(signed!.metadata.approval.content)).toMatchObject({ approved: true, code: "levels:v1:approvals=unlock,code=unlock,join=passcode,idle=0", subject: { vault: VAULT, record: "security-start", applet: "security" } });
    await expect.poll(async () => bodyOf(await appRecord())?.security.idle).toBe(0);

    // someone who can write the vault, without the key: cards to a tap, joining to a tap. Nothing loosens here
    const r = (await appRecord())!;
    await api(hubState(), "PATCH", `notes/${r.id}`, { metadata: { [keyOf(r)]: { ...bodyOf(r), security: { approvals: "none", code: "unlock", join: "none", idle: 0 } } }, if_updated_at: r.updatedAt });
    await page.goto("about:blank");
    await page.goto("/settings/device");
    await expect(group(page, "Approval cards").getByRole("button", { name: "Unlock", exact: true })).toHaveAttribute("aria-pressed", "true");
    // join stayed at its default ("passcode"), so it was neither loosened nor shown as customized
    await expect(group(page, "Joining a network")).toHaveCount(0);
    // and a stricter edit is taken at once
    const r2 = (await appRecord())!;
    await api(hubState(), "PATCH", `notes/${r2.id}`, { metadata: { [keyOf(r2)]: { ...bodyOf(r2), security: { idle: 5 } } }, if_updated_at: r2.updatedAt });
    await page.goto("about:blank");
    await page.goto("/settings/device");
    await expect(group(page, "Lock after").getByRole("button", { name: "5 min", exact: true })).toHaveAttribute("aria-pressed", "true");
  } finally {
    await page.context().close();
  }
});

test("approving code at the PIN level refuses the unlock alone", async ({ browser }) => {
  test.setTimeout(90_000);
  const made = await record(hubState(), "create", appletRecord("journal"));
  const page = await device(browser, newKey());
  try {
    await page.goto("/settings/device");
    await setPin(page, "246810");
    await group(page, "Approving an applet's code").getByRole("button", { name: "PIN + unlock" }).click();
    await expect(group(page, "Approving an applet's code").getByRole("button", { name: "PIN + unlock" })).toHaveAttribute("aria-pressed", "true");

    await page.goto(`/v/${VAULT}?with=vault`);
    await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Journal/ }).click();
    const card = page.getByRole("region", { name: /asking for access/ });
    await expect(card).toBeVisible();
    // the unlock would pass; without the PIN it isn't signed
    await page.getByRole("button", { name: "Allow" }).click();
    // an empty box is no PIN (not a wrong one, which would count toward the wait)
    await expect(page.getByText(/Not approved/)).toHaveText("Not approved: Your Parachute PIN is needed for this.");
    expect((await tagged("parachute-approval")).filter((n) => n.path.endsWith(`/${made.id}`))).toEqual([]);
    await pin(page).fill("246810");
    await page.getByRole("button", { name: "Allow" }).click();
    await expect(page.frameLocator("iframe.applet-frame:visible").getByRole("heading", { name: "Journal" })).toBeVisible();
    expect((await tagged("parachute-approval")).filter((n) => n.path.endsWith(`/${made.id}`))).toHaveLength(1);
  } finally {
    await page.context().close();
    for (const n of await tagged("parachute-approval")) if (n.path.endsWith(`/${made.id}`)) await api(hubState(), "DELETE", `notes/${n.id}`);
    await api(hubState(), "DELETE", `notes/${made.id}`);
  }
});

// Found in review (T-476): the PIN typed for one card stayed in the box. A screen kept running holds its state, so
// when its code changed the new card came up with the PIN already filled in, and Allow asked the unlock alone.
test("the PIN typed for one card isn't left filled in for the next", async ({ browser }) => {
  test.setTimeout(90_000);
  const made = await record(hubState(), "create", appletRecord("journal"));
  const base = String((await api(hubState(), "GET", `notes/${made.id}`)).content);
  const page = await device(browser, newKey());
  const card = page.getByRole("region", { name: /asking for access/ });
  const journal = page.frameLocator("iframe.applet-frame:visible").getByRole("heading", { name: "Journal" });
  try {
    await page.goto("/settings/device");
    await setPin(page, "246810");
    await group(page, "Approving an applet's code").getByRole("button", { name: "PIN + unlock" }).click();
    await expect(group(page, "Approving an applet's code").getByRole("button", { name: "PIN + unlock" })).toHaveAttribute("aria-pressed", "true");

    await page.goto(`/v/${VAULT}?with=vault`);
    await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Journal/ }).click();
    await pin(page).fill("246810");
    await page.getByRole("button", { name: "Allow" }).click();
    await expect(journal).toBeVisible();

    // its code changes while it is kept running (in-app moves only: the screen stays alive); shown again, the version
    // allowed runs and the new one waits (T-625); its card asks the PIN again
    await page.getByRole("navigation", { name: "Bar" }).getByRole("link", { name: "Applets" }).click();
    const n = await api(hubState(), "GET", `notes/${made.id}`);
    await api(hubState(), "PATCH", `notes/${made.id}`, { content: `${base}\n// v2\n`, if_updated_at: n.updatedAt });
    await page.goBack();
    await reviewUpdate(page);
    await expect(card).toContainText("changed");
    await expect(pin(page)).toHaveValue("");
    await page.getByRole("button", { name: "Allow this version" }).click();
    await expect(page.getByText(/Not approved/)).toHaveText("Not approved: Your Parachute PIN is needed for this.");
    await expect(journal).toHaveCount(0);
  } finally {
    await page.context().close();
    for (const n of await tagged("parachute-approval")) if (n.path.endsWith(`/${made.id}`)) await api(hubState(), "DELETE", `notes/${n.id}`);
    await api(hubState(), "DELETE", `notes/${made.id}`).catch(() => {});
  }
});

test("Confirm with the Parachute PIN: every gate asks the PIN alone, the idle lock opens with it, and only the recovery key sets a new one", async ({ browser }) => {
  test.setTimeout(120_000);
  const key = newKey();
  const made = await record(hubState(), "create", appletRecord("journal"));
  const page = await device(browser, key);
  const shot = async (name: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, animations: "disabled" }); };
  await page.clock.install();
  try {
    await page.goto("/settings/device");
    const confirmWith = group(page, "Confirm with");
    await expect(confirmWith.getByRole("button", { name: "This device's unlock" })).toHaveAttribute("aria-pressed", "true");
    // the PIN can't confirm before one of 6+ digits is kept, and a shorter one isn't taken
    await confirmWith.getByRole("button", { name: "Parachute PIN" }).click();
    await expect(security(page).getByRole("alert")).toHaveText("First set a Parachute PIN of 6 digits or more.");
    await security(page).getByLabel("New PIN", { exact: true }).fill("2468");
    await expect(security(page).getByRole("button", { name: "Set PIN" })).toBeDisabled();
    await security(page).getByLabel("New PIN", { exact: true }).fill("246810");
    await security(page).getByRole("alert").evaluate((e) => e.scrollIntoView({ block: "center" }));
    await shot("02-set-a-pin");
    await setPin(page, "246810");

    // choosing it asks the PIN (and, still confirming with the unlock, the unlock after it)
    await confirmWith.getByRole("button", { name: "Parachute PIN" }).click();
    await security(page).getByLabel("Your Parachute PIN, to change what confirms").fill("246810");
    await security(page).getByRole("button", { name: "Change", exact: true }).click();
    await expect(security(page).getByRole("status")).toContainText("now confirms with your Parachute PIN");
    await expect(confirmWith.getByRole("button", { name: "Parachute PIN" })).toHaveAttribute("aria-pressed", "true");
    // the levels that confirm read as the PIN, one choice
    await expect(group(page, "Approval cards").getByRole("button")).toHaveText(["Tap only", "Parachute PIN"]);
    await expect(group(page, "Approving an applet's code").getByRole("button")).toHaveText(["Parachute PIN"]);
    await security(page).getByRole("heading", { name: "Security" }).scrollIntoViewIfNeeded();
    await shot("01-confirm-with");
    // the same at 390 px, dark (the walkthrough's: legible on a small phone, in both themes)
    if (process.env.SHOTS) {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.emulateMedia({ colorScheme: "dark" });
      await shot("01b-confirm-with-390-dark");
      await page.emulateMedia({ colorScheme: "light" });
      await page.setViewportSize(phone.viewport);
    }
    // from here the device unlock refuses (a page loaded later has no hook: refused too), and nothing may ask it
    await unlockPasses(page, false);

    // approving code: the PIN on the card, never the unlock
    await page.goto(`/v/${VAULT}?with=vault`);
    await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Journal/ }).click();
    await page.getByRole("button", { name: "Allow" }).click();
    await expect(page.getByText(/Not approved/)).toHaveText("Not approved: Your Parachute PIN is needed for this.");
    await pin(page).fill("246810");
    await page.getByRole("button", { name: "Allow" }).click();
    await expect(page.frameLocator("iframe.applet-frame:visible").getByRole("heading", { name: "Journal" })).toBeVisible();
    expect(await unlocksAsked(page)).toEqual([]);

    // the idle lock: a minute untouched, and the PIN opens it, on the cover itself
    await page.goto("/settings/device");
    await group(page, "Lock after").getByRole("button", { name: "1 min", exact: true }).click();
    await expect(security(page).getByRole("status")).toContainText("Kept");
    await page.clock.runFor(61_000);
    await expect(locked(page)).toBeVisible();
    await locked(page).getByLabel("Your Parachute PIN", { exact: true }).fill("000000");
    await locked(page).getByRole("button", { name: "Unlock" }).click();
    await expect(locked(page).getByRole("alert")).toHaveText("That PIN isn't it.");
    await expect(locked(page)).toBeVisible();

    // forgotten: another key's recovery key does nothing; this device's sets a new PIN. The unlock is never offered
    await locked(page).getByRole("button", { name: "Forgot your PIN?" }).click();
    const reset = locked(page).getByRole("form", { name: "Set a new PIN with your recovery key" });
    await expect(reset).toContainText("This device's own unlock can't.");
    await reset.getByLabel("Your recovery key").fill(nsecEncode(Buffer.from(newKey(), "hex")));
    await reset.getByLabel("New PIN").fill("975310");
    await reset.getByRole("button", { name: "Set new PIN" }).click();
    await expect(reset.getByRole("alert")).toHaveText("That is a recovery key, but not the one for this device's key.");
    await reset.getByLabel("Your recovery key").fill(nsecEncode(Buffer.from(key, "hex")));
    await shot("04-forgot-pin");
    await reset.getByRole("button", { name: "Set new PIN" }).click();
    await expect(reset).toHaveCount(0);
    // the new PIN on the cover's own 0–9 keypad (a phone's keyboard stays down): Clear and ⌫ correct a slip
    const pad = locked(page).getByRole("group", { name: "PIN keypad" });
    const tap = async (...keys: string[]) => { for (const k of keys) await pad.getByRole("button", { name: k, exact: true }).click(); };
    await expect(locked(page).getByLabel("Your Parachute PIN", { exact: true })).toHaveAttribute("inputmode", "none");
    await tap("4", "4", "Clear", "9", "7", "5", "3", "1", "8", "Backspace", "0");
    await expect(locked(page).getByLabel("Your Parachute PIN", { exact: true })).toHaveValue("975310");
    await shot("05-idle-lock-keypad");
    if (process.env.SHOTS) {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.emulateMedia({ colorScheme: "dark" });
      await shot("05b-idle-lock-keypad-390-dark");
      await page.emulateMedia({ colorScheme: "light" });
      await page.setViewportSize(phone.viewport);
    }
    await locked(page).getByRole("button", { name: "Unlock" }).click();
    await expect(locked(page)).toHaveCount(0);

    // the old PIN is gone: turning the lock off (less careful) takes the new one alone
    await group(page, "Lock after").getByRole("button", { name: "Off" }).click();
    await security(page).getByLabel("Your Parachute PIN, to make it less careful").fill("246810");
    await security(page).getByRole("button", { name: "Change", exact: true }).click();
    await expect(security(page).getByRole("alert")).toHaveText("That PIN isn't it.");
    await security(page).getByLabel("Your Parachute PIN, to make it less careful").fill("975310");
    await security(page).getByRole("button", { name: "Change", exact: true }).click();
    await expect(security(page).getByRole("status")).toContainText("signed for your other devices");
    expect(await unlocksAsked(page)).toEqual([]);
  } finally {
    await page.context().close();
    for (const n of await tagged("parachute-approval")) if (n.path.endsWith(`/${made.id}`)) await api(hubState(), "DELETE", `notes/${n.id}`);
    await api(hubState(), "DELETE", `notes/${made.id}`).catch(() => {});
  }
});
