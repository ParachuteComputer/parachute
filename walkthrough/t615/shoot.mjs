// Screens for WALKTHROUGH-t615.md: Settings → You → Your key → Pair another device, in the web build (vite dev) on a
// phone-sized page. The shell is faked in the page (window.__TAURI_INTERNALS__): it answers with a key's npub, and with
// a QR code and link the real shell drew for a live pairing (tests/pair_send.rs over_the_live_pairing_relay, PAIR_QR_OUT).
//   node walkthrough/t615/shoot.mjs <app url> <qr.svg> <link>
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const [url, qrPath, link] = process.argv.slice(2);
const qr = readFileSync(qrPath, "utf8");
const out = new URL(".", import.meta.url).pathname;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
page.on("pageerror", (e) => console.error("page:", e.message));
await page.addInitScript(({ qr, link }) => {
  let answer = () => {};
  window.__shoot = { answer: (s) => answer(s) };
  const npub = "npub1sg6plzptd64u62a878hep2kev88swjh3tw00gjsfl8f237lmu63q0uf63m";
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
    transformCallback: () => 0,
    invoke: async (cmd, args) => {
      switch (cmd) {
        case "key_status": return { npub };
        case "levels_status": return { levels: { approve: "unlock", idle: 0 }, passcode: false, locked: false, left_ms: null };
        case "pair_send_start": return { id: 1, link, qr };
        case "pair_send_code": return new Promise((r) => { answer = r; });
        case "pair_send_confirm": return { npub };
        case "pair_send_cancel": return undefined;
        default: return null;
      }
    },
  };
}, { qr, link });
await page.goto(`${url}/settings/you`);
const card = page.locator("section[aria-labelledby=s-key]");
await card.waitFor();
await card.screenshot({ path: `${out}01-your-key.png` });
await card.getByRole("button", { name: "Pair another device" }).click();
await card.getByAltText("Pairing code to scan").waitFor();
await card.screenshot({ path: `${out}02-scan-this.png` });
await page.evaluate(() => window.__shoot.answer("482913"));
await card.getByText("Does the other device show this code?").waitFor();
await card.screenshot({ path: `${out}03-codes.png` });
await card.getByRole("button", { name: "The codes match: send my key" }).click();
await card.getByText("Your key is on the other device now", { exact: false }).waitFor();
await card.screenshot({ path: `${out}04-sent.png` });
await browser.close();
