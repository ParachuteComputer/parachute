// An AI connected as the recipe asks (read and write; admin for the whole vault on a core where an applet takes it, core
// #317) makes an applet and changes it, and the app picks both up (T-476; Aaron, 11-28:
// "big yes to Claude editing Applets"). The AI's only instructions are the recipe the hub gives it (core's
// `pages-and-applets` skill, which the `docs` tool also serves as `build/make-an-applet`). So this follows that recipe
// to the letter, with the same MCP calls a chat AI makes: its own example, written with `create-record`, must show in
// the list, ask on its card and run; a change made the way it says (`update-record`) must ask again before the new
// code runs. If the kit moves and the recipe doesn't, this goes red.
//
// The e2e hubs can't reach a docs site (e2e/hub.ts points PARACHUTE_DOCS_URL at a closed port), so the copy built into
// core answers: the one text every AI gets when the site is out of reach, and the one no site check holds
// (parachute.computer checks its own page with `npm run docs:check-applet`). It needs core next from parachute-core
// #180; on an older hub (no `docs` tool, or a one-line page with no recipe) it skips. CI's Services workflow runs it on
// core's next, where a skip is a failure. A page that has a recipe this can't read is a failure, never a skip.
import { expect, test, type Page } from "./test";
import { api, appletsNeedAdmin, hubState, mcp, mintToken, VAULT } from "./hub";
import { reviewUpdate, ui } from "./helpers";

test.use({ storageState: "e2e/.signed-in.json" });
const frame = (page: Page) => page.frameLocator("iframe.applet-frame:visible");

type Rpc = { result?: { isError?: boolean; tools?: { name: string }[]; content?: { text?: string }[] }; error?: unknown };
/** One MCP request to the e2e vault, as a chat AI makes it. The docs tool answers a page as markdown, not JSON, so this
 *  doesn't go through hub.ts `mcp`, which parses a tool's reply. */
async function rpc(method: string, params: Record<string, unknown>): Promise<Rpc> {
  const hub = hubState();
  const r = await fetch(`${hub.origin}/vault/${VAULT}/mcp`, {
    method: "POST",
    headers: { authorization: `Bearer ${hub.token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  expect(r.status, `${method}: the hub answered ${r.status}`).toBe(200);
  const raw = await r.text();
  const data = raw.trimStart().startsWith("{") ? raw : (raw.match(/^data:\s*(.*)$/gm) ?? []).pop()?.replace(/^data:\s*/, "");
  expect(data, `${method}: no JSON in the hub's answer: ${raw.slice(0, 200)}`).toBeTruthy();
  return JSON.parse(data!) as Rpc;
}

/** The recipe as the hub hands it to an AI; null on a hub that has none: no `docs` tool (core before #167), or a page
 *  of one line with no code in it (core before #180). Anything else is the recipe, and must hold the example. */
async function recipe(): Promise<string | null> {
  const listed = await rpc("tools/list", {});
  if (!listed.result?.tools?.some((t) => t.name === "docs")) return null;
  const page = await rpc("tools/call", { name: "docs", arguments: { topic: "build/make-an-applet" } });
  expect(page.error ?? page.result?.isError ?? false, `docs refused: ${JSON.stringify(page).slice(0, 300)}`).toBeFalsy();
  const text = (page.result?.content ?? []).map((c) => c.text ?? "").join("");
  return text.includes("```") ? text : null;
}

test("the hub's applet recipe, followed as written by an AI it connects: listed, allowed, run; a change asks again", async ({ page }) => {
  const text = await recipe();
  test.skip(text === null, "this hub has no applet recipe (core before parachute-core #180)");
  const call = /```json\ncreate-record (\{[\s\S]*?\n\})\n```/.exec(text!);
  expect(call, "the recipe has its create-record example").not.toBeNull();
  // (the manifest in `fields.applet` before schema 34; on 34 its keys are the record's own fields, `slug` for `id`)
  const args = JSON.parse(call![1]) as { path: string; body: string; fields: { applet?: { id: string; name: string }; name?: string } };
  // the code is shown once, under the call (a page that has it inline in the call is read too)
  const code = args.body.startsWith("<") ? /```tsx\n([\s\S]*?)```/.exec(text!)?.[1] : args.body;
  expect(code, "the recipe has its code").toBeTruthy();
  const hub = hubState();
  // the recipe asks for a connection with admin for the whole vault where the hub asks it (core #317); older cores take write
  const writer = (await appletsNeedAdmin()) ? { ...hub, token: mintToken(`vault:${VAULT}:admin`) } : hub;
  const made = await mcp(writer, "create-record", { ...args, body: code! }) as { id: string; updatedAt: string; warnings?: unknown };
  try {
    expect(made.warnings, "the door takes the recipe's own example without a warning").toBeUndefined();
    const name = (args.fields.applet ?? args.fields).name!;
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // its row in the list: the glyph, then its name as a whole word
    const inList = new RegExp(`(^|\\s)${escaped}(\\s|$)`);

    // it is in the list without anyone changing a setting; nothing of it runs before Allow
    await page.goto(`/v/${VAULT}?with=vault`);
    await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: inList }).click();
    await expect(page.getByRole("heading", { name: `Allow ${name}?` })).toBeVisible();
    await expect(page.locator("iframe.applet-frame:visible")).toHaveCount(0);
    await page.getByRole("button", { name: "Allow" }).click();
    await expect(frame(page).getByRole("heading", { name })).toBeVisible();

    // changed the way the recipe says: read it, then one edit of the code that is there
    const now = await mcp(hub, "query-records", { id: made.id, include_body: true }) as { updatedAt: string; body: string };
    expect(now.body, "the example draws its name as the page's title").toContain(`title="${name}"`);
    const changed = await mcp(writer, "update-record", { id: made.id, if_updated_at: now.updatedAt, body_edit: { old_text: `title="${name}"`, new_text: `title="${name}, changed"` } }) as { warnings?: unknown };
    expect(changed.warnings).toBeUndefined();

    // the app asks again before the new code runs, and says the code changed: the version allowed runs meanwhile, and
    // the card is one Review away (T-625)
    await page.goto(`/v/${VAULT}?with=vault`);
    await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: inList }).click();
    await expect(frame(page).getByRole("heading", { name })).toBeVisible();
    await reviewUpdate(page);
    await expect(page.getByRole("heading", { name: new RegExp(`${escaped}.* changed`) })).toBeVisible();
    await expect(page.locator("iframe.applet-frame:visible")).toHaveCount(0);
    await page.getByRole("button", { name: /^Allow/ }).click();
    await expect(frame(page).getByRole("heading", { name: `${name}, changed` })).toBeVisible();
  } finally {
    await api(hubState(), "DELETE", `notes/${made.id}`);
  }
});
