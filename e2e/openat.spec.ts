// T-676: one applet opens another at a place (`app.open(href, launch)`), and the other hears it as its launch; a
// read-only lookup service's card says it sends only GET requests, under its path. Two real applets on a real hub.
import { expect, test, type Page } from "./test";
import { api, hubState, record, VAULT } from "./hub";
import { ui } from "./helpers";

test.use({ storageState: "e2e/.signed-in.json" });
const frame = (page: Page) => page.frameLocator("iframe.applet-frame:visible");

// The one opened: it shows each launch it hears, in order.
const TARGET = `import { useEffect, useState } from "react";
import { onLaunch } from "parachute";
export default function Target() {
  const [heard, setHeard] = useState<string[]>([]);
  useEffect(() => onLaunch((l: unknown) => setHeard((h) => [...h, JSON.stringify(l)])), []);
  return <main><h1>Target</h1><p id="heard">{heard.join(" | ")}</p></main>;
}
`;
// The opener: a button that opens the target at a record and a thread, one with a launch it must not take, and its own
// narrowed lookup service (never called here: only its card is looked at).
const opener = (target: string) => `import { useState } from "react";
import { app } from "parachute";
export default function Opener() {
  const [said, setSaid] = useState("");
  const go = (launch: Record<string, unknown>) => Promise.resolve(app.open(${JSON.stringify(target)}, launch)).then((r: unknown) => setSaid(String(r)), (e: { code?: string }) => setSaid("refused " + (e && e.code)));
  return <main><h1>Opener</h1>
    <button onClick={() => go({ record: "People/Ana María", thread: "t-42" })}>Open at Ana</button>
    <button onClick={() => go({ record: "x", secret: "y" })}>Open with more</button>
    <p id="said">{said}</p></main>;
}
`;
const meta = (id: string, name: string) => ({ contract: 2, id, name, glyph: "◇", note: "a test applet", access: [] });

test("an applet opens another at a record and a thread; the other hears exactly that; a launch with more is refused", async ({ page }) => {
  const target = await record(hubState(), "create", { path: "Applets/Target", extension: "tsx", tags: ["applet"], body: TARGET, fields: { applet: meta("target", "Target") } });
  const href = `/v/${VAULT}/a/${encodeURIComponent(target.id)}`;
  const open = await record(hubState(), "create", { path: "Applets/Opener", extension: "tsx", tags: ["applet"], body: opener(href),
    fields: { applet: meta("opener", "Opener"), app: ["open"], services: [{ id: "people", kind: "http", url: "https://msg.example/msg/v1/people/", auth: "nip98", methods: ["GET"] }] } });
  try {
    // the target allowed first, so the opener's tap lands on it running
    await page.goto(href);
    await page.getByRole("button", { name: "Allow" }).click();
    await expect(frame(page).getByRole("heading", { name: "Target" })).toBeVisible();

    await page.goto(`/v/${VAULT}?with=vault`);
    await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Opener/ }).click();
    const card = page.getByRole("region", { name: /asking for access/ });
    await expect(card).toContainText("As you on msg.example (your everyday key): sends only GET requests, under /msg/v1/people/, signed as you.");
    await page.screenshot({ path: "walkthrough/t676-01-card.png" });
    await card.getByRole("button", { name: "Allow" }).click();

    await frame(page).getByRole("button", { name: "Open with more" }).click();
    await expect(frame(page).locator("#said")).toHaveText("refused bad_params");
    await frame(page).getByRole("button", { name: "Open at Ana" }).click();
    await expect(page).toHaveURL(new RegExp(`/a/${target.id}\\?record=People%2FAna\\+Mar%C3%ADa&thread=t-42$`));
    await expect(frame(page).getByRole("heading", { name: "Target" })).toBeVisible();
    await expect(frame(page).locator("#heard")).toHaveText(JSON.stringify({ record: "People/Ana María", thread: "t-42" }));
    await page.screenshot({ path: "walkthrough/t676-02-launched.png" });
    // back to the opener and the same place again: heard again (the target may have moved on since)
    await page.goBack();
    await expect(frame(page).getByRole("heading", { name: "Opener" })).toBeVisible();
    await frame(page).getByRole("button", { name: "Open at Ana" }).click();
    const once = JSON.stringify({ record: "People/Ana María", thread: "t-42" });
    await expect(frame(page).locator("#heard")).toHaveText(`${once} | ${once}`);
  } finally {
    await api(hubState(), "DELETE", `notes/${open.id}`);
    await api(hubState(), "DELETE", `notes/${target.id}`);
  }
});
