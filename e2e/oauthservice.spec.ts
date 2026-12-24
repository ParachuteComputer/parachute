// An applet's server the person signs in to on the server's own page (auth: "oauth2", docs/design/SERVICES.md "Signing in
// with OAuth"): the card says where and what limits it; the applet opens and the shell offers Sign in beside it; the
// person comes back and the applet goes on, never seeing the token; Settings signs out, and says when the server didn't
// confirm. The rules of the sign-in itself (issuer, state, iss, sealing, renewal) are Rust's: src-tauri/tests/oauth2.rs.
// OAUTH_SHOTS: a folder for the walkthrough's screenshots.
import { createServer } from "node:http";
import { expect, test, type Page } from "./test";
import { generateSecretKey } from "nostr-tools/pure";
import { api, hubState, record, VAULT } from "./hub";
import { ui } from "./helpers";
import { cors, listen } from "./services/servers";

test.use({ storageState: "e2e/.signed-in.json" });
const frame = (page: Page) => page.frameLocator("iframe.applet-frame:visible");
const shot = async (page: Page, name: string) => { if (process.env.OAUTH_SHOTS) await page.screenshot({ path: `${process.env.OAUTH_SHOTS}/${name}.png` }); };

const body = `import { useEffect, useState } from "react";
import { Button, List, Page, services } from "parachute";
export default function Chat() {
  const [rooms, setRooms] = useState([]), [said, setSaid] = useState("");
  const read = () => {
    void services.fetch("chat", "joined_rooms", { as: "json" }).then((r) => (r.status === 200 ? setRooms(r.body.rooms) : setSaid("The server said " + r.status)), (e) => setSaid(e.message));
  };
  useEffect(read, []);
  return <Page title="Matrix rooms">{said && <p>{said}</p>}{said && <Button onClick={read}>Try again</Button>}<List label="Rooms" rows={rooms.map((r) => ({ key: r, title: r }))} /></Page>;
}
`;

test("signs in on the server's own page, reads as the person, and signs out", async ({ page }) => {
  test.setTimeout(180_000);
  const TOKEN = `access-${Date.now().toString(36)}-secret`;
  const auth: (string | undefined)[] = [];
  let revokeStatus = 503;
  const server = createServer((req, res) => {
    if (cors(req, res)) return;
    const say = (status: number, v: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(v));
    if (req.url === "/token") return say(200, { access_token: TOKEN, token_type: "Bearer" });
    if (req.url === "/revoke") return say(revokeStatus, {});
    auth.push(req.headers.authorization);
    return req.headers.authorization === `Bearer ${TOKEN}` ? say(200, { rooms: ["Garden circle", "River walk", "Reading group"] }) : say(401, {});
  });
  const origin = `http://127.0.0.1:${await listen(server)}`, host = new URL(origin).host;
  await page.addInitScript((k) => { if (window === window.top) (window as unknown as { __parachuteE2EKey: string }).__parachuteE2EKey = k; }, Buffer.from(generateSecretKey()).toString("hex"));
  const note = await record(hubState(), "create", {
    path: "Applets/Matrix rooms", extension: "tsx", tags: ["applet"], body,
    fields: { needs: 26, applet: { contract: 2, id: "matrix-rooms", name: "Matrix rooms", glyph: "◍" },
      services: [{ id: "chat", kind: "http", url: `${origin}/_matrix/client/v3/`, auth: "oauth2", methods: ["GET"], oauth: { issuer: origin, scope: ["urn:matrix:client:api:*", "urn:matrix:client:device:{device}"] } }] },
  });
  // the person signs in on the page the browser opened, and it sends them back
  const comeBack = (code: string) => page.evaluate(async (c) => {
    const w = window as unknown as { __parachuteE2ESignIn: { state: string; issuer: string }; __parachuteE2EReturn(u: string): Promise<unknown> };
    await w.__parachuteE2EReturn(`computer.parachute:/oauth/callback?state=${w.__parachuteE2ESignIn.state}&code=${c}&iss=${encodeURIComponent(w.__parachuteE2ESignIn.issuer)}`);
  }, code);
  try {
    const open = async () => { await page.goto(`/v/${VAULT}?with=vault`); await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Matrix rooms/ }).click(); };
    await open();
    const card = page.getByRole("region", { name: /asking for access/ });
    await expect(card).toContainText(`Signs in to ${host} on this device as you on its own page. That sign-in covers your whole account there.`);
    await expect(card).toContainText(`Parachute holds this applet to GET requests to ${host} on this device, under /_matrix/client/v3/. What it reads can go there.`);
    await shot(page, "01-card");
    await page.getByRole("button", { name: "Allow" }).click();

    // nothing was sent, and the shell offers the sign-in; Not now puts it away
    const step = page.getByRole("region", { name: `Sign in to ${host} on this device` });
    await expect(step).toContainText("Matrix rooms never sees your password or the sign-in.", { timeout: 20_000 });
    await expect(frame(page).getByText(`Sign in to ${host} first.`)).toBeVisible();
    expect(auth).toEqual([]);
    await shot(page, "02-sign-in");
    await step.getByRole("button", { name: "Not now" }).click();
    await frame(page).getByRole("button", { name: "Try again" }).click();
    await page.waitForTimeout(500); // the refused request has had its time to bring it back
    await expect(step).toHaveCount(0);
    await open();
    await expect(step).toBeVisible({ timeout: 20_000 });
    await step.getByRole("button", { name: /^Sign in to/ }).click();
    await expect(step.getByRole("status")).toContainText("Finish signing in on that page in your browser.");
    await shot(page, "03-in-the-browser");
    await comeBack("c1");
    await expect(frame(page).getByText("Garden circle")).toBeVisible({ timeout: 20_000 });
    await expect(step).toHaveCount(0);
    expect(auth.at(-1)).toBe(`Bearer ${TOKEN}`);
    expect(await frame(page).locator("html").innerHTML()).not.toContain(TOKEN);
    await shot(page, "04-reads-as-you");

    // Settings: signed in; signing out says it when the server didn't confirm, and it is gone here either way
    await page.goto("/settings/applets");
    const row = page.getByRole("listitem").filter({ hasText: "Matrix rooms" }).first();
    await expect(row.getByText(`Signed in to ${host} on this device.`)).toBeVisible();
    await shot(page, "05-settings");
    await row.getByRole("button", { name: "Sign out" }).click();
    await expect(row.getByRole("alert")).toContainText(`Signed out on this device, but ${host} didn't confirm it.`);
    await expect(row.getByText(`Not signed in to ${host} on this device.`)).toBeVisible();
    await row.getByRole("alert").scrollIntoViewIfNeeded();
    await shot(page, "06-signed-out");
    if (process.env.OAUTH_SHOTS) { await page.addStyleTag({ content: "html { filter: grayscale(1) }" }); await shot(page, "07-signed-out-greyscale"); }

    // in again from Settings, and out with the server's word: nothing more to say
    revokeStatus = 200;
    await row.getByRole("button", { name: "Sign in" }).click();
    await expect(row.getByRole("button", { name: "Stop waiting" })).toBeVisible();
    await comeBack("c2");
    await expect(row.getByText(`Signed in to ${host} on this device.`)).toBeVisible();
    await row.getByRole("button", { name: "Sign out" }).click();
    await expect(row.getByText(`Not signed in to ${host} on this device.`)).toBeVisible();
    await expect(row.getByRole("alert")).toHaveCount(0);

    // its record asks for more than was allowed: Settings signs out of what the allowed version had, and offers no
    // sign-in for what no card has shown
    await row.getByRole("button", { name: "Sign in" }).click();
    await expect(row.getByRole("button", { name: "Stop waiting" })).toBeVisible();
    await comeBack("c3");
    await expect(row.getByText(`Signed in to ${host} on this device.`)).toBeVisible();
    const cur = await api(hubState(), "GET", `notes/${note.id}`) as { metadata: { services: { oauth: { scope: string[] } }[] }; updatedAt: string };
    const services = cur.metadata.services.map((s) => ({ ...s, oauth: { ...s.oauth, scope: [...s.oauth.scope, "urn:synapse:admin:*"] } }));
    await api(hubState(), "PATCH", `notes/${note.id}`, { metadata: { services }, if_updated_at: cur.updatedAt });
    await page.reload();
    await expect(row.getByText("Signed in to its servers, as the version you allowed.")).toBeVisible();
    await expect(row.getByRole("button", { name: "Sign in" })).toHaveCount(0);
    await row.getByRole("button", { name: "Sign out" }).click();
    await expect(row.getByText("Signed in to its servers")).toHaveCount(0);
  } finally {
    await api(hubState(), "DELETE", `notes/${note.id}`).catch(() => {});
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test("a browser tab says to open the app, and signs in nowhere", async ({ page }) => {
  test.setTimeout(90_000);
  const note = await record(hubState(), "create", {
    path: "Applets/Matrix tab", extension: "tsx", tags: ["applet"], body,
    fields: { needs: 26, applet: { contract: 2, id: "matrix-tab", name: "Matrix tab", glyph: "◍" },
      services: [{ id: "chat", kind: "http", url: "https://matrix.example/_matrix/client/v3/", auth: "oauth2", methods: ["GET"], oauth: { issuer: "https://account.matrix.example/", scope: ["urn:matrix:client:api:*"] } }] },
  });
  try {
    await page.goto(`/v/${VAULT}?with=vault`);
    await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Matrix tab/ }).click();
    await expect(page.getByRole("region", { name: /asking for access/ })).toContainText("Signs in to matrix.example as you on account.matrix.example's page.");
    await page.getByRole("button", { name: "Allow" }).click();
    const step = page.getByRole("region", { name: "Sign in to account.matrix.example" });
    await expect(step).toContainText("Open Parachute's app on this device to sign in.", { timeout: 20_000 });
    await expect(step.getByRole("button", { name: /^Sign in/ })).toHaveCount(0);
  } finally { await api(hubState(), "DELETE", `notes/${note.id}`).catch(() => {}); }
});

test("two servers: each sign-in is offered in turn, and Not now on one leaves the other", async ({ page }) => {
  test.setTimeout(90_000);
  const two = `import { useEffect, useState } from "react";
import { Page, services } from "parachute";
export default function Both() {
  const [n, setN] = useState("");
  // both answered: which of them are signed in
  useEffect(() => { void Promise.all(["one", "two"].map((id) => services.fetch(id, "x").then(() => id, () => ""))).then((a) => setN(a.join(""))); }, []);
  return <Page title="Both">Here {n}</Page>;
}
`;
  const service = (id: string, port: number) => ({ id, kind: "http", url: `http://127.0.0.1:${port}/api/`, auth: "oauth2", methods: ["GET"], oauth: { issuer: `http://127.0.0.1:${port}`, scope: ["read"] } });
  await page.addInitScript((k) => { if (window === window.top) (window as unknown as { __parachuteE2EKey: string }).__parachuteE2EKey = k; }, Buffer.from(generateSecretKey()).toString("hex"));
  const note = await record(hubState(), "create", { path: "Applets/Both", extension: "tsx", tags: ["applet"], body: two,
    fields: { needs: 26, applet: { contract: 2, id: "both", name: "Both", glyph: "◍" }, services: [service("one", 9), service("two", 19)] } });
  try {
    await page.goto(`/v/${VAULT}?with=vault`);
    await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Both/ }).click();
    await page.getByRole("button", { name: "Allow" }).click();
    const step = (port: number) => page.getByRole("region", { name: `Sign in to 127.0.0.1:${port} on this device` });
    await expect(step(9)).toBeVisible({ timeout: 20_000 });
    await expect(step(19)).toHaveCount(0);
    await step(9).getByRole("button", { name: "Not now" }).click();
    // signed in to the other, the applet starts again, and the one put away stays away
    await step(19).getByRole("button", { name: /^Sign in to/ }).click();
    await page.waitForFunction(() => "__parachuteE2ESignIn" in window);
    await page.route("http://127.0.0.1:19/**", (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ access_token: "t-two-secret", token_type: "Bearer" }) }));
    await page.evaluate(async () => {
      const w = window as unknown as { __parachuteE2ESignIn: { state: string; issuer: string }; __parachuteE2EReturn(u: string): Promise<unknown> };
      await w.__parachuteE2EReturn(`computer.parachute:/oauth/callback?state=${w.__parachuteE2ESignIn.state}&code=c&iss=${encodeURIComponent(w.__parachuteE2ESignIn.issuer)}`);
    });
    await expect(step(19)).toHaveCount(0);
    await expect(frame(page).getByText("Here two")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("region", { name: /^Sign in to/ })).toHaveCount(0);
  } finally { await api(hubState(), "DELETE", `notes/${note.id}`).catch(() => {}); }
});
