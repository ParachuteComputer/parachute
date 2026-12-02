// Pieces, slice 1 (applets/pieces.tsx, docs/design/PIECES.md), the whole loop against a real hub and the fake relay
// (e2e/services/servers.ts: it signs people in and checks every signature, so CI runs it): a new loose piece, written,
// attached to a room, sent (the kind-9 event lands on the relay with the exact shape, and the receipt shows), then "Uni"
// writes a strand and a question through the vault's MCP, as Uni's room does; they appear beside their paragraphs as
// they land (no reload), and an answer tapped there is saved as the reader's own `response` record. At a phone's size
// and a computer's; the screenshots go to docs/design/pieces/.
import { mkdirSync } from "node:fs";
import { expect, test } from "./test";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { api, hubState, record, VAULT } from "./hub";
import { installApplet, ui } from "./helpers";
import { startRelay } from "./services/servers";

test.use({ storageState: "e2e/.signed-in.json" });

const SHOTS = "docs/design/pieces";
const SIZES = [{ name: "phone", width: 412, height: 915 }, { name: "daylight", width: 1440, height: 900 }] as const;
const WORDS = [
  "Volunteers count tide pools on waterproof paper, and someone types it all up a week later.",
  "Photos are the hard part: there is no signal on the rocks, so pictures pile up on phones and go missing.",
  "The species list lives in a spreadsheet the lead keeps. Should a volunteer name what they found, or only suggest it?",
];
type Note = { id: string; path: string; tags?: string[]; metadata?: Record<string, unknown>; content?: string };

for (const size of SIZES) {
  test(`a piece, one round for real (${size.name} ${size.width}×${size.height})`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: size.width, height: size.height });
    mkdirSync(SHOTS, { recursive: true });
    const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${size.name}-${n}.png` });
    const stamp = Date.now().toString(36);
    const title = `Tide-pool survey ${size.name} ${stamp}`;

    const relay = await startRelay();
    const sk = generateSecretKey(), me = getPublicKey(sk);
    const uni = getPublicKey(generateSecretKey());
    const host = generateSecretKey(), at = Math.floor(Date.now() / 1000) - 60;
    const rooms = { volunteering: crypto.randomUUID(), garden: crypto.randomUUID() };
    // as a NIP-29 relay keeps them: who is in each room (39002) and what it is called (39000), signed by the relay
    for (const [name, id] of Object.entries(rooms)) {
      relay.events.push(finalizeEvent({ kind: 39002, created_at: at, content: "", tags: [["d", id], ["p", me], ["p", uni]] }, host));
      relay.events.push(finalizeEvent({ kind: 39000, created_at: at, content: "", tags: [["d", id], ["name", name]] }, host));
    }
    await page.addInitScript((k) => { if (window === window.top) (window as unknown as { __parachuteE2EKey: string }).__parachuteE2EKey = k; }, Buffer.from(sk).toString("hex"));
    // a try that timed out (its cleanup cut short) leaves its applet: a retry starts without it
    for (const n of (await api(hubState(), "GET", `notes?path_prefix=${encodeURIComponent("Applets/Pieces")}`)) as Note[]) if (n.path === "Applets/Pieces") await api(hubState(), "DELETE", `notes/${n.id}`);
    const made = await installApplet("pieces", { relay: relay.url, uni });
    const notes: string[] = [];
    try {
      await page.goto(`/v/${VAULT}?with=vault`);
      await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Pieces/ }).click();
      // the card: its folder, and messages only, in the reader's rooms there
      const card = page.getByRole("region", { name: /asking for access/ });
      await expect(card).toContainText("Pieces/");
      await expect(card).toContainText("messages");
      await expect(card).not.toContainText("reactions");
      await page.getByRole("button", { name: "Allow" }).click();
      const app = page.frameLocator("iframe.applet-frame:visible");

      // a new loose piece
      await expect(app.getByRole("heading", { name: "Pieces", level: 1 })).toBeVisible({ timeout: 20_000 });
      await shot("01-home-empty");
      await app.getByRole("button", { name: "New piece" }).click();
      const naming = app.getByRole("dialog", { name: "New piece" });
      await naming.getByRole("textbox", { name: "What it is about" }).fill(title);
      await naming.getByRole("button", { name: "Start" }).click();
      await expect(app.getByRole("heading", { name: title, level: 1 })).toBeVisible();
      await expect(app.getByText("Loose · nothing wants you")).toBeVisible();

      // write: three paragraphs, saved as they are typed
      await app.getByRole("textbox", { name: "Your words" }).fill(WORDS.join("\n\n"));
      await shot("02-writing");
      await app.getByRole("button", { name: "Done" }).click();
      await expect(app.getByText(WORDS[2])).toBeVisible();
      const [piece] = ((await api(hubState(), "GET", `notes?path_prefix=${encodeURIComponent(`Pieces/${title}`)}&include_metadata=true&include_content=true`)) as Note[]).filter((n) => n.path === `Pieces/${title}`);
      notes.push(piece.id);
      expect(piece.content?.trim()).toBe(WORDS.join("\n\n"));
      expect(piece.metadata).toMatchObject({ kind: "work", round: 0 });
      expect(piece.metadata?.stage).toBeUndefined(); // never published by stage

      // attach it to a room
      await app.getByRole("button", { name: "Loose · attach it" }).click();
      const where = app.getByRole("dialog", { name: "Where it belongs" });
      await where.getByRole("button", { name: /#volunteering/ }).click();
      await expect(app.getByRole("button", { name: "In #volunteering · move" })).toBeVisible();

      // send: the sheet shows the room (the piece's own, chosen) and the exact message
      await app.getByRole("button", { name: "Send round 1" }).click();
      const sheet = app.getByRole("dialog", { name: "Send round 1" });
      await expect(sheet.getByRole("button", { name: /#volunteering, chosen/ })).toBeVisible({ timeout: 15_000 });
      await expect(sheet.getByText(`◆ New on «${title}» · round 1`)).toBeVisible();
      await shot("03-send-sheet");
      // a relay that turns the message away: "Not sent", and the piece keeps round 0 and no receipt
      relay.refuse = (e) => (e.kind === 9 ? "blocked: not today" : null);
      await sheet.getByRole("button", { name: "Send as you to #volunteering" }).click();
      const notSent = app.getByText(/Not sent: .*not today/);
      await expect(notSent).toBeVisible({ timeout: 15_000 });
      // the toast sits over the sheet's foot on a phone: a tap puts it away, as a person would
      await notSent.click();
      await expect(notSent).toBeHidden();
      const refused = (await api(hubState(), "GET", `notes/${piece.id}?include_metadata=true`)) as Note;
      expect(refused.metadata?.round).toBe(0);
      expect(refused.metadata?.sent).toBeUndefined();
      // sent again: the same signed event (a retry, not a copy), once
      relay.refuse = null;
      await sheet.getByRole("button", { name: "Send as you to #volunteering" }).click();
      await expect(app.getByText(/Sent as you/)).toBeVisible({ timeout: 15_000 });
      await expect(app.getByText("Uni is reading")).toBeVisible();

      // the kind-9 event on the relay, exactly
      const sent = relay.events.filter((e) => e.kind === 9 && e.pubkey === me);
      expect(sent).toHaveLength(1);
      const [ev] = sent;
      const [line, address] = ev.content.split("\n");
      expect(line).toBe(`◆ New on «${title}» · round 1`);
      expect(address).toMatch(new RegExp(`/vault/${VAULT}/view/${piece.id}$`));
      expect(ev.tags).toEqual([["h", rooms.volunteering], ["p", uni], ["piece", piece.id, `Pieces/${title}`], ["round", "1"]]);
      // and the receipt on the piece
      const after = (await api(hubState(), "GET", `notes/${piece.id}?include_metadata=true`)) as Note;
      expect(after.metadata).toMatchObject({ round: 1, in: `room:${rooms.volunteering}`, in_name: "volunteering" });
      expect(JSON.parse((after.metadata!.sent as string[])[0])).toMatchObject({ round: 1, room: rooms.volunteering, name: "volunteering", event: ev.id });
      await shot("04-sent");

      // "Uni" answers on the piece, as its room does through the vault's MCP: a strand on p2, a question on p3
      const art = async (n: number, kind: string, on: string, body: string) => {
        const r = await record(hubState(), "create", { path: `Pieces/${title}/1-${kind}-${n}`, body, tags: ["artifact"], fields: { piece: piece.id, round: 1, by: "uni", kind, on } }) as Note;
        notes.push(r.id);
        return r;
      };
      await art(1, "strand", "p2", "Photos held on the phone until there is signal: nothing lost on the rocks.");
      const question = await art(2, "question", "p3", "? Who can name a species?\n* suggest: Volunteers suggest; the lead confirms | The report counts only what the lead saw.\n- anyone: Anyone names it | Faster; the report carries guesses.");
      // they land beside their paragraphs, with no reload
      const p2 = app.getByRole("complementary", { name: "Beside paragraph 2" });
      const p3 = app.getByRole("complementary", { name: "Beside paragraph 3" });
      await expect(p2).toContainText("Photos held on the phone until there is signal", { timeout: 20_000 });
      await expect(p3).toContainText("Who can name a species?", { timeout: 20_000 });
      await expect(app.getByText("Uni answered")).toBeVisible();
      await expect(app.getByText(/1 question wants you/)).toBeVisible();
      // on a phone the margin sits under its paragraph; on a wide screen, beside it
      const para = app.getByText(WORDS[1]);
      const [pb, mb] = [(await para.boundingBox())!, (await p2.boundingBox())!];
      if (size.width < 900) expect(mb.y).toBeGreaterThanOrEqual(pb.y + pb.height - 1);
      else { expect(mb.x).toBeGreaterThanOrEqual(pb.x + pb.width - 1); expect(Math.abs(mb.y - pb.y)).toBeLessThan(40); }
      await p3.scrollIntoViewIfNeeded();
      await shot("05-uni-answered");
      // home puts what wants the reader first, then opens the piece again where it was
      await app.getByRole("button", { name: "Pieces" }).first().click();
      await expect(app.getByRole("button", { name: new RegExp(`^${title}.*1 question to answer`) })).toBeVisible();
      await shot("06-home-wants-you");
      await app.getByRole("button", { name: new RegExp(`^${title}.*1 question to answer`) }).click();
      await expect(p3).toContainText("Who can name a species?");

      // answer inline: tap the suggested option; the response is the reader's own record
      await p3.getByRole("button", { name: /Volunteers suggest; the lead confirms, suggested/ }).click();
      await expect(p3.getByRole("button", { name: /Volunteers suggest; the lead confirms, suggested, chosen/ })).toBeVisible({ timeout: 15_000 });
      await expect(app.getByText(/nothing wants you/)).toBeVisible();
      const responses = ((await api(hubState(), "GET", `notes?path_prefix=${encodeURIComponent(`Pieces/${title}/1-response-`)}&include_metadata=true&include_content=true`)) as Note[]);
      expect(responses).toHaveLength(1);
      notes.push(responses[0].id);
      expect(responses[0].path).toBe(`Pieces/${title}/1-response-1`);
      expect(responses[0].metadata).toMatchObject({ piece: piece.id, round: 1, by: "person", kind: "response", on: "p3", to: question.id, choice: "suggest" });
      expect(responses[0].content?.trim()).toBe("Volunteers suggest; the lead confirms");
      expect(responses[0].tags ?? []).toContain("artifact");
      expect(responses[0].tags ?? []).not.toContain("piece");
      await shot("07-answered");

      // home: the piece, attached, and no longer wanting anything
      await app.getByRole("button", { name: "Pieces" }).first().click();
      await expect(app.getByRole("heading", { name: "Pieces", level: 1 })).toBeVisible();
      await expect(app.getByRole("button", { name: new RegExp(`^${title}`) })).toBeVisible();
      await shot("08-home");
    } finally {
      await made.remove();
      for (const id of notes.reverse()) await api(hubState(), "DELETE", `notes/${id}`).catch(() => {});
      await relay.close();
    }
  });
}
