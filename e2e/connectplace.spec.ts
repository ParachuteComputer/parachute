// Connect an AI is a setting, not an applet (T-476, Aaron 11-23: "I even see 'Connect your AI' listed as an applet,
// which itself is a bit confusing to me"), and since T-582 a plain screen of the app's own at /connect, with no applet
// frame: Settings → Your AI opens it. Vault opens with no line about it at its top. Addresses made before T-582 for
// Parachute's retired applets (Connect, Recorder, Notes, Home, Journal) land where their work is now.
import { expect, test } from "./test";
import { ui } from "./helpers";
import { api, hubState, VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });

const official = (name: string) => new RegExp(`/v/${VAULT}/a/parachute%3A${name}(\\?|$)`);

test("Connect an AI: not in the list of applets; in Settings, where a tap opens the app's own screen", async ({ page }) => {
  await page.goto("/applets");
  const list = ui(page).getByRole("list", { name: "From Parachute" });
  await expect(list.getByRole("link", { name: /^Capture/ })).toBeVisible();
  await expect(list.getByRole("link", { name: /^(Connect|Journal|Recorder|Notes|Home)\b/ })).toHaveCount(0);
  await expect(ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Connect/ })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Bar" }).getByRole("link", { name: /Connect/ })).toHaveCount(0);

  await page.goto("/settings/ai");
  await page.getByRole("button", { name: /^Connect an AI/ }).click();
  await expect(page).toHaveURL(/\/connect$/);
  await expect(page.getByRole("heading", { level: 1, name: "Connect an AI" })).toBeVisible();
  // the shell's screen: no applet frame, the address to copy and how to add it to each AI
  await expect(page.locator("iframe.applet-frame:visible")).toHaveCount(0);
  const addresses = page.getByRole("region", { name: /^(Your address for AIs|Your vaults' addresses)$/ });
  await expect(addresses).toContainText("/mcp");
  await expect(addresses.getByRole("button", { name: /^Copy the address of / }).first()).toBeVisible();
  for (const ai of ["Claude", "ChatGPT", "Gemini"]) await expect(page.getByRole("region", { name: ai })).toBeVisible();
  await expect(page.getByRole("region", { name: "Gemini" })).toContainText("Add a custom app");
});

test("Vault opens with no line about connecting an AI", async ({ page }) => {
  await page.goto("/vault");
  await expect(page.frameLocator('iframe.applet-frame[title="Vault"]:visible').getByRole("searchbox", { name: /^Search / }).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Your AI isn't connected yet")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Connect it" })).toHaveCount(0);
});

test("an address of a retired one of Parachute's own lands where its work is now", async ({ page }) => {
  await page.goto(`/v/${VAULT}/a/parachute%3Aconnect`);
  await expect(page).toHaveURL(/\/connect$/);
  await expect(page.getByRole("heading", { level: 1, name: "Connect an AI" })).toBeVisible();

  await page.goto(`/v/${VAULT}/a/parachute%3Arecorder`);
  await expect(page).toHaveURL(official("capture"));
  await expect(page.frameLocator("iframe.applet-frame:visible").getByRole("heading", { name: "Capture", exact: true })).toBeVisible({ timeout: 30_000 });

  for (const name of ["notes", "home", "journal"]) {
    await page.goto(`/v/${VAULT}/a/parachute%3A${name}`);
    await expect(page, name).toHaveURL(official("vault"));
  }
  await expect(page.frameLocator('iframe.applet-frame[title="Vault"]:visible').getByRole("searchbox", { name: /^Search / }).first()).toBeVisible({ timeout: 30_000 });
  // and Journal's own address before it loaded from the Parachute source
  await page.goto("/journal");
  await expect(page).toHaveURL(official("vault"));
});

test("a saved bar that names retired ones opens: Connect is the app's screen, Recorder is Capture, the rest are left out or are Vault, once", async ({ page }) => {
  const tagged = async (tag: string) => (await api(hubState(), "GET", `notes?tag=${tag}&limit=50`)) as { id: string }[];
  for (const t of ["parachute-settings", "parachute-setup", "parachute-bundle", "parachute-app"]) for (const n of await tagged(t)) await api(hubState(), "DELETE", `notes/${n.id}`);
  const settings = await api(hubState(), "POST", "notes", { path: "Parachute/Settings", content: "settings", tags: ["parachute-settings"], metadata: { parachute: { bundle: "old-bar" } } }) as { id: string };
  const bundle = await api(hubState(), "POST", "notes", { path: "Parachute/Bundles/old-bar", content: "a bar saved before T-582", tags: ["parachute-bundle"], metadata: { bundle: {
    contract: 1, id: "old-bar", name: "Old bar", look: "notes", publishers: [{ url: "https://parachute.computer/applets/", applets: ["notes", "journal", "recorder", "vault", "connect", "home"] }],
    bar: [{ screen: "home" }, { shipped: "journal" }, { shipped: "recorder" }, { shipped: "notes" }, { shipped: "home" }, { screen: "connect" },
      // pins of retired ones: Recorder's is Capture's place, Notes' and Journal's Vault's, each shown once
      { vault: VAULT, applet: "parachute:recorder" }, { vault: VAULT, applet: "parachute:notes" }, { vault: VAULT, applet: "parachute:journal" }] } } }) as { id: string };
  try {
    await page.goto("/");
    const bar = page.getByRole("navigation", { name: "Bar" });
    await expect(bar.getByRole("link")).toHaveText([/Vault/, /Capture/, /Connect/, /Applets/, /Settings/], { timeout: 30_000 });
    await bar.getByRole("link", { name: "Connect" }).click();
    await expect(page).toHaveURL(/\/connect$/);
    await expect(page.getByRole("heading", { level: 1, name: "Connect an AI" })).toBeVisible();
    await bar.getByRole("link", { name: "Capture" }).click();
    await expect(page.frameLocator("iframe.applet-frame:visible").getByRole("heading", { name: "Capture", exact: true })).toBeVisible({ timeout: 30_000 });
  } finally {
    for (const id of [bundle.id, settings.id]) await api(hubState(), "DELETE", `notes/${id}`).catch(() => {});
  }
});
