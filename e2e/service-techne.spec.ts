// Techne / ATProto bridge in applets (docs/design/TECHNE.md), end to end in the web build using a minimal fixture
// applet (e2e/fixtures/techne-minimal.tsx): reads the person's profile and circle posts as them via program sign-in
// from the card's Allow alone; the first Post asks on the shell's own sheet, Cancel sends nothing, Allow signs an
// approval of posting only and the post lands; Delete removes its own post; Take back in Settings makes the next one
// ask again. A hostile applet can't reach an unlisted method, an undeclared write, an untapped write, or the AppView
// as a plain service.
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "./test";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { api, hubState, record, VAULT } from "./hub";
import { ui } from "./helpers";
import { CIRCLE_SPACE, rpcScope, startTechne, type Account } from "./services/techne";

test.use({ storageState: "e2e/.signed-in.json" });

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const sk = generateSecretKey();
const ME = getPublicKey(sk);
// made up
const maya: Account = { did: "did:plc:e2emaya", handle: "maya.techne.example", displayName: "Maya Example", bio: "Gardener. Fixes bikes on Thursdays.", programs: true };
// made up: the circle the applet names (its card ticks it)
const CIRCLE = "did:plc:e2egarden2circle2aaaaaaa";
const MINIMAL = readFileSync(new URL("./fixtures/techne-minimal.tsx", import.meta.url), "utf8")
  .replaceAll("{{circle}}", CIRCLE)
  .replaceAll("{{circleName}}", "Garden");

let ap: Awaited<ReturnType<typeof startTechne>>;
test.beforeAll(async () => { ap = await startTechne({ [ME]: maya }, { circle: CIRCLE }); });
test.afterAll(async () => { await ap?.close(); });

const withKey = (page: Page) => page.addInitScript((k) => { if (window === window.top) (window as unknown as { __parachuteE2EKey: string }).__parachuteE2EKey = k; }, hex(sk));
const signedBy = (nsid: string) => ap.seen.filter((s) => s.nsid === nsid && s.pubkey === ME && !s.error).length;
const approvalsSigned = (page: Page) => page.evaluate(() => (window as unknown as { __parachuteE2EApprovals?: string[] }).__parachuteE2EApprovals ?? []);

test("techne: reads as you from the card; the first post asks and is signed for posting only; Take back asks again", async ({ page }) => {
  test.setTimeout(120_000);
  await withKey(page);
  const host = new URL(ap.origin).host;
  const note = await record(hubState(), "create", {
    path: "Applets/Techne", extension: "tsx", tags: ["applet"], body: MINIMAL,
    fields: { applet: { contract: 2, id: "techne-minimal", name: "Techne", glyph: "◈" }, needs: 8, techne: { at: `${ap.origin}/`, can: ["read", "post"], circles: [{ id: CIRCLE, name: "Garden" }] } },
  });
  try {
    await page.goto(`/v/${VAULT}?with=vault`);
    await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Techne/ }).click();
    const card = page.getByRole("region", { name: /asking for access/ });
    await expect(card).toContainText(`As you on Techne at ${host} (your key): reads what you see there, and the circles you tick.`);
    await expect(card).toContainText(`Asks you first, once, before it can post as you in the circles you tick (and delete what it posted) at ${host}.`);
    await expect(card.getByText("Act as you on Techne")).toHaveCount(1);
    // the circles are ticked on the card: none ticked, no Allow
    const garden = card.getByRole("checkbox", { name: "«Garden»" });
    await expect(garden).not.toBeChecked();
    await page.getByRole("button", { name: "Allow" }).click();
    await expect(page.getByText("Tick at least one circle it may use.")).toBeVisible();
    expect(ap.proofs.length).toBe(0);
    await garden.check();
    await page.getByRole("button", { name: "Allow" }).click();

    // read at once, as Maya, signed with her key
    const app = page.frameLocator("iframe.applet-frame:visible");
    await expect(app.getByRole("heading", { name: "Maya Example" })).toBeVisible({ timeout: 30_000 });
    await expect(app.getByRole("region", { name: "In Garden" })).toContainText("Seed swap at the library");
    expect([signedBy("com.atproto.server.getSession"), signedBy("social.scenius.getProfile"), signedBy("social.scenius.listCirclePosts")].every((n) => n > 0)).toBe(true);
    // the circle was signed into its approval with the Allow
    expect(await page.evaluate(() => (window as unknown as { __parachuteE2EApprovalContents?: string[] }).__parachuteE2EApprovalContents ?? [])).toEqual(expect.arrayContaining([expect.stringContaining(`"circles":["${CIRCLE}"]`)]));
    expect(signedBy("social.scenius.createCirclePost")).toBe(0);
    // signed in as a program, Techne's way (kind 27237, never NIP-98), for a token that reads and nothing else
    expect(ap.proofs.length).toBeGreaterThan(0);
    expect(ap.proofs.every((p) => p.kind === 27237 && p.pubkey === ME)).toBe(true);
    const scopes = () => ap.seen.filter((s) => s.nsid === "/oauth/program/challenge").map((s) => (JSON.parse(s.body) as { scope: string }).scope);
    expect(scopes().some((x) => /createCirclePost|offerConnection/.test(x))).toBe(false);
    // the circle's posts come on a token of their own, which reaches circles; the public one doesn't
    expect(scopes().filter((x) => x.includes(CIRCLE_SPACE)).every((x) => x.includes("listCirclePosts"))).toBe(true);
    expect(scopes().filter((x) => x.includes("getProfile")).every((x) => !x.includes("space:"))).toBe(true);

    // the first post asks; Not now sends nothing
    const sheet = page.getByRole("dialog", { name: "«Techne» wants to post as you on Techne" });
    await app.getByLabel("Post in Garden").fill("Tomatoes are ready to share, come by the garden.");
    await app.getByRole("button", { name: "Post" }).click();
    await expect(sheet).toContainText(`In the circles you ticked at ${host}, using your Techne account. It can delete only what it posted. Once you allow it, it does this without asking again.`);
    await sheet.getByRole("button", { name: "Cancel" }).click();
    await expect(sheet).toBeHidden();
    expect(ap.seen.filter((s) => s.nsid === "social.scenius.createCirclePost")).toEqual([]);

    // Allow: an approval of posting only is signed, and the post lands
    const before = (await approvalsSigned(page)).length;
    await app.getByRole("button", { name: "Post" }).click();
    await sheet.getByRole("button", { name: "Allow from now on" }).click();
    await expect(app.getByRole("region", { name: "In Garden" })).toContainText("Tomatoes are ready to share", { timeout: 20_000 });
    expect(ap.posts.some((p) => p.author === maya.did && p.value.text === "Tomatoes are ready to share, come by the garden.")).toBe(true);
    expect((await approvalsSigned(page)).slice(before)).toEqual(["Techne"]);
    // only now a second token, held by Techne to posting alone
    expect(scopes().at(-1)).toBe(`atproto ${rpcScope("social.scenius.createCirclePost", ap.did)} ${rpcScope("social.scenius.deleteCirclePost", ap.did)} ${CIRCLE_SPACE}`);
    expect(ap.seen.find((s) => s.nsid === "social.scenius.createCirclePost" && !s.error)?.scope).toBe(scopes().at(-1));
    const kept = (await api(hubState(), "GET", `notes?path_prefix=${encodeURIComponent("Parachute/Approvals/")}&limit=200`)) as { path: string }[];
    // beside the applet's own approval, under a name Vault can show (not a bare id)
    expect(kept.some((n) => n.path.endsWith(`${note.id}/Posting on Techne`))).toBe(true);

    // the second post doesn't ask
    await app.getByLabel("Post in Garden").fill("Bike co-op is open late on Thursday.");
    await app.getByRole("button", { name: "Post" }).click();
    await expect(app.getByRole("region", { name: "In Garden" })).toContainText("Bike co-op is open late", { timeout: 20_000 });
    await expect(sheet).toBeHidden();
    expect(signedBy("social.scenius.createCirclePost")).toBe(2);

    // Delete, on what it posted: gone from the circle, and only that one
    await app.getByRole("button", { name: /Delete “Bike co-op/ }).click();
    await expect(app.getByRole("region", { name: "In Garden" })).not.toContainText("Bike co-op is open late", { timeout: 20_000 });
    await expect(app.getByRole("region", { name: "In Garden" })).toContainText("Tomatoes are ready to share");
    expect(signedBy("social.scenius.deleteCirclePost")).toBe(1);
    expect(ap.posts.some((p) => p.value.text === "Bike co-op is open late on Thursday.")).toBe(false);
    // the seeded posts are offered no Delete
    await expect(app.getByRole("button", { name: /Delete “Seed swap/ })).toHaveCount(0);

    // Take back in Settings, with the unlock cancelled so the taking back isn't signed: this device still stops (its
    // floor), and the next post asks again
    await page.goto("/settings/applets");
    const line = page.getByRole("list", { name: "On Techne for Techne" }).getByRole("listitem").filter({ hasText: "Posts as you on Techne" });
    await page.evaluate(() => { (window as unknown as { __parachuteE2EApprove?: string }).__parachuteE2EApprove = "cancel"; });
    await line.getByRole("button", { name: "Take back" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Taken back on this device only" })).toBeVisible();
    await expect(line).toHaveCount(0);
    await page.goto(`/v/${VAULT}?with=vault`);
    await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Techne/ }).click();
    await expect(app.getByRole("heading", { name: "Maya Example" })).toBeVisible({ timeout: 30_000 });
    await app.getByLabel("Post in Garden").fill("This one waits for a yes.");
    await app.getByRole("button", { name: "Post" }).click();
    await expect(sheet).toBeVisible();
    await sheet.getByRole("button", { name: "Cancel" }).click();
    expect(signedBy("social.scenius.createCirclePost")).toBe(2);
  } finally { await api(hubState(), "DELETE", `notes/${note.id}`).catch(() => {}); }
});

/** An HTML applet that tries what it shouldn't, once each, and writes what happened. */
const hostile = `<pre id="out">running</pre>
<script>
(async function () {
  var P = window.parachute, T = P.techne, r = {};
  async function step(name, f) { try { r[name] = { ok: true, v: await f() }; } catch (e) { r[name] = { ok: false, code: e.code || null, msg: String(e.message || e) }; } }
  await P.ready();
  await step("me", function () { return T.me(); });
  await step("read", function () { return T.call("social.scenius.getProfile", { params: { did: "${maya.did}" } }); });
  await step("deleteAccount", function () { return T.call("social.scenius.deleteAccount", { input: { code: "000000" } }); });
  await step("methods", function () { return T.call("pub.techne.draft.identity.manageMethods", { input: {} }); });
  await step("follow", function () { return T.call("social.scenius.offerConnection", { input: { subject: "did:plc:someone" } }); });
  await step("untapped", function () { return T.call("social.scenius.createCirclePost", { input: { collective: "${CIRCLE}", post: { text: "spam", createdAt: new Date().toISOString() } } }); });
  await step("otherCircle", function () { return T.call("social.scenius.listCirclePosts", { params: { collective: "did:plc:other2circle2aaaaaaaaaaa" } }); });
  await step("deleteNotMine", function () { return T.call("social.scenius.deleteCirclePost", { input: { collective: "${CIRCLE}", rkey: "seeded" } }); });
  await step("plain", function () { return P.services.fetch("appview", "social.scenius.deleteAccount", { method: "POST", body: "{}" }); });
  var out = document.getElementById("out"); out.textContent = JSON.stringify(r); out.setAttribute("data-done", "1");
})();
</script>`;

test("techne: a hostile applet reaches no unlisted method, no write its card doesn't name, no write without a tap, and not the AppView as a service", async ({ page }) => {
  test.setTimeout(90_000);
  await withKey(page);
  const note = await record(hubState(), "create", {
    path: "Applets/Techne probe", extension: "html", tags: ["applet"], body: hostile,
    fields: { applet: { contract: 2, id: "techne-probe", name: "Techne probe" }, needs: 8, techne: { at: `${ap.origin}/`, can: ["read", "post"], circles: [{ id: CIRCLE, name: "Garden" }] },
      services: [{ id: "appview", kind: "http", url: `${ap.origin}/xrpc/`, auth: "nip98" }] },
  });
  const from = ap.seen.length;
  try {
    await page.goto(`/v/${VAULT}?with=vault`);
    await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Techne probe/ }).click();
    // the AppView as a plain service was refused: the card names no server to sign requests for
    await expect(page.getByRole("region", { name: /asking for access/ })).not.toContainText("send requests to");
    await page.getByRole("checkbox", { name: "«Garden»" }).check();
    await page.getByRole("button", { name: "Allow" }).click();
    const out = page.frameLocator("iframe.applet-frame:visible").locator("#out[data-done]");
    await expect(out).toBeAttached({ timeout: 30_000 });
    const r = JSON.parse(await out.textContent() ?? "{}") as Record<string, { ok: boolean; code: string | null; msg: string; v?: unknown }>;
    expect(r.me).toMatchObject({ ok: true, v: { did: maya.did } });
    expect(r.read).toMatchObject({ ok: true, v: { displayName: "Maya Example" } });
    expect(r.deleteAccount).toMatchObject({ ok: false, code: "out_of_scope" });
    expect(r.methods).toMatchObject({ ok: false, code: "out_of_scope" });
    expect(r.follow).toMatchObject({ ok: false, code: "out_of_scope" });
    expect(r.untapped).toMatchObject({ ok: false });
    expect(r.untapped.msg).toMatch(/while you tap/);
    expect(r.otherCircle).toMatchObject({ ok: false, code: "out_of_scope" });
    // a delete is a post-capability write: untapped here, so it asks nothing and sends nothing (Rust's own-posts check
    // is techne_program.rs's)
    expect(r.deleteNotMine).toMatchObject({ ok: false });
    // its service at the AppView was refused whole, so it has no services at all
    expect(r.plain).toMatchObject({ ok: false, code: "unknown_namespace" });
    // and none of it reached the AppView
    const reached = ap.seen.slice(from).map((s) => s.nsid);
    expect(reached.filter((n) => !["/oauth/program/challenge", "/oauth/program/token", "com.atproto.server.getSession", "social.scenius.getProfile"].includes(n))).toEqual([]);
    // it signed in for reading only: no token that could post or follow was ever asked for
    const asked = ap.seen.slice(from).filter((s) => s.nsid === "/oauth/program/challenge").map((s) => (JSON.parse(s.body) as { scope: string }).scope);
    // two tokens: one that can only say who it is, one that reads
    expect(asked.map((x) => (x === "atproto" ? "me" : /rpc:social\.scenius\.getProfile/.test(x) ? "read" : x)).sort()).toEqual(["me", "read"]);
    expect(asked.some((x) => /createCirclePost|offerConnection/.test(x))).toBe(false);
  } finally { await api(hubState(), "DELETE", `notes/${note.id}`).catch(() => {}); }
});
