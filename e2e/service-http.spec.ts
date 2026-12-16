// HTTP service capabilities beyond basic NIP-98 (e2e/services.spec.ts):
//   1. Token-authenticated HTTP service (auth: "token"): the person gives the app a token in Settings (never the
//      applet); the shell adds `Authorization: Bearer <token>` on each request and the applet never sees the token.
//   2. Approval-signed HTTP ops (`approve: { field, ops }`): high-risk op requires a tap + device unlock before the
//      approval key signs it; a cancelled unlock sends nothing and cools down before retry; a second approve inside one
//      tap's few seconds is asked on the shell's own sheet (T-765).
import { createServer } from "node:http";
import { expect, test, type Page } from "./test";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { api, hubState, record, VAULT } from "./hub";
import { ui } from "./helpers";
import { cors, listen, startHttp } from "./services/servers";

test.use({ storageState: "e2e/.signed-in.json" });

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const sk = generateSecretKey();
const me = getPublicKey(sk);
const withKey = (page: Page) => page.addInitScript((k) => { if (window === window.top) (window as unknown as { __parachuteE2EKey: string }).__parachuteE2EKey = k; }, hex(sk));
const frame = (page: Page) => page.frameLocator("iframe.applet-frame:visible");

test("http token service: the token is given to the app in Settings, never the applet, and reaches the server", async ({ page }) => {
  test.setTimeout(90_000);
  const SECRET = `tok-${Date.now().toString(36)}-secret`;
  const seenAuth: (string | undefined)[] = [];
  const server = createServer((req, res) => {
    if (cors(req, res)) return;
    seenAuth.push(req.headers.authorization);
    if (req.headers.authorization !== `Bearer ${SECRET}`) {
      res.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ error: "missing token" }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, greeting: "Hello from token server" }));
  });
  const port = await listen(server);
  const origin = `http://127.0.0.1:${port}`;
  const host = new URL(origin).host;

  const body = `import { useEffect, useState } from "react";
import { Page, services } from "parachute";
export default function TokenProbe() {
  const [out, setOut] = useState("loading");
  useEffect(() => {
    void services.fetch("api", "hello", { as: "json" }).then(
      (r) => setOut(r.status === 200 ? String((r.body as { greeting?: string })?.greeting ?? "ok") : \`status:\${r.status}\`),
      (e) => setOut(\`err:\${String((e as Error)?.message ?? e)}\`),
    );
  }, []);
  return <Page title="Token probe"><p id="out">{out}</p></Page>;
}
`;
  await withKey(page);
  const note = await record(hubState(), "create", {
    path: "Applets/Token probe", extension: "tsx", tags: ["applet"], body,
    fields: { applet: { contract: 2, id: "token-probe", name: "Token probe", glyph: "⚷" }, services: [{ id: "api", kind: "http", url: `${origin}/api/`, auth: "token" }] },
  });
  try {
    const open = async () => {
      await page.goto(`/v/${VAULT}?with=vault`);
      await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Token probe/ }).click();
    };
    await open();
    const card = page.getByRole("region", { name: /asking for access/ });
    await expect(card).toContainText(`Use a token you give it for ${host} on this device`);
    await page.getByRole("button", { name: "Allow" }).click();
    // Before a token is set, the applet gets 401 or not_granted (no token sent)
    await expect(frame(page).locator("#out")).toHaveText(/^(status:401|err:)/, { timeout: 20_000 });
    expect(seenAuth.every((a) => a !== `Bearer ${SECRET}`)).toBe(true);

    // Give the app the token in Settings
    await page.goto("/settings/applets");
    await page.getByRole("button", { name: "Give it a token" }).click();
    const tokenField = page.getByLabel(`Token for ${host} on this device`);
    await tokenField.fill(SECRET);
    await page.locator("form", { has: tokenField }).getByRole("button", { name: "Keep it" }).click();
    await expect(page.getByText(`A token for ${host} on this device is kept here.`)).toBeVisible();

    // Reopen: the shell attaches the token and the applet receives the response, never the token
    await open();
    await expect(frame(page).locator("#out")).toHaveText("Hello from token server", { timeout: 20_000 });
    expect(seenAuth).toContain(`Bearer ${SECRET}`);
    expect(await frame(page).locator("body").innerText()).not.toContain(SECRET);
  } finally {
    await api(hubState(), "DELETE", `notes/${note.id}`).catch(() => {});
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test("http approve op: asks device unlock on tap, refuses on cancel + cooldown, then signs with approval key", async ({ page }) => {
  test.setTimeout(90_000);
  const http = await startHttp();
  const host = new URL(http.origin).host;
  const body = `import { useState } from "react";
import { Button, Page, services } from "parachute";
export default function ApproveProbe() {
  const [out, setOut] = useState("idle");
  const go = async () => {
    try {
      const r = await services.fetch("gw", "op", { method: "POST", body: JSON.stringify({ op: "send.approve", id: "1" }), headers: { "content-type": "application/json" }, as: "json" });
      setOut(\`ok:\${r.status}:\${(r.body as { pubkey?: string })?.pubkey ?? ""}\`);
    } catch (e) {
      setOut(\`err:\${String((e as Error)?.message ?? e)}\`);
    }
  };
  return <Page title="Approve probe"><Button onClick={() => void go()}>Approve op</Button><p id="out">{out}</p></Page>;
}
`;
  await withKey(page);
  const note = await record(hubState(), "create", {
    path: "Applets/Approve probe", extension: "tsx", tags: ["applet"], body,
    fields: {
      applet: { contract: 2, id: "approve-probe", name: "Approve probe", glyph: "✓" },
      services: [{ id: "gw", kind: "http", url: `${http.origin}/gw/`, auth: "nip98", approve: { field: "op", ops: ["send.approve"] } }],
    },
  });
  try {
    await page.goto(`/v/${VAULT}?with=vault`);
    await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Approve probe/ }).click();
    const card = page.getByRole("region", { name: /asking for access/ });
    await expect(card).toContainText(`High risk. With your key: sign its send.approve requests to ${host} on this device with your approval key`);
    await page.getByRole("button", { name: "Allow" }).click();

    const unlocks = () => page.evaluate(() => (window as unknown as { __parachuteE2EUnlocks?: string[] }).__parachuteE2EUnlocks ?? []);
    const setUnlock = (v: "pass" | "cancel") => page.evaluate((x) => { (window as unknown as { __parachuteE2EUnlock?: string }).__parachuteE2EUnlock = x; }, v);
    const app = frame(page);

    // Cancelled unlock: nothing sent
    await setUnlock("cancel");
    await app.getByRole("button", { name: "Approve op" }).click();
    await expect(app.locator("#out")).toContainText("The device unlock was cancelled or failed", { timeout: 15_000 });
    expect(await unlocks()).toEqual(["approve send.approve"]);
    expect(http.seen.length).toBe(0);

    // Immediate retry, just after that cancelled unlock: nothing asks again for the tap's few seconds (no sheet, no unlock)
    await setUnlock("pass");
    await app.getByRole("button", { name: "Approve op" }).click();
    await expect(app.locator("#out")).toContainText("Tap again in a moment", { timeout: 15_000 });
    expect(http.seen.length).toBe(0);

    // After cooldown, with unlock passing, request is signed and reaches the server
    await page.waitForTimeout(5_100);
    await app.getByRole("button", { name: "Approve op" }).click();
    await expect(app.locator("#out")).toHaveText(`ok:200:${me}`, { timeout: 15_000 });
    expect(await unlocks()).toEqual(["approve send.approve", "approve send.approve"]);
    expect(http.seen.filter((s) => s.url.endsWith("/gw/op") && !s.error)).toHaveLength(1);

    // Again at once, inside that tap's 5 seconds: no wait. The shell asks on its own sheet (the op as the applet named
    // it, and the host), starting on Cancel; its Approve pays for this one
    await app.getByRole("button", { name: "Approve op" }).click();
    const another = page.getByRole("dialog", { name: "Approve probe asks" });
    await expect(another).toContainText(`Approve send.approve at ${host}, signed with your approval key.`);
    await expect(another.getByRole("button", { name: "Cancel" })).toBeFocused();
    // SHOTS: a folder for the walkthrough's pictures
    // over the whole app, its bar too (the scrim, not the bar, is at the foot of the screen)
    expect(await page.evaluate(() => !!document.elementFromPoint(innerWidth / 2, innerHeight - 4)?.closest(".approval-scrim"))).toBe(true);
    // Approve held for its 0.7 s, then it counts
    await expect(another.getByRole("button", { name: "Approve", exact: true })).toHaveAttribute("aria-disabled", "false");
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/01-approval-sheet.png` });
    expect(http.seen.filter((s) => s.url.endsWith("/gw/op") && !s.error)).toHaveLength(1);
    await another.getByRole("button", { name: "Approve" }).click();
    await expect.poll(() => http.seen.filter((s) => s.url.endsWith("/gw/op") && !s.error).length, { timeout: 15_000 }).toBe(2);
    expect(await unlocks()).toHaveLength(3);

    // And once more: Cancel on the sheet sends nothing, and the retry at once is refused in plain words (no nagging)
    await app.getByRole("button", { name: "Approve op" }).click();
    await another.getByRole("button", { name: "Cancel" }).click();
    await expect(app.locator("#out")).toContainText("Cancelled: nothing was sent.", { timeout: 15_000 });
    await app.getByRole("button", { name: "Approve op" }).click();
    await expect(app.locator("#out")).toContainText("Tap again in a moment", { timeout: 15_000 });
    await expect(another).toBeHidden();
    expect(http.seen.filter((s) => s.url.endsWith("/gw/op") && !s.error)).toHaveLength(2);
    expect(await unlocks()).toHaveLength(3);

    // At level none (Tap only) nothing is on screen to confirm it, so Rust refuses until Parachute's sheet is pressed
    // (levels.rs NEEDS_PRESS): a fresh tap opens the sheet, Approve on it sends, and no unlock is asked
    await page.evaluate(() => {
      const k = JSON.parse(sessionStorage.getItem("parachute.e2e.levels") ?? "null") ?? { since: 0, passcode: null, last: Date.now(), locked: false };
      sessionStorage.setItem("parachute.e2e.levels", JSON.stringify({ ...k, levels: { approvals: "none", code: "unlock", join: "passcode", idle: 0 } }));
    });
    await page.waitForTimeout(5_100);
    await app.getByRole("button", { name: "Approve op" }).click();
    await expect(another).toContainText(`Approve send.approve at ${host}, signed with your approval key.`);
    expect(http.seen.filter((s) => s.url.endsWith("/gw/op") && !s.error)).toHaveLength(2);
    const approveIt = another.getByRole("button", { name: "Approve", exact: true });
    await expect(approveIt).toHaveAttribute("aria-disabled", "false");
    await approveIt.click();
    await expect.poll(() => http.seen.filter((s) => s.url.endsWith("/gw/op") && !s.error).length, { timeout: 15_000 }).toBe(3);
    expect(await unlocks()).toHaveLength(3);
  } finally {
    await api(hubState(), "DELETE", `notes/${note.id}`).catch(() => {});
    await http.close();
  }
});
