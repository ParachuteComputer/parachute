// Security levels (docs/design/APP-RECORD.md "Security levels"): Settings → Security in plain words; the idle lock
// covers the app after its minutes and only the device unlock opens it; a stricter level is a tap and goes to the app's
// record; a looser one is signed and kept beside the applets' approvals; a record edited by someone without the key
// raises a device but never lowers it; two levels only (a tap, or confirm), so a PIN kept on a device that confirms with
// its unlock is never asked, not even where an earlier build kept "PIN + unlock" (T-765); and with Confirm with the
// Parachute PIN (T-765 Phase 2) every gate asks the PIN alone, the idle lock opens with it, and a forgotten one is set
// again with the recovery key, never the device unlock.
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
const pinSheet = (p: Page) => p.getByRole("dialog", { name: "Your Parachute PIN" });
/** A first Parachute PIN for this device, on its own sheet: 6+ digits, then again, behind the device unlock (pin.rs
 *  `passcode_set`). */
async function setPin(p: Page, code: string) {
  await unlockPasses(p, true);
  await security(p).getByRole("button", { name: "Set a PIN" }).click();
  const s = p.getByRole("dialog", { name: "Set a Parachute PIN" });
  await s.getByLabel("New PIN", { exact: true }).fill(code);
  await s.getByRole("button", { name: "Next" }).click();
  await s.getByLabel("New PIN, again").fill(code);
  await s.getByRole("button", { name: "Save PIN" }).click();
  await expect(security(p).getByRole("status")).toContainText("PIN set.");
}
const unlocksAsked = (p: Page) => p.evaluate(() => (window as unknown as { __parachuteE2EUnlocks?: string[] }).__parachuteE2EUnlocks ?? []);
const unlockPasses = (p: Page, yes: boolean) => p.evaluate((y) => { (window as unknown as { __parachuteE2EUnlock?: string }).__parachuteE2EUnlock = y ? "pass" : "cancel"; }, yes);
/** This device's levels, PIN and Confirm with as the test signer keeps them for the tab (src/services/e2eNative.ts),
 *  set before the first page: what an earlier build left on a device, without walking Settings to it. */
const keptBefore = (p: Page, kept: { levels: Record<string, unknown>; passcode: string | null; confirm: "unlock" | "pin" }) =>
  p.addInitScript((k) => { if (window === window.top && !sessionStorage.getItem("parachute.e2e.levels")) sessionStorage.setItem("parachute.e2e.levels", JSON.stringify({ since: 0, last: Date.now(), locked: false, ...k })); }, kept);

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
    await expect.poll(async () => bodyOf(await appRecord())?.security).toEqual({ approvals: "unlock", code: "unlock", join: "unlock", idle: 1 });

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
    expect(JSON.parse(signed!.metadata.approval.content)).toMatchObject({ approved: true, code: "levels:v1:approvals=unlock,code=unlock,join=unlock,idle=0", subject: { vault: VAULT, record: "security-start", applet: "security" } });
    await expect.poll(async () => bodyOf(await appRecord())?.security.idle).toBe(0);

    // someone who can write the vault, without the key: cards to a tap, joining to a tap. Nothing loosens here
    const r = (await appRecord())!;
    await api(hubState(), "PATCH", `notes/${r.id}`, { metadata: { [keyOf(r)]: { ...bodyOf(r), security: { approvals: "none", code: "unlock", join: "none", idle: 0 } } }, if_updated_at: r.updatedAt });
    await page.goto("about:blank");
    await page.goto("/settings/device");
    await expect(group(page, "Approval cards").getByRole("button", { name: "Unlock", exact: true })).toHaveAttribute("aria-pressed", "true");
    // join stayed at its default (confirm), so it was neither loosened nor shown as customized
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

test("a device an earlier build left at PIN + unlock, with a PIN kept but confirming with its unlock: two levels, and the unlock alone confirms (T-765)", async ({ browser }) => {
  test.setTimeout(90_000);
  const made = await record(hubState(), "create", appletRecord("journal"));
  const page = await device(browser, newKey());
  await keptBefore(page, { levels: { approvals: "passcode", code: "passcode", join: "passcode", idle: 0 }, passcode: "246810", confirm: "unlock" });
  try {
    await page.goto("/settings/device");
    // read as confirm, never a tap: two choices, no "PIN + unlock" anywhere
    await expect(group(page, "Approval cards").getByRole("button")).toHaveText(["Tap only", "Unlock"]);
    await expect(group(page, "Approval cards").getByRole("button", { name: "Unlock", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(group(page, "Approving an applet's code")).toHaveText("Always unlock");
    await expect(security(page)).not.toContainText("PIN + unlock");
    await expect(security(page).locator(".pin-where")).toContainText("Asks for this PIN: only changing it, removing it, or choosing it under Confirm with.");

    // approving code: no PIN box on the card; the unlock alone signs it
    await page.goto(`/v/${VAULT}?with=vault`);
    await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Journal/ }).click();
    const card = page.getByRole("region", { name: /asking for access/ });
    await expect(card).toBeVisible();
    await expect(pin(page)).toHaveCount(0);
    await unlockPasses(page, true);
    await page.getByRole("button", { name: "Allow" }).click();
    await expect(page.frameLocator("iframe.applet-frame:visible").getByRole("heading", { name: "Journal" })).toBeVisible();
    expect((await tagged("parachute-approval")).filter((n) => n.path.endsWith(`/${made.id}`))).toHaveLength(1);

    // a less careful setting: the unlock alone, no PIN sheet, and still signed for the other devices
    await page.goto("/settings/device");
    await unlockPasses(page, true);
    await group(page, "Approval cards").getByRole("button", { name: "Tap only" }).click();
    await expect(security(page).locator(".levels-confirm")).toContainText("Asks your unlock");
    await expect(pinSheet(page)).toHaveCount(0);
    await security(page).getByRole("button", { name: "Change", exact: true }).click();
    await expect(security(page).getByRole("status")).toContainText("signed for your other devices");
    await expect(pinSheet(page)).toHaveCount(0);
    expect(await unlocksAsked(page)).toContain("change your security");
    const signed = (await tagged("parachute-approval")).find((n) => n.path.endsWith("/security-start"));
    expect(JSON.parse(signed!.metadata.approval.content)).toMatchObject({ code: "levels:v1:approvals=none,code=unlock,join=unlock,idle=0" });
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
  // a device that confirms with its PIN (Daylight): the card asks it
  await keptBefore(page, { levels: { approvals: "unlock", code: "unlock", join: "unlock", idle: 0 }, passcode: "246810", confirm: "pin" });
  const card = page.getByRole("region", { name: /asking for access/ });
  const journal = page.frameLocator("iframe.applet-frame:visible").getByRole("heading", { name: "Journal" });
  try {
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

test("Confirm with the Parachute PIN: set on its own sheet in one go, every gate asks the PIN alone, the idle lock and Lock now open with it, and only the recovery key sets a new one", async ({ browser }) => {
  test.setTimeout(120_000);
  const key = newKey();
  const made = await record(hubState(), "create", appletRecord("journal"));
  const page = await device(browser, key);
  await page.clock.install();
  try {
    await page.goto("/settings/device");
    const confirmWith = group(page, "Confirm with");
    await expect(confirmWith.getByRole("button", { name: "This device's unlock" })).toHaveAttribute("aria-pressed", "true");
    // no box in Settings: Parachute PIN with none set opens the Set a PIN sheet, which sets it and confirms with it
    await expect(security(page).locator("input")).toHaveCount(0);
    await unlockPasses(page, true);
    await confirmWith.getByRole("button", { name: "Parachute PIN" }).click();
    const setup = page.getByRole("dialog", { name: "Set a Parachute PIN" });
    await expect(setup).toContainText("This device will confirm actions with this PIN instead of its screen lock.");
    await expect(setup.getByRole("group", { name: "PIN type" }).getByRole("button", { name: "Numbers only" })).toHaveAttribute("aria-pressed", "true");
    await expect(setup.getByRole("group", { name: "PIN keypad" })).toBeVisible();
    await setup.getByLabel("New PIN", { exact: true }).fill("2468");
    await expect(setup.getByRole("button", { name: "Next" })).toBeDisabled();
    await setup.getByLabel("New PIN", { exact: true }).fill("246810");
    await setup.getByRole("button", { name: "Next" }).click();
    // again, on the keypad: a slip is said, and the dots clear for another go
    const pad = (where: ReturnType<Page["getByRole"]>) => async (...keys: string[]) => { for (const k of keys) await where.getByRole("group", { name: "PIN keypad" }).getByRole("button", { name: k, exact: true }).click(); };
    await pad(setup)("2", "4", "6", "8", "1", "1");
    await setup.getByRole("button", { name: "Save PIN" }).click();
    await expect(setup.getByRole("alert")).toHaveText("Those didn't match. Try again.");
    await expect(setup.getByLabel("New PIN, again")).toHaveValue("");
    await pad(setup)("2", "4", "6", "8", "1", "0");
    await setup.getByRole("button", { name: "Save PIN" }).click();
    await expect(security(page).getByRole("status")).toHaveText("PIN set. This device now confirms with it.");
    await expect(confirmWith.getByRole("button", { name: "Parachute PIN" })).toHaveAttribute("aria-pressed", "true");
    // the levels that confirm read as the PIN, one choice; approving code, a plain line
    await expect(group(page, "Approval cards").getByRole("button")).toHaveText(["Tap only", "Parachute PIN"]);
    await expect(group(page, "Approving an applet's code")).toHaveText("Always Parachute PIN");
    await expect(security(page).locator(".pin-where")).toContainText("Asks for this PIN:");
    await expect(security(page).locator(".pin-where")).toContainText("Lock after is Off");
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
    await expect(locked(page)).toContainText("Locked after 1 min");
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
    await reset.getByRole("button", { name: "Set new PIN" }).click();
    await expect(reset).toHaveCount(0);
    // the new PIN on the cover's own 0–9 keypad (a phone's keyboard stays down): Backspace corrects a slip
    await expect(locked(page).getByLabel("Your Parachute PIN", { exact: true })).toHaveAttribute("inputmode", "none");
    await pad(locked(page))("4", "4", "Backspace", "Backspace", "9", "7", "5", "3", "1", "8", "Backspace", "0");
    await expect(locked(page).getByLabel("Your Parachute PIN", { exact: true })).toHaveValue("975310");
    // a hardware keyboard's Enter unlocks too
    await locked(page).getByLabel("Your Parachute PIN", { exact: true }).press("Enter");
    await expect(locked(page)).toHaveCount(0);

    // Lock now: the cover at once, saying Locked, and the PIN opens it
    await security(page).getByRole("button", { name: "Lock now" }).click();
    await expect(locked(page)).toBeVisible();
    await expect(locked(page).locator(".idle-lock-when")).toHaveCount(0);
    await locked(page).getByLabel("Your Parachute PIN", { exact: true }).fill("975310");
    await locked(page).getByRole("button", { name: "Unlock" }).click();
    await expect(locked(page)).toHaveCount(0);

    // the old PIN is gone: turning the lock off (less careful) asks the new one alone, on the PIN sheet that says what changes
    await group(page, "Lock after").getByRole("button", { name: "Off" }).click();
    await expect(pinSheet(page)).toContainText("Make Parachute less careful: Lock after off.");
    await pinSheet(page).getByLabel("Your Parachute PIN", { exact: true }).fill("246810");
    await pinSheet(page).getByRole("button", { name: "Continue" }).click();
    await expect(pinSheet(page).getByRole("alert")).toHaveText("That PIN isn't it.");
    await pinSheet(page).getByLabel("Your Parachute PIN", { exact: true }).fill("975310");
    await pinSheet(page).getByRole("button", { name: "Continue" }).click();
    await expect(security(page).getByRole("status")).toContainText("signed for your other devices");
    await expect(group(page, "Lock after").getByRole("button", { name: "Off" })).toHaveAttribute("aria-pressed", "true");
    expect(await unlocksAsked(page)).toEqual([]);
  } finally {
    await page.context().close();
    for (const n of await tagged("parachute-approval")) if (n.path.endsWith(`/${made.id}`)) await api(hubState(), "DELETE", `notes/${n.id}`);
    await api(hubState(), "DELETE", `notes/${made.id}`).catch(() => {});
  }
});

// The walkthrough's screens for T-765 (SHOTS=walkthrough/t765-per-device-confirm): Settings → This device → Security at
// 390 px, in Light, Dark and Daylight: a phone on its unlock with a PIN kept, then the same device confirming with the PIN
test("per-device Confirm with screens, for the walkthrough", async ({ browser }) => {
  test.skip(!process.env.SHOTS, "only when taking the walkthrough's screenshots");
  test.setTimeout(180_000);
  for (const look of ["light", "dark", "daylight"] as const) {
    const page = await device(browser, newKey());
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: look === "dark" ? "dark" : "light" });
    await page.addInitScript((daylight) => { if (window === window.top) localStorage.setItem("parachute.screen.v1", daylight ? "daylight" : "theme"); }, look === "daylight");
    const shot = (name: string) => security(page).screenshot({ path: `${process.env.SHOTS}/${name}-${look}.png`, animations: "disabled" });
    try {
      await page.goto("/settings/device");
      await setPin(page, "246810");
      await page.mouse.move(0, 0);
      await shot("01-unlock-pin-kept");
      await group(page, "Confirm with").getByRole("button", { name: "Parachute PIN" }).click();
      await pinSheet(page).getByLabel("Your Parachute PIN", { exact: true }).fill("246810");
      await pinSheet(page).getByRole("button", { name: "Continue" }).click();
      await expect(security(page).getByRole("status")).toContainText("now confirms");
      await page.mouse.move(0, 0);
      await shot("02-confirm-with-pin");
    } finally {
      await page.context().close();
      for (const t of SETUP_TAGS) for (const n of await tagged(t)) await api(hubState(), "DELETE", `notes/${n.id}`);
    }
  }
});

// The walkthrough's screens (SHOTS=walkthrough/t765-phase2): at 390 px, in Light, Dark and Daylight
test("the PIN's screens, for the walkthrough", async ({ browser }) => {
  test.skip(!process.env.SHOTS, "only when taking the walkthrough's screenshots");
  test.setTimeout(180_000);
  for (const look of ["light", "dark", "daylight"] as const) {
    const page = await device(browser, newKey());
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: look === "dark" ? "dark" : "light" });
    await page.addInitScript((daylight) => { if (window === window.top) localStorage.setItem("parachute.screen.v1", daylight ? "daylight" : "theme"); }, look === "daylight");
    const shot = (name: string) => page.screenshot({ path: `${process.env.SHOTS}/${name}-${look}.png`, animations: "disabled" });
    try {
      await page.goto("/settings/device");
      await unlockPasses(page, true);
      await security(page).getByRole("heading", { name: "Security" }).scrollIntoViewIfNeeded();
      await shot("01-security-no-pin");
      await security(page).getByRole("button", { name: "Set a PIN" }).click();
      const s = page.getByRole("dialog", { name: "Set a Parachute PIN" });
      await s.getByLabel("New PIN", { exact: true }).fill("2468101");
      await shot("02-set-pin-step1");
      await s.getByRole("button", { name: "Next" }).click();
      await s.getByLabel("New PIN, again").fill("2468100");
      await s.getByRole("button", { name: "Save PIN" }).click();
      await expect(s.getByRole("alert")).toBeVisible();
      await s.getByLabel("New PIN, again").fill("246");
      await shot("03-set-pin-step2-mismatch");
      await s.getByLabel("New PIN, again").fill("2468101");
      await s.getByRole("button", { name: "Save PIN" }).click();
      await expect(security(page).getByRole("status")).toBeVisible();
      await group(page, "Confirm with").getByRole("button", { name: "Parachute PIN" }).click();
      await pinSheet(page).getByLabel("Your Parachute PIN", { exact: true }).fill("2468101");
      await pinSheet(page).getByRole("button", { name: "Continue" }).click();
      await expect(security(page).getByRole("status")).toContainText("now confirms");
      await group(page, "Lock after").getByRole("button", { name: "5 min", exact: true }).click();
      await expect(security(page).getByRole("status")).toContainText("Kept");
      await security(page).getByRole("heading", { name: "Security" }).scrollIntoViewIfNeeded();
      await shot("04-security-pin-on");
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await shot("04b-security-pin-row");
      // the PIN sheet as any gate shows it (here: a looser lock)
      await group(page, "Lock after").getByRole("button", { name: "Off" }).click();
      await pinSheet(page).getByLabel("Your Parachute PIN", { exact: true }).fill("1357");
      await shot("05-pin-sheet");
      await pinSheet(page).getByRole("button", { name: "Cancel" }).click();
      await security(page).getByRole("button", { name: "Lock now" }).click();
      await expect(locked(page)).toBeVisible();
      await locked(page).getByLabel("Your Parachute PIN", { exact: true }).fill("000000");
      await locked(page).getByRole("button", { name: "Unlock" }).click();
      await expect(locked(page).getByRole("alert")).toBeVisible();
      await locked(page).getByLabel("Your Parachute PIN", { exact: true }).fill("24681");
      await shot("06-idle-lock");
      await locked(page).getByRole("button", { name: "Forgot your PIN?" }).click();
      await expect(locked(page).getByRole("form", { name: "Set a new PIN with your recovery key" })).toBeVisible();
      await shot("07-forgot-pin");
    } finally {
      await page.context().close();
      for (const t of SETUP_TAGS) for (const n of await tagged(t)) await api(hubState(), "DELETE", `notes/${n.id}`);
    }
  }
});
