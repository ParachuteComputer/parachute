// The links an AI hands the person open what they name (T-476; Aaron, 11-29: "if an applet gets created, they ideally
// should get a link to that applet within their parachute app"). After an AI creates or changes a record or an applet,
// the hub's reply carries a ready link into the person's own Parachute app (core's app-links.ts). The three addresses
// are this app's own routes, and they are stable: a link handed out today must open next year.
//
//   <app>/v/<vault>/n/<id>                    a record: in Vault, or in the applet the person's app opens its kind with
//   <app>/v/<vault>/a/<applet's id>           an applet
//   <app>/v/<vault>/a/<applet's id>?note=<id> a record in a named applet (the applet's `opens` must claim it)
//
// This makes an applet and records, changes each over MCP as a chat AI does, then opens each address as a person who
// tapped the link in a browser does: a cold load of the address. On a hub that gives links (core next from
// parachute-core #181) the links in its replies must be exactly these addresses; on an older hub the addresses are
// built here, so the routes are held on every hub the suite runs on (the records are made over REST for the same
// reason: core 0.8 has no record tools). Then the same applet address, written in a note, is tapped inside the app
// and opens the applet.
import { expect, test, type Page } from "./test";
import { api, appletsNeedAdmin, hubState, mcp, mintToken, VAULT } from "./hub";
import { expectInVault } from "./helpers";

test.use({ storageState: "e2e/.signed-in.json" });
const frame = (page: Page) => page.frameLocator("iframe.applet-frame:visible");
const APP = `http://localhost:${process.env.E2E_PORT ?? "4173"}`;

const CODE = `<!doctype html>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{font:20px/1.5 var(--sans,system-ui);color:var(--text);margin:12px}</style>
<h1>Link box</h1>
<p id="opened">No record opened.</p>
<script>uni.onOpen(function (o) { document.getElementById("opened").textContent = "Opened: " + o.note.path; });</script>
`;
type Reply = { id: string; link?: string; open_in?: { applet: string; link: string }[] };

test("an AI's links open what they name: an applet, a record in Vault, a record in the applet; and an applet's address tapped inside the app", async ({ page }) => {
  const hub = hubState();
  const made: string[] = [];
  // an applet is changed with admin where the hub asks it (core #317)
  const admin = (await appletsNeedAdmin()) ? { ...hub, token: mintToken(`vault:${VAULT}:admin`) } : hub;
  // made over REST (every hub has it), then changed over MCP, whose reply is what an AI reads
  const create = async (note: Record<string, unknown>, change = "\n"): Promise<Reply> => {
    const { id } = await api(hub, "POST", "notes", note) as { id: string };
    made.push(id);
    const isApplet = Array.isArray(note.tags) && note.tags.includes("applet");
    const said = await mcp(isApplet ? admin : hub, "update-note", { id, append: change }) as Reply;
    return { ...said, id };
  };
  try {
    const applet = await create({
      path: "Applets/Link box",
      extension: "html",
      tags: ["applet"],
      metadata: {
        applet: { contract: 2, id: "link-box", name: "Link box", access: [{ vault: "here", allow: [{ path: "LinkBox/", verbs: ["read"] }] }] },
        opens: [{ type: "linkbox-item", path: "LinkBox/" }],
      },
      content: CODE,
    }, "<!-- changed by an AI -->\n");
    const item = await create({ path: "LinkBox/First item", tags: ["linkbox-item"], content: "# First item\n\nIn the box." });
    const plain = await create({ path: "Link notes/Plain note", content: "# Plain note\n\nNo applet opens this." });

    const address = {
      applet: `${APP}/v/${VAULT}/a/${applet.id}`,
      inApplet: `${APP}/v/${VAULT}/a/${applet.id}?note=${item.id}`,
      record: `${APP}/v/${VAULT}/n/${plain.id}`,
    };
    // a hub that gives links gives exactly these (an older hub gives none: the addresses above stand in)
    if (applet.link !== undefined) {
      expect(applet.link).toBe(address.applet);
      expect(plain.link).toBe(address.record);
      expect(plain.open_in).toBeUndefined();
      expect(item.link).toBe(`${APP}/v/${VAULT}/n/${item.id}`);
      expect(item.open_in).toEqual([{ applet: "Link box", link: address.inApplet }]);
    }

    // the applet's link: its card the first time (nothing of it runs before Allow), then the applet
    await page.goto(address.applet);
    await expect(page.getByRole("heading", { name: "Allow Link box?" })).toBeVisible();
    await expect(page.locator("iframe.applet-frame:visible")).toHaveCount(0);
    await page.getByRole("button", { name: "Allow" }).click();
    await expect(frame(page).getByRole("heading", { name: "Link box" })).toBeVisible();
    await expect(frame(page).locator("#opened")).toHaveText("No record opened.");

    // a record in the named applet. An allowed applet runs only after a tap inside the app, so a link from outside
    // arrives with it not started, saying what it will open: one tap, then the applet, handed that record. Not
    // "stopped": nobody stopped it, and nothing failed (T-476 walk: it read as broken)
    await page.goto(address.inApplet);
    await expect(page.getByRole("button", { name: "Open Link box" })).toBeVisible();
    if (process.env.WALKTHROUGH_DIR) await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/b7-applet-link.png` });
    await expect(page.getByRole("status")).toContainText("Link box will open First item.");
    await expect(page.getByText(/is stopped/)).toHaveCount(0);
    await expect(page.locator("iframe.applet-frame:visible")).toHaveCount(0);
    await page.getByRole("button", { name: "Open Link box" }).click();
    await expect(frame(page).locator("#opened")).toHaveText("Opened: LinkBox/First item");

    // a record no applet opens: in Vault
    await page.goto(address.record);
    await expectInVault(page, VAULT, plain.id, "Plain note");

    // the same link the hub handed out, written in a note and tapped inside the app: the applet, in place, not a
    // browser tab (the app's own address names the person's vault, whatever hub holds it)
    const note = await create({ path: "Link notes/Has a link", content: `# Has a link\n\nYour applet: ${address.inApplet}\n` });
    await page.goto(`${APP}/v/${VAULT}/n/${note.id}`);
    await expectInVault(page, VAULT, note.id, "Has a link");
    await page.frameLocator('iframe.applet-frame[title="Vault"]').getByRole("link", { name: new RegExp(`/a/${applet.id}`) }).click();
    await expect(page).toHaveURL(new RegExp(`/v/${VAULT}/a/${applet.id}\\?note=${item.id}`));
    await expect(frame(page).locator("#opened")).toHaveText("Opened: LinkBox/First item");

    // the same address sent to the app from outside (parachute://open?url=…, on the hub's own origin as a box that
    // serves the app writes it): the applet's screen, stopped, as any link from outside arrives
    await page.goto(`${APP}/open-link?url=${encodeURIComponent(`parachute://open?url=${encodeURIComponent(`${hub.origin}/v/${VAULT}/a/${applet.id}?note=${item.id}`)}`)}`);
    await expect(page).toHaveURL(new RegExp(`/v/${VAULT}/a/${applet.id}\\?note=${item.id}`));
    await expect(page.getByRole("status")).toContainText("Link box will open First item.");
  } finally {
    for (const id of made.reverse()) await api(hub, "DELETE", `notes/${id}`).catch(() => {});
  }
});
