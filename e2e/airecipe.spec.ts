// An AI connected with read and write makes an applet and changes it, and the app picks both up (T-476; Aaron, 11-28:
// "big yes to Claude editing Applets"). The AI's only instructions are the recipe the hub gives it (core's
// `pages-and-applets` skill, which the `docs` tool also serves as `build/make-an-applet`). So this follows that recipe
// to the letter, with the same MCP calls a chat AI makes: its own example, written with `create-record`, must show in
// the list, ask on its card and run; a change made the way it says (`update-record`) must ask again before the new
// code runs. If the kit moves and the recipe doesn't, this goes red.
//
// Which copy answers depends on the hub: parachute.computer's page when the hub can reach it, else the copy built into
// core (next after parachute-core #180). Either is "the recipe the hub gives", and either must work. A hub that has
// neither (an older core with no network) answers one line, and this skips.
import { expect, test, type Page } from "./test";
import { api, hubState, mcp, VAULT } from "./hub";
import { ui } from "./helpers";

test.use({ storageState: "e2e/.signed-in.json" });
const frame = (page: Page) => page.frameLocator("iframe.applet-frame:visible");

/** The recipe as the hub hands it to an AI (the docs tool answers a page as plain markdown, not JSON), or null on a hub
 *  that has none, or only the one-line stub. */
async function recipe(): Promise<string | null> {
  const hub = hubState();
  const r = await fetch(`${hub.origin}/vault/${VAULT}/mcp`, {
    method: "POST",
    headers: { authorization: `Bearer ${hub.token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "docs", arguments: { topic: "build/make-an-applet" } } }),
  });
  const raw = await r.text();
  const data = raw.trimStart().startsWith("{") ? raw : (raw.match(/^data:\s*(.*)$/gm) ?? []).pop()?.replace(/^data:\s*/, "") ?? "{}";
  const body = JSON.parse(data) as { result?: { isError?: boolean; content?: { text?: string }[] } };
  const text = body.result?.isError ? "" : (body.result?.content ?? []).map((c) => c.text ?? "").join("");
  return /```json\ncreate-record \{/.test(text) ? text : null;
}

test("the hub's applet recipe, followed as written by an AI with write: listed, allowed, run; a change asks again", async ({ page }) => {
  const text = await recipe();
  test.skip(text === null, "this hub's docs tool has no applet recipe (an older core that can't reach the docs site)");
  const args = JSON.parse(/```json\ncreate-record (\{[\s\S]*?\n\})\n```/.exec(text!)![1]) as { path: string; body: string; fields: { applet: { id: string; name: string } } };
  // core's copy shows the code once, under the call; the site's page has it inline in the call
  const code = args.body.startsWith("<") ? /```tsx\n([\s\S]*?)```/.exec(text!)![1] : args.body;
  const made = await mcp(hubState(), "create-record", { ...args, body: code }) as { id: string; updatedAt: string; warnings?: unknown };
  try {
    expect(made.warnings, "the door takes the recipe's own example without a warning").toBeUndefined();
    const name = args.fields.applet.name;

    // it is in the list without anyone changing a setting; nothing of it runs before Allow
    await page.goto(`/v/${VAULT}?with=vault`);
    await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: new RegExp(name) }).click();
    await expect(page.getByRole("heading", { name: `Allow ${name}?` })).toBeVisible();
    await expect(page.locator("iframe.applet-frame")).toHaveCount(0);
    await page.getByRole("button", { name: "Allow" }).click();
    await expect(frame(page).getByRole("heading", { name })).toBeVisible();

    // changed the way the recipe says: read it, then one edit of the code that is there
    const now = await mcp(hubState(), "query-records", { id: made.id, include_body: true }) as { updatedAt: string; body: string };
    expect(now.body).toContain(`title="${name}"`);
    const changed = await mcp(hubState(), "update-record", { id: made.id, if_updated_at: now.updatedAt, body_edit: { old_text: `title="${name}"`, new_text: `title="${name}, changed"` } }) as { warnings?: unknown };
    expect(changed.warnings).toBeUndefined();

    // the app asks again before the new code runs, and says the code changed
    await page.goto(`/v/${VAULT}?with=vault`);
    await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: new RegExp(name) }).click();
    await expect(page.getByRole("heading", { name: new RegExp(`${name}.* changed`) })).toBeVisible();
    await expect(page.locator("iframe.applet-frame:visible")).toHaveCount(0);
    await page.getByRole("button", { name: /^Allow/ }).click();
    await expect(frame(page).getByRole("heading", { name: `${name}, changed` })).toBeVisible();
  } finally {
    await api(hubState(), "DELETE", `notes/${made.id}`);
  }
});
