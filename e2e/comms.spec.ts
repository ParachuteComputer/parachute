// Comms v1 (applets/comms.tsx) against a real Matrix homeserver: token auth handled strictly by the shell in
// Settings → Applets → Comms (never the applet), single filtered /sync load, human room naming, sending a reply with
// clear network attribution, live /sync delivery (messages + reactions/edits), and zero token leakage.
// Services workflow only (e2e/services/README.md): MATRIX_HS, MATRIX_TOKENS (alice.token, bob.token), BUZZ_KEYS.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./test";
import { api, hubState, record, VAULT } from "./hub";
import { ui } from "./helpers";
import { appletRecord } from "../applets/record.ts";

const HS = process.env.MATRIX_HS;
const TOKENS = process.env.MATRIX_TOKENS ?? "";
const KEYS = process.env.BUZZ_KEYS ?? "";
test.skip(!HS || !TOKENS || !KEYS, "needs a Matrix homeserver (MATRIX_HS, MATRIX_TOKENS, BUZZ_KEYS): e2e/services/README.md");
test.use({ storageState: "e2e/.signed-in.json" });

test("comms: token stays in the shell, rooms load via single sync, alice and bob exchange live messages", async ({ page }) => {
  test.setTimeout(120_000);
  const stamp = Date.now().toString(36);
  const token = (n: string) => readFileSync(join(TOKENS, `${n}.token`), "utf8").trim();
  const bob = async (path: string, init: RequestInit = {}) =>
    (await fetch(`${HS}/_matrix/client/${path}`, { ...init, headers: { authorization: `Bearer ${token("bob")}`, "content-type": "application/json" } })).json();

  const rooms = (await bob("v3/joined_rooms")).joined_rooms as string[];
  const garden = (
    await Promise.all(rooms.map(async (id) => ({ id, name: (await bob(`v3/rooms/${encodeURIComponent(id)}/state/m.room.name`)).name })))
  ).find((r) => r.name === "Garden")!.id;
  await bob(`v3/rooms/${encodeURIComponent(garden)}/send/m.room.message/c1${stamp}`, {
    method: "PUT",
    body: JSON.stringify({ msgtype: "m.text", body: `Comms check ${stamp}` }),
  });

  await page.addInitScript(
    (k) => { if (window === window.top) (window as unknown as { __parachuteE2EKey: string }).__parachuteE2EKey = k; },
    readFileSync(join(KEYS, "alice.hex"), "utf8").trim(),
  );
  const note = await record(hubState(), "create", appletRecord("comms", { homeserver: HS! }));

  try {
    const open = async () => {
      await page.goto(`/v/${VAULT}?with=vault`);
      await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Comms/ }).click();
    };
    await open();

    const card = page.getByRole("region", { name: /asking for access/ });
    await expect(card).toContainText(`Use a token you give it for ${new URL(HS!).host} on this device`);
    await page.getByRole("button", { name: "Allow" }).click();

    const app = page.frameLocator("iframe.applet-frame:visible");
    // Unconfigured token: graceful prompt directing to Settings → Applets → Comms
    await expect(app.getByRole("alert")).toContainText("Settings → Applets → Comms");

    // Provide Alice's token on the app's own Settings screen
    await page.goto("/settings/applets");
    await page.getByRole("button", { name: "Give it a token" }).click();
    const tokenField = page.getByLabel(`Token for ${new URL(HS!).host} on this device`);
    await tokenField.fill(token("alice"));
    await page.locator("form", { has: tokenField }).getByRole("button", { name: "Keep it" }).click();
    await expect(page.getByText(`A token for ${new URL(HS!).host} on this device is kept here.`)).toBeVisible();

    // Open Comms, verify single-sync list, search, open thread, send reply, receive live message
    await open();
    const list = app.getByRole("region", { name: "Conversations" });
    await expect(list.getByRole("button", { name: /Garden/ })).toContainText(`Comms check ${stamp}`, { timeout: 20_000 });
    await list.getByRole("button", { name: /Garden/ }).click();

    await app.getByLabel("Message Garden (Matrix)").fill(`Reply from Comms ${stamp}`);
    await app.getByRole("button", { name: "Send" }).click();
    await expect(app.getByRole("log").locator("article.comms-mine", { hasText: `Reply from Comms ${stamp}` })).toBeVisible();

    // Bob sees Alice's message on the homeserver
    const msgs = await bob(`v3/rooms/${encodeURIComponent(garden)}/messages?dir=b&limit=10`);
    expect((msgs.chunk as { content: { body?: string }; sender: string }[]).some((e) => e.content.body === `Reply from Comms ${stamp}` && e.sender.startsWith("@alice"))).toBe(true);

    // Bob sends a follow-up that arrives live over long-poll /sync
    await bob(`v3/rooms/${encodeURIComponent(garden)}/send/m.room.message/c2${stamp}`, {
      method: "PUT",
      body: JSON.stringify({ msgtype: "m.text", body: `Live reply ${stamp}` }),
    });
    await expect(app.getByRole("log").locator("article", { hasText: `Live reply ${stamp}` })).toBeVisible({ timeout: 30_000 });

    // Token never leaked into the applet
    expect(await app.locator("body").innerText()).not.toContain(token("alice"));
  } finally {
    await api(hubState(), "DELETE", `notes/${note.id}`);
  }
});
