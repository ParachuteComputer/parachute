// Nostr relay + `component:` import + attachment upload + `services.cleanImage` end to end in the web build against
// the fake relay (e2e/services/servers.ts): an applet imports a vault component (`component:relay-box`), the card names
// both the component and the relay, the component subscribes/publishes on the relay and passes an image picked via the
// shell's picker through services.cleanImage before uploading it. The web build's cleanImage hands the bytes back as
// they are (src/services/e2eNative.ts); the EXIF stripping itself is Rust's (src-tauri/tests/media_relay.rs).
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "./test";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { api, hubState, record, VAULT } from "./hub";
import { ui } from "./helpers";
import { startRelay } from "./services/servers";

test.use({ storageState: "e2e/.signed-in.json" });

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const sk = generateSecretKey();
const me = getPublicKey(sk);
const withKey = (page: Page) => page.addInitScript((k) => { if (window === window.top) (window as unknown as { __parachuteE2EKey: string }).__parachuteE2EKey = k; }, hex(sk));
const frame = (page: Page) => page.frameLocator("iframe.applet-frame:visible");

const COMPONENT = `import { useEffect, useState } from "react";
import { app, Button, services } from "parachute";
export default function RelayBox({ room }: { room: string }) {
  const [msgs, setMsgs] = useState<string[]>([]);
  const [status, setStatus] = useState("ready");
  useEffect(() => {
    const relay = services.relay("chat");
    return relay.subscribe([{ kinds: [9], "#h": [room] }], (evs) => {
      setMsgs((prev) => [...prev, ...evs.map((e) => e.content)]);
    });
  }, [room]);
  const sendPhoto = async () => {
    const files = await app.pick({ accept: "image/*" });
    if (!files.length) return;
    const raw = files[0].bytes;
    const clean = services.cleanImage ? await services.cleanImage(raw) : raw;
    const up = await services.upload("chat", clean, files[0].type, { fitToServer: true });
    await services.relay("chat").publish({ kind: 9, content: \`photo:\${up.sha256}\`, tags: [["h", room]] });
    setStatus(\`sent:\${up.sha256}\`);
  };
  return (
    <div>
      <Button onClick={() => void sendPhoto()}>Send photo</Button>
      <p id="status">{status}</p>
      <p id="msgs">{msgs.join("|")}</p>
    </div>
  );
}
`;

const APPLET = `import RelayBox from "component:relay-box";
import { Page } from "parachute";
export default function NostrHost() {
  return <Page title="Nostr host"><RelayBox room="room-a" /></Page>;
}
`;

test("nostr relay + component import + cleanImage upload: card lists component, image uploads cleanly and publishes live", async ({ page }) => {
  test.setTimeout(90_000);
  const relay = await startRelay();
  await withKey(page);
  const comp = await record(hubState(), "create", {
    path: "Components/Relay box", extension: "tsx", tags: ["component"], body: COMPONENT,
    fields: { component: { contract: 1, id: "relay-box", name: "Relay box", glyph: "◈", access: [] } },
  });
  const appRec = await record(hubState(), "create", {
    path: "Applets/Nostr host", extension: "tsx", tags: ["applet"], body: APPLET,
    fields: {
      applet: { contract: 2, id: "nostr-host", name: "Nostr host", glyph: "◈", access: [] },
      app: ["attach"],
      services: [{ id: "chat", kind: "nostr-relay", url: relay.url, publish: [9], media: true, rooms: [{ id: "room-a", name: "Room A" }] }],
    },
  });
  try {
    await page.goto(`/v/${VAULT}?with=vault`);
    await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Nostr host/ }).click();
    const card = page.getByRole("region", { name: /asking for access/ });
    await expect(card).toContainText("Includes «Relay box», a component from this vault");
    await expect(card).toContainText("only in «Room A» (room-a), named by the applet");
    await expect(card).toContainText("photos and files you pick");
    await page.getByRole("button", { name: "Allow" }).click();

    const f = frame(page);
    await expect(f.locator("#status")).toHaveText("ready", { timeout: 20_000 });
    await f.getByRole("button", { name: "Send photo" }).click();
    const picker = page.getByRole("dialog", { name: /Nostr host asks for/ });
    await expect(picker).toBeVisible();
    const photo = readFileSync(new URL("./fixtures/exif-photo.jpg", import.meta.url));
    await picker.locator("input[type=file]").setInputFiles({ name: "exif-photo.jpg", mimeType: "image/jpeg", buffer: photo });
    await expect(picker).toBeHidden();

    await expect(f.locator("#status")).toHaveText(/^sent:[0-9a-f]{64}$/, { timeout: 20_000 });
    const sha = (await f.locator("#status").textContent())!.slice(5);
    await expect(f.locator("#msgs")).toContainText(`photo:${sha}`, { timeout: 15_000 });
    expect(relay.blobs.has(sha)).toBe(true);
    expect(relay.events.some((e) => e.pubkey === me && e.kind === 9 && e.content === `photo:${sha}`)).toBe(true);
    expect(relay.media.some((m) => m.op === "upload" && m.ok)).toBe(true);
  } finally {
    await api(hubState(), "DELETE", `notes/${appRec.id}`).catch(() => {});
    await api(hubState(), "DELETE", `notes/${comp.id}`).catch(() => {});
    await relay.close();
  }
});
