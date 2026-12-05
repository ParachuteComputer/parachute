// Allow is a plain tap (Aaron, 12-01: "Having to hold to approve is funky feeling, especially on desktop; and maybe not
// necessary because we have to enter our password after"). Where a grant matters, the step that confirms it is drawn
// outside any applet's frame: the device unlock before an approval is signed (docs/design/PERMISSIONS.md "Allow is a
// tap"). Against the fake relay (e2e/services/servers.ts), so CI runs it; the test signer stands in for the native side
// and its unlock (e2eNative.ts). SHOTS=<dir>: the cards at a desktop's width, for the PR.
import { expect, test, type Page } from "./test";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { api, hubState, record, VAULT } from "./hub";
import { installApplet, ui } from "./helpers";
import { startRelay } from "./services/servers";
import { makeCard, sealPub } from "../src/services/e2eCards";

test.use({ storageState: "e2e/.signed-in.json" });
const SHOTS = process.env.SHOTS;
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const unlocks = (page: Page) => page.evaluate(() => (window as unknown as { __parachuteE2EUnlocks?: string[] }).__parachuteE2EUnlocks ?? []);

const CARD_PROBE = `import { useEffect, useState } from "react";
import { Button, Page, services } from "parachute";
type Row = { rid: string; scope: string; answer?: { decision: string; until?: number | null } | null };
type View = { refused: string | null; rows: Row[] };
export default function CardProbe() {
  const [ev, setEv] = useState<unknown>(null);
  const [view, setView] = useState<View | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  useEffect(() => {
    const relay = services.relay("rooms");
    return relay.subscribe([{ kinds: [9] }], (evs) => {
      const hit = evs.find((e) => typeof e.content === "string" && e.content.includes("uni-sealed-approval"));
      if (!hit) return;
      setEv(hit);
      void services.card("rooms", hit).then((v) => setView(v as View));
    });
  }, []);
  const approve = async () => {
    if (!ev || !view?.rows.length) return;
    setErr(null);
    try {
      await services.answer("rooms", ev, "approve", [view.rows[0].rid]);
      setDone("Approved · open until now");
    } catch (e) {
      setErr(String((e as Error)?.message ?? e));
    }
  };
  return (
    <Page title="Card probe">
      {view?.rows[0] && (
        <section role="group" aria-label="Approval card">
          <p>{view.rows[0].scope}</p>
          {err && <p role="alert">{err}</p>}
          {done ? <p>{done}</p> : <Button onClick={() => void approve()}>Approve</Button>}
        </section>
      )}
    </Page>
  );
}
`;

test("Approve on a powerful sealed card is a tap; the device unlock that follows is what confirms it", async ({ page }) => {
  test.setTimeout(120_000);
  const relay = await startRelay();
  const sk = generateSecretKey(), me = getPublicKey(sk), uniSk = generateSecretKey();
  const host = generateSecretKey(), at = Math.floor(Date.now() / 1000) - 60, room = crypto.randomUUID();
  relay.events.push(finalizeEvent({ kind: 39002, created_at: at, content: "", tags: [["d", room], ["p", me], ["p", getPublicKey(uniSk)]] }, host));
  relay.events.push(finalizeEvent({ kind: 39000, created_at: at, content: "", tags: [["d", room], ["name", "Ops"]] }, host));
  const card = makeCard({ uni: uniSk, sealPubHex: sealPub(sk), room, credential: "cloudflare-dns", action: "job.cloudflare", scope: "🔴 All of example.org · 10 min\nUni says: Change one DNS record", payload: { v: 1 }, class: "powerful", ttl_s: 600 });
  relay.events.push(card.event as never);
  await page.addInitScript(([k, u]) => {
    if (window !== window.top) return;
    const w = window as unknown as Record<string, unknown>;
    w.__parachuteE2EKey = k; w.__parachuteE2EApprovers = [{ name: "Uni", pubkey: u }]; w.__parachuteE2EUnlock = "fail";
  }, [hex(sk), getPublicKey(uniSk)] as const);
  const note = await record(hubState(), "create", {
    path: "Applets/Card probe", extension: "tsx", tags: ["applet"], body: CARD_PROBE,
    fields: { applet: { contract: 2, id: "card-probe", name: "Card probe", glyph: "◈", access: [] }, services: [{ id: "rooms", kind: "nostr-relay", url: relay.url, publish: [9], approvals: { from: [getPublicKey(uniSk)] } }] },
  });
  try {
    await page.goto(`/v/${VAULT}?with=vault`);
    await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Card probe/ }).click();
    await page.getByRole("button", { name: "Allow" }).click();
    const app = page.frameLocator("iframe.applet-frame:visible");
    const sealed = app.getByRole("group", { name: "Approval card" });
    await expect(sealed).toContainText("All of example.org", { timeout: 20_000 });
    if (SHOTS) { await page.setViewportSize({ width: 1280, height: 800 }); await sealed.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${SHOTS}/allow-uni-card-desktop.png` }); }
    // one way to approve: a plain Approve tap, no hold
    await expect(sealed.getByRole("button", { name: /hold/i })).toHaveCount(0);
    const approve = sealed.getByRole("button", { name: "Approve", exact: true });
    // a plain tap asks for the unlock at once; a failed unlock sends nothing
    await approve.click();
    await expect(sealed.getByRole("alert")).toContainText(/unlock was cancelled or failed/);
    expect(await unlocks(page)).toEqual(["powerful cloudflare-dns"]);
    await expect(sealed).not.toContainText("Approved");
    await page.evaluate(() => { (window as unknown as { __parachuteE2EUnlock: string }).__parachuteE2EUnlock = "pass"; });
    await page.waitForTimeout(5100); // a cancelled unlock can't ask again for 5 s (keyring.rs `cooling`)
    await approve.click();
    await expect(sealed).toContainText(/Approved · open until/, { timeout: 20_000 });
    expect(await unlocks(page)).toEqual(["powerful cloudflare-dns", "powerful cloudflare-dns"]);
  } finally {
    await api(hubState(), "DELETE", `notes/${note.id}`).catch(() => {});
    await relay.close();
  }
});

test.describe("at a desktop's width", () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });

  test("the Allow card reads as one column, Allow a tap that counts only once the card has settled", async ({ page }) => {
    test.setTimeout(90_000);
    // what Allow said as it first appeared: it takes no press until the card has been on screen a moment
    await page.addInitScript(() => {
      if (window !== window.top) return;
      new MutationObserver(() => {
        const w = window as unknown as { __allowFirst?: string | null };
        const b = [...document.querySelectorAll(".grant-card .grant-actions button.primary")][0];
        if (b && w.__allowFirst === undefined) w.__allowFirst = b.getAttribute("aria-disabled");
      }).observe(document, { childList: true, subtree: true });
    });
    const made = await installApplet("journal");
    try {
      await page.goto(`/v/${VAULT}?with=vault`);
      await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Journal/ }).click();
      const card = page.getByRole("region", { name: /is asking for access/ });
      const allow = card.getByRole("button", { name: "Allow" });
      await expect(allow).toBeVisible();
      if (SHOTS) { await page.waitForTimeout(800); await page.screenshot({ path: `${SHOTS}/allow-desktop.png` }); }
      expect(await page.evaluate(() => (window as unknown as { __allowFirst?: string | null }).__allowFirst)).toBe("true");
      // a column a person reads at once: not stretched across the screen, its buttons by its words
      const box = (await card.boundingBox())!;
      expect(box.width).toBeLessThanOrEqual(761);
      const a = (await allow.boundingBox())!;
      expect(a.x + a.width).toBeLessThanOrEqual(box.x + box.width + 1);
      await allow.click();
      await expect(page.locator("iframe.applet-frame:visible")).toHaveCount(1);
    } finally {
      await made.remove();
    }
  });
});
