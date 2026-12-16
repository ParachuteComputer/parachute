// The web build as a hosted page (T-476, docs/HOSTING.md): served the way Parachute Cloud serves it. A small server
// here stands in for Cloud's identity worker: the built files at the root, the app's page for every address the host
// doesn't keep for itself, the policy from dist/hosted.json on every answer, `/vault` and `/mcp` kept by the host, and
// /.well-known/parachute-account on the page's own origin naming the hub people sign in to (as my.parachute.computer
// names cloud.parachute.computer). Against that: the first screen has nothing to type, the sign-in comes back to
// /oauth/callback on the host, applets run under the host's policy, a reload on any address stays in the app, and the
// console's `/?add=<vault address>` links go to the vault with one ask.
// (What only real Cloud can show is walked on its staging: its name on Cloud's consent page, a vault host apart from
// the sign-in host.)
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "./test";
import { api, hubState, VAULT } from "./hub";
import { approveUntilBack } from "./helpers";
import { startCloudDoor, type CloudDoor } from "./cloudDoor";

// the hub's own sign-in is kept from the setup (no password here: the hub takes few of those in a row)
test.use({ storageState: "e2e/.hub-session.json" });

let door: CloudDoor, origin = "", seen: string[] = [];
test.beforeAll(async () => { door = await startCloudDoor(); origin = door.origin; seen = door.seen; });
test.afterAll(async () => { await door.close(); });

const vaultUi = (page: Page) => page.frameLocator("iframe.applet-frame:visible");
const errors = (page: Page) => { const out: string[] = []; page.on("console", (m) => { if (m.type() === "error" && /Content Security Policy|Refused to/.test(m.text())) out.push(m.text().slice(0, 200)); }); return out; };

test("served by a Parachute: nothing to type, sign in there, and Vault runs under the host's policy; a reload stays in the app", async ({ page }) => {
  test.setTimeout(120_000);
  const refused = errors(page);
  const hub = hubState();
  // an applet's address opened before any sign-in (a link copied to a new phone, 11-29 walk: a blank page): the first
  // screen, as at the root
  await page.goto(`${origin}/v/${VAULT}/a/parachute%3Avault`);
  await expect(page.getByText("Your notes on Parachute Cloud, in your browser.")).toBeVisible();
  await page.goto(`${origin}/`);
  // the host said which Parachute this is: no address to type, no "whose is it"
  await expect(page.getByText("Your notes on Parachute Cloud, in your browser.")).toBeVisible();
  await expect(page.getByLabel("Your Parachute's address")).toHaveCount(0);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => u.origin === hub.origin);
  await approveUntilBack(page, hub.origin, origin, async (p) => { const home = p.getByRole("radio", { name: VAULT, exact: true }); if (await home.count()) await home.check(); });
  // the sign-in came back to the host's own /oauth/callback, which answered with the app's page
  expect(seen).toContain("GET /oauth/callback");

  // Vault, an applet in a sealed frame, runs under the policy the host sent
  await page.goto(`${origin}/v/${VAULT}/a/parachute%3Avault`);
  await expect(vaultUi(page).getByRole("heading", { level: 1 })).toBeVisible({ timeout: 20_000 });
  // a reload on an applet's address, and on a note's, is still the app
  await page.reload();
  await expect(vaultUi(page).getByRole("heading", { level: 1 })).toBeVisible({ timeout: 20_000 });
  const welcome = (await api(hub, "GET", "notes?id=Welcome")).id as string;
  await page.goto(`${origin}/v/${VAULT}/n/${welcome}`);
  await expect(vaultUi(page).getByRole("article", { name: "Welcome" })).toBeVisible({ timeout: 20_000 });
  // nothing the app needs was refused by the host's policy. (The seal's own self-test is refused on purpose, and says so
  // in the console: a probe inside a sealed frame trying a made-up address, a frame of its own and a blob. Those name
  // `connect-src` or `frame-src` and never the hub or this page.)
  const needed = [...new Set(refused)].filter((m) => /script-src|style-src|font-src|img-src|media-src|default-src|Refused to (?:execute|apply|load the (?:script|stylesheet|font|image))/.test(m)
    || [hub.origin, origin].some((o) => (/(?:Connecting to|Framing|load) '([^']+)'/.exec(m)?.[1] ?? "").startsWith(o)) || /Framing 'about:/.test(m));
  expect(needed).toEqual([]);
  expect(refused.some((m) => /selftest/.test(m)), "the self-test ran under the host's policy, and its probe was refused").toBe(true);

  // the host keeps /vault and /mcp for itself: a page load there never reaches the app, and nothing in the app led there
  expect((await page.request.get(`${origin}/vault`)).status()).toBe(503);
  expect(seen.filter((s) => /^GET \/(vault|mcp)(\/|$)/.test(s))).toEqual(["GET /vault"]);
});

// T-476 gptsim, the first day on Cloud: the AI's link to the applet it made, tapped on a device not signed in yet. Sign
// in, the card, one Allow, and the applet is open: no "is ready to open › Open" after the Allow
test("on Cloud, an AI's link to its applet on a new device: sign in, Allow, and it is open", async ({ browser }) => {
  test.setTimeout(150_000);
  const hub = hubState();
  const id = (await api(hub, "GET", `notes?id=${encodeURIComponent("Applets/Recipes")}`)).id as string;
  const ctx = await browser.newContext({ storageState: "e2e/.hub-session.json", viewport: { width: 412, height: 860 } });
  const page = await ctx.newPage();
  try {
    await page.goto(`${origin}/v/${VAULT}/a/${id}`);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL((u) => u.origin === hub.origin);
    await approveUntilBack(page, hub.origin, origin, async (p) => { const home = p.getByRole("radio", { name: VAULT, exact: true }); if (await home.count()) await home.check(); }, `/v/${VAULT}/a/${id}`);
    await page.getByRole("button", { name: "Allow" }).click({ timeout: 60_000 });
    await expect(vaultUi(page).getByRole("heading", { name: "Recipe box" })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("button", { name: /^Open Recipe box$/ })).toHaveCount(0);
  } finally { await ctx.close(); }
});

test("the console's links: /?add=<a vault's address> signs in for that vault with one ask; with redirect=/new it starts a note; held already, it just opens", async ({ page }) => {
  test.setTimeout(120_000);
  const hub = hubState();
  const add = encodeURIComponent(`${hub.origin}/vault/${VAULT}`);
  await page.goto(`${origin}/?add=${add}&redirect=${encodeURIComponent("/new")}`);
  // straight to the hub: one consent, for that vault alone (no listing first)
  await page.waitForURL((u) => u.origin === hub.origin);
  // Back from the hub's page stays back: the first screen, on a plain address (it sent the person forward again)
  await page.goBack();
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  await expect(page).toHaveURL(`${origin}/`);
  // a No on the hub, with nothing held: said, and the way on is the first screen (not an address inside a vault)
  await page.goto(`${origin}/oauth/callback?error=access_denied&state=x`);
  await expect(page.getByRole("alert")).toContainText("You said no");
  await expect(page.getByRole("link", { name: "Go back" })).toHaveCount(0);
  // the link again, tapped afresh, asks again (nothing is kept in the tab that would stop it)
  await page.goto(`${origin}/?add=${add}&redirect=${encodeURIComponent("/new")}`);
  await page.waitForURL((u) => u.origin === hub.origin);
  const asked = await approveUntilBack(page, hub.origin, origin, undefined, `/v/${VAULT}/a/parachute%3Avault`);
  expect(asked).toBe(1);
  // "Write a note": a new note is open (a page that just loaded can't take the caret for itself: one tap, then type)
  const box = vaultUi(page).getByRole("textbox", { name: "The note's words" });
  await expect(box).toBeVisible({ timeout: 20_000 });
  await expect(box).toHaveValue("");
  await box.click();
  await box.pressSequentially("Written from the console's link");
  // (a new note is made once its first line is finished: a line under it, or Done: T-601)
  await vaultUi(page).getByRole("button", { name: "Done" }).click();
  await expect.poll(async () => ((await api(hub, "GET", "notes?path_prefix=Notes%2F&include_content=true")) as { content?: string }[]).filter((n) => n.content === "Written from the console's link").length, { timeout: 10_000 }).toBe(1);
  const made = (await api(hub, "GET", "notes?path_prefix=Notes%2F&include_content=true")) as { id: string; content?: string }[];
  expect(made.filter((n) => n.content === "Written from the console's link")).toHaveLength(1);
  for (const n of made) if (n.content === "Written from the console's link") await api(hub, "DELETE", `notes/${n.id}`);

  // the same link again, signed in: no hub page, the vault opens
  await page.goto(`${origin}/?add=${add}`);
  await expect(page).toHaveURL(new RegExp(`/v/${VAULT}/a/parachute%3Avault\\?vault=${VAULT}`));
  // (the only vault this browser holds: its notes, headed Notes, with no vault words: T-476)
  await expect(vaultUi(page).getByRole("heading", { level: 1, name: "Notes" })).toBeVisible({ timeout: 20_000 });

  // a person on Parachute Simplified, whose home opens on Vault, taps "Write a note" in a new tab on a slow link: the
  // host says what it is only after the app has decided where to start. The link still acts (going home first dropped it).
  await page.evaluate((v) => localStorage.setItem("parachute.app.open.v1", JSON.stringify({ [v]: "simple" })), VAULT);
  const tab = await page.context().newPage();
  await tab.goto(`${origin}/`);
  await expect(tab).toHaveURL(new RegExp(`/v/${VAULT}/a/parachute%3Avault`));
  await tab.close();
  door.slow(2500);
  const slow = await page.context().newPage();
  try {
    await slow.goto(`${origin}/?add=${add}&redirect=${encodeURIComponent("/new")}`);
    await expect(slow).toHaveURL(/show=new/, { timeout: 15_000 });
    await expect(vaultUi(slow).getByRole("textbox", { name: "The note's words" })).toBeVisible({ timeout: 20_000 });
  } finally { door.slow(0); await slow.close(); }
  await page.evaluate(() => localStorage.removeItem("parachute.app.open.v1"));

  // an address that isn't one of this Parachute's vaults does nothing: the home, as a plain visit would show it
  await page.goto(`${origin}/?add=${encodeURIComponent("https://elsewhere.example/vault/x")}`);
  await expect(page).not.toHaveURL(/add=/);
  await expect(page).toHaveURL((u) => u.origin === origin && !/elsewhere/.test(u.href));
  await expect(page.locator("nav[aria-label=Bar]")).toBeVisible();
});

test("on Parachute Cloud, Settings › Your account says where a vault downloads in the app, and which links open the account page; Sharing sends there instead of asking the hub", async ({ page }) => {
  // (FINDINGS 2 and 7, T-476 sims: export, connected AIs and delete were only on that page, which nothing in the app led to.
  // Aaron 12-01: "if I click to download my data it brings me to a cloud console that is disconnected in style and flow".
  // T-700 P1-6: the download is on the vault's line in Settings › Vaults, on Cloud as on a Parachute of one's own)
  test.setTimeout(120_000);
  const hub = hubState();
  await page.goto(`${origin}/`);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => u.origin === hub.origin);
  await approveUntilBack(page, hub.origin, origin, async (p) => { const home = p.getByRole("radio", { name: VAULT, exact: true }); if (await home.count()) await home.check(); });
  await page.goto(`${origin}/settings/account`);
  const account = page.getByRole("group", { name: "Your account" });
  await expect(account).toBeVisible();
  // (SHOTS: a folder for the walkthrough's pictures)
  if (process.env.SHOTS) { await account.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${process.env.SHOTS}/a-01-settings-your-account.png` }); }

  // Download is done in the app, in one place: no link out and no second button here, a line that leads to Vaults
  await expect(account.getByRole("link", { name: "Download everything" })).toHaveCount(0);
  await expect(account.getByRole("button", { name: /Download/ })).toHaveCount(0);
  await account.getByRole("link", { name: "Vaults", exact: true }).click();
  await expect(page).toHaveURL(`${origin}/settings/vaults`);
  const row = page.locator("li.vault-row").filter({ has: page.locator(".vault-name", { hasText: new RegExp(`^${VAULT}$`) }) });
  await row.locator("summary").click();
  const button = row.getByRole("button", { name: `Download my vault: ${VAULT}` });
  await expect(button).toBeVisible();
  // (a hub before 0.9 has no export to give: there the app says so in a line, and still opens no other page)
  const has = (await fetch(`${hub.origin}/vault/${VAULT}/api/export`, { headers: { authorization: `Bearer ${hub.token}` } })).status !== 404;
  const pages = page.context().pages().length;
  if (has) {
    const [file] = await Promise.all([page.waitForEvent("download"), button.click()]);
    expect(file.suggestedFilename()).toMatch(new RegExp(`^${VAULT}-export-\\d{4}-\\d\\d-\\d\\d\\.tar$`));
    const bytes = readFileSync(await file.path());
    // a tar (its magic at 257), holding the vault's notes as Markdown files
    expect(bytes.subarray(257, 262).toString("latin1")).toBe("ustar");
    expect(bytes.includes(Buffer.from("Welcome.md"))).toBe(true);
    await expect(row.getByRole("status")).toHaveText(new RegExp(`^Your browser is saving ${VAULT}-export-\\d{4}-\\d\\d-\\d\\d\\.tar\\.$`));
  } else {
    // E2E_CORE_NEXT=1: this hub is a core that has the route (CI's 0.9 leg), so the download must run there: never this branch
    expect(process.env.E2E_CORE_NEXT, "this hub must have the export route").not.toBe("1");
    test.info().annotations.push({ type: "not exercised", description: "this hub has no export route (before 0.9): the download itself did not run" });
    await button.click();
    await expect(row.getByRole("alert")).toContainText(/(couldn't be made|doesn't offer a download)/);
  }
  expect(page.context().pages().length, "no other page opened").toBe(pages);
  expect(page.url()).toBe(`${origin}/settings/vaults`);
  if (process.env.SHOTS) { await row.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${process.env.SHOTS}/a-02-downloaded.png` }); }
  await page.goto(`${origin}/settings/account`);
  await expect(account).toBeVisible();

  // what only Cloud's page does is under a heading that says where the tap goes and how to come back
  // (the page that serves the app serves the account page too, my.parachute.computer/console: links out, in a new tab)
  const out = account.getByRole("group", { name: "On your Parachute Cloud account page" });
  await expect(out).toContainText("These open that page in a new tab. It is Parachute Cloud's own page, for your account. Come back here when you're done.");
  await expect(out.getByRole("link")).toHaveCount(3);
  for (const [name, href] of [["Connected AIs", `${origin}/console#connected`], ["Delete my account", `${origin}/console#delete`], ["A vault that isn't on this device", `${origin}/console#download`]]) {
    const link = out.getByRole("link", { name });
    await expect(link).toHaveAttribute("href", href);
    await expect(link).toHaveAttribute("target", "_blank");
  }
  const [tab] = await Promise.all([page.context().waitForEvent("page"), out.getByRole("link", { name: "Connected AIs" }).click()]);
  await expect.poll(() => tab.url()).toBe(`${origin}/console#connected`);
  await tab.close();

  // Vault › Sharing: no "Show them all" (it asked the hub for admin and still never listed what Cloud connects), one line
  // that goes to Settings › Your account
  await page.goto(`${origin}/v/${VAULT}/a/parachute%3Avault?vault=${VAULT}&show=sharing`);
  const ui = vaultUi(page);
  await expect(ui.getByRole("heading", { level: 1, name: "Sharing" })).toBeVisible({ timeout: 30_000 });
  await expect(ui.getByText(`The AIs and apps connected to ${VAULT} are on your account page`)).toBeVisible();
  await expect(ui.getByRole("button", { name: "Show them all" })).toHaveCount(0);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/a-03-sharing-on-cloud.png` });
  await ui.getByRole("button", { name: "Settings › Your account" }).click();
  await expect(page).toHaveURL(`${origin}/settings/account`);
  await expect(page.getByRole("group", { name: "Your account" })).toBeInViewport();
});
