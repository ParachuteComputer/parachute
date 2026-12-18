// F-06 & T-668 Phase 3.2 browser verification:
// 1. Real Chromium offline reload: registers /sw.js, caches the app shell + hashed /assets/*, purges any legacy
//    parachute-app caches, then goes offline (`context.setOffline(true)`) and reloads — verifying the cached
//    Parachute app shell renders cleanly instead of dropping to the browser's offline error page.
// 2. Settings → Notifications browser Web Push UI renders cleanly across Light, Dark, and Daylight themes
//    with zero horizontal overflow and zero shadows/motion on Daylight.
import { expect, test } from "./test";

test("offline web reload serves the cached Parachute shell cleanly (F-06)", async ({ browser, baseURL }) => {
  test.setTimeout(60_000);
  const origin = baseURL ?? "http://localhost:4173";
  // the worker runs here (the other specs block it: playwright.config.ts)
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "allow" });
  const page = await context.newPage();
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));

  try {
    // 1. Seed a legacy parachute-app cache on the origin before loading the app so /sw.js activate purges it.
    await page.goto(`${origin}/sw.js`, { waitUntil: "domcontentloaded" });
    await page.evaluate(async () => {
      const legacy = await caches.open("parachute-app-legacy");
      await legacy.put("/legacy", new Response("old"));
    });

    // Online visit: let /sw.js register, activate, purge legacy caches, and cache the shell + assets. The worker loads
    // the tab again when it drops an old app's cache, as the older stub did.
    await page.goto(`${origin}/`, { waitUntil: "networkidle" });

    // Wait for the real service worker to be active and controlling the page.
    await expect
      .poll(async () => page.evaluate(async () => {
        const reg = await navigator.serviceWorker.ready;
        return Boolean(reg.active && navigator.serviceWorker.controller);
      }).catch(() => false), { timeout: 15_000 }) // (dropping the old app's cache loads its tab again: a navigation)
      .toBe(true);

    // Wait for the shell cache to hold `/` and at least one `/assets/*` bundle, with legacy cache purged.
    await expect
      .poll(async () => page.evaluate(async () => {
        const names = await caches.keys();
        const shell = await caches.open("parachute-shell-v1");
        const keys = (await shell.keys()).map((r) => new URL(r.url).pathname);
        return {
          hasLegacyCache: names.includes("parachute-app-legacy"),
          hasShellCache: names.includes("parachute-shell-v1"),
          hasRoot: keys.includes("/"),
          assetCount: keys.filter((p) => p.startsWith("/assets/")).length,
        };
      }).catch(() => null), { timeout: 15_000 })
      .toMatchObject({ hasLegacyCache: false, hasShellCache: true, hasRoot: true });

    const assetCount = await page.evaluate(async () => {
      const shell = await caches.open("parachute-shell-v1");
      return (await shell.keys()).map((r) => new URL(r.url).pathname).filter((p) => p.startsWith("/assets/")).length;
    });
    expect(assetCount).toBeGreaterThan(0);

    await page.waitForLoadState("networkidle");
    await expect(page.locator("main")).toBeVisible({ timeout: 10_000 });

    // A notification tap with the app open: the worker asks the page to go there (sw.js posts OPEN), and the app routes
    // in place, no page load (a marker on window survives) and Back returns.
    const here = page.url();
    await page.evaluate(() => {
      (window as unknown as { kept?: number }).kept = 1;
      navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { type: "OPEN", path: "/settings/notifications" } }));
    });
    await expect(page.getByRole("heading", { name: "This device" })).toBeVisible({ timeout: 10_000 });
    expect(new URL(page.url()).pathname).toBe("/settings/notifications");
    expect(await page.evaluate(() => (window as unknown as { kept?: number }).kept)).toBe(1);
    await page.goBack();
    await expect.poll(() => page.url()).toBe(here);

    // 2. Go completely offline and reload the page!
    await context.setOffline(true);
    await page.reload({ waitUntil: "domcontentloaded" });

    // Must render Parachute's app shell (NOT Chromium's offline error page).
    expect(page.url()).toContain(origin);
    await expect(page.locator("#root")).not.toBeEmpty({ timeout: 10_000 });
    await expect(page.locator("main")).toBeVisible({ timeout: 10_000 });

    // Navigating to an SPA route while still offline also serves the cached app shell cleanly.
    await page.goto(`${origin}/settings/notifications`, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "This device" })).toBeVisible({ timeout: 10_000 });
    expect(pageErrors).toEqual([]);
  } finally {
    await context.setOffline(false).catch(() => {});
    await context.close();
  }
});

test("Settings → Notifications browser Web Push renders cleanly across Light, Dark, and Daylight", async ({ browser, baseURL }) => {
  test.setTimeout(60_000);
  const origin = baseURL ?? "http://localhost:4173";
  const hub = "https://hub.example";
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  // headless Chromium answers "denied" whatever the context grants: a browser that hasn't been asked yet shows Turn on
  await page.addInitScript(() => { Object.defineProperty(Notification, "permission", { get: () => "default" }); });

  // Stub hub push routes so MyDevices / Mutes render alongside BrowserPush without needing external network.
  await page.route(`${hub}/account/push/**`, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/account/push/devices") {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ devices: [] }) });
    }
    if (url.pathname === "/account/push/mutes") {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ mutes: [] }) });
    }
    return route.fulfill({ status: 404, contentType: "application/json", body: "{}" });
  });

  try {
    // Seed a signed-in owned vault so the full Notifications screen renders in browser mode.
    await page.goto(`${origin}/`, { waitUntil: "domcontentloaded" });
    await page.evaluate((issuer) => {
      localStorage.setItem("parachute.vaults.v1", JSON.stringify([{
        key: `${issuer}#kitchen`,
        issuer,
        vault: "kitchen",
        tokenEndpoint: `${issuer}/oauth/token`,
        clientId: "c1",
        accessToken: "tok",
        scope: "vault:kitchen:write",
        addedAt: "2026-12-16T00:00:00Z",
      }]));
      localStorage.setItem("parachute.whose.v1", JSON.stringify({ whose: { [`${issuer} kitchen`]: "mine" }, ask: [] }));
    }, hub);

    const modes = [
      { name: "light", colorScheme: "light" as const, screen: "theme" as const },
      { name: "dark", colorScheme: "dark" as const, screen: "theme" as const },
      { name: "daylight", colorScheme: "light" as const, screen: "daylight" as const },
    ];

    for (const mode of modes) {
      await page.emulateMedia({ colorScheme: mode.colorScheme });
      await page.evaluate((screen) => {
        if (screen === "daylight") localStorage.setItem("parachute.screen.v1", "daylight");
        else localStorage.removeItem("parachute.screen.v1");
      }, mode.screen);

      await page.goto(`${origin}/settings/notifications`, { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("heading", { name: "This device" })).toBeVisible({ timeout: 10_000 });
      await expect(page.getByRole("button", { name: "Turn on notifications on this device" })).toBeVisible();
      await expect(page.getByRole("radio", { name: /Sender only/ })).toBeVisible();
      await expect(page.getByRole("heading", { name: "My devices" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Muted" })).toBeVisible();

      const metrics = await page.evaluate(() => {
        const root = document.documentElement;
        const bodyStyle = getComputedStyle(document.body);
        const btn = document.querySelector("button.primary");
        const btnStyle = btn ? getComputedStyle(btn) : null;
        return {
          scrollWidth: root.scrollWidth,
          innerWidth: window.innerWidth,
          daylight: root.dataset.daylight,
          bg: bodyStyle.backgroundColor,
          btnShadow: btnStyle?.boxShadow ?? "none",
          tSheet: getComputedStyle(root).getPropertyValue("--t-sheet").trim(),
        };
      });

      expect(metrics.scrollWidth, `${mode.name}: no horizontal overflow`).toBeLessThanOrEqual(metrics.innerWidth);
      if (mode.name === "light") {
        expect(metrics.daylight).toBe("false");
        expect(metrics.bg).toBe("rgb(251, 247, 239)");
      } else if (mode.name === "dark") {
        expect(metrics.daylight).toBe("false");
        expect(metrics.bg).not.toBe("rgb(251, 247, 239)");
      } else if (mode.name === "daylight") {
        expect(metrics.daylight).toBe("true");
        expect(metrics.bg).toBe("rgb(255, 255, 255)");
        expect(metrics.btnShadow).toBe("none");
        expect(metrics.tSheet).toBe("0ms");
      }
    }
  } finally {
    await context.close();
  }
});
