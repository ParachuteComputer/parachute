// Batch writes (createRecords / updateRecords) and large field-only listings (limit up to 500) over the frame, against
// a real Parachute hub (T-476):
//   1. Languages seeds 41 words + 123 cards (164 writes) in <= 2 frame calls and 0 reload reads after seeding.
//   2. A 1,500-record field listing (no bodies) finishes in <= 4 frame calls (bodies still cap at 50), and
//      vault.updateRecords updates multiple records in 1 frame call.
import { expect, test } from "./test";
import { appletRecord } from "../applets/record.ts";
import { api, hubState, record, VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json", viewport: { width: 390, height: 844 } });
test.setTimeout(240_000);

type Note = { id: string; path: string; metadata?: Record<string, unknown>; updatedAt?: string };
type FrameCall = { method: string; path: string };

const listHub = async (prefix: string): Promise<Note[]> => {
  const out: Note[] = [];
  for (let offset = 0; ; offset += 500) {
    const page = await api(hubState(), "GET", `notes?path_prefix=${encodeURIComponent(prefix)}&include_metadata=true&limit=500&offset=${offset}`) as Note[];
    out.push(...page);
    if (page.length < 500) return out;
  }
};

/** Record every vault frame-fetch (`pfr: 1`) message posted by an applet iframe to the host page. */
const RECORD_PFR = () => {
  const w = window as unknown as { __pfr?: FrameCall[] };
  w.__pfr = [];
  window.addEventListener("message", (e) => {
    const m = e.data;
    if (m && typeof m === "object" && m.pfr === 1 && m.channel === "vault") {
      w.__pfr!.push({ method: String(m.method || "GET").toUpperCase(), path: String(m.path || "") });
    }
  });
};

test("Languages seeds 164 records (41 words + 123 cards) in <= 2 frame calls with no reload after seeding", async ({ page }) => {
  const h = hubState();
  const made: string[] = [];
  await page.addInitScript(RECORD_PFR);
  const applet = await record(h, "create", appletRecord("languages"));
  made.push(applet.id);
  const hubWrites: string[] = [];
  let trackingHub = false;
  page.on("request", (req) => {
    if (!trackingHub) return;
    const u = new URL(req.url());
    if (req.method() === "POST" && (u.pathname.endsWith("/api/notes") || u.pathname.endsWith("/api/records"))) {
      hubWrites.push(`${req.method()} ${u.pathname}`);
    }
  });
  try {
    await page.goto(`/v/${VAULT}/a/${applet.id}`);
    await page.getByRole("button", { name: "Allow" }).click();
    const f = page.frameLocator("iframe.applet-frame:visible");
    await expect(f.getByText(/No words yet/)).toBeVisible({ timeout: 30_000 });

    // Start counting right before clicking "Add the starter words"
    await page.evaluate(() => { (window as unknown as { __pfr: FrameCall[] }).__pfr = []; });
    trackingHub = true;
    const t0 = Date.now();
    await f.getByRole("button", { name: "Add the starter words" }).click();
    await expect(f.getByRole("heading", { name: "Spanish today" })).toBeVisible({ timeout: 60_000 });
    await expect(f.getByRole("region", { name: "Today's plan" })).toContainText("5 new words", { timeout: 30_000 });
    const ms = Date.now() - t0;
    trackingHub = false;

    const calls = await page.evaluate(() => (window as unknown as { __pfr: FrameCall[] }).__pfr);
    const writeCalls = calls.filter((c) => c.method === "POST" || c.method === "PATCH");
    const readCalls = calls.filter((c) => c.method === "GET");
    console.log(`[T-476 e2e] Languages seed (164 records): ${writeCalls.length} write frame calls, ${readCalls.length} read frame calls, ${hubWrites.length} hub POSTs, ${ms} ms`);

    const words = await listHub("Words/");
    const cards = await listHub("Cards/");
    expect(words).toHaveLength(41);
    expect(cards).toHaveLength(123);
    expect(writeCalls.length).toBeLessThanOrEqual(2);
    expect(readCalls.length).toBe(0);
    expect(hubWrites.length).toBeLessThanOrEqual(2);
  } finally {
    for (const r of [...await listHub("Words/"), ...await listHub("Cards/")]) made.push(r.id);
    for (const id of made) await api(h, "DELETE", `notes/${id}`).catch(() => {});
  }
});

test("1,500-record field listing finishes in <= 4 frame calls (bodies keep 50) and updateRecords runs in 1 frame call", async ({ page }) => {
  const h = hubState();
  const made: string[] = [];
  await page.addInitScript(RECORD_PFR);

  // Seed 1,500 records in Bulk/ via 3 batch POSTs of 500 directly to the hub
  for (let b = 0; b < 3; b++) {
    const batch = Array.from({ length: 500 }, (_, j) => {
      const idx = b * 500 + j;
      return {
        path: `Bulk/Item ${String(idx).padStart(4, "0")}`,
        content: `Body for item ${idx}`,
        tags: ["item"],
        metadata: { idx, group: idx % 10 },
      };
    });
    const created = await api(h, "POST", "notes", { notes: batch }) as Note[];
    for (const n of created) made.push(n.id);
  }

  const probeBody = `import { useState } from "react";
import { Button, Page, vault, type AppletRecord } from "parachute";
export default function BatchProbe() {
  const [out, setOut] = useState<string>("ready");
  const runList = async () => {
    const all: AppletRecord[] = [];
    let calls = 0;
    for (let offset = 0; offset <= 5000; offset += 500) {
      calls++;
      const page = await vault.queryRecords({ pathPrefix: "Bulk/", includeFields: true, limit: 500, offset, orderBy: "updated_at", sort: "asc" });
      all.push(...page);
      if (page.length < 500) break;
    }
    const bodies = await vault.queryRecords({ pathPrefix: "Bulk/", includeBody: true, limit: 500, offset: 0, orderBy: "updated_at", sort: "asc" });
    setOut(JSON.stringify({ total: all.length, unique: new Set(all.map((r) => r.id)).size, listCalls: calls, sampleField: all[0]?.fields?.idx, hasBody: "body" in (all[0] ?? {}), bodyPageLen: bodies.length }));
  };
  const runBatchUpdate = async () => {
    const ten = await vault.queryRecords({ pathPrefix: "Bulk/", includeFields: true, limit: 10, offset: 0, orderBy: "updated_at", sort: "asc" });
    const updated = await vault.updateRecords!(ten.map((r, i) => ({ id: r.id, if_updated_at: r.updatedAt ?? "", fields: { bumped: i + 1 } })));
    setOut(JSON.stringify({ updated: updated.length, firstBumped: updated[0]?.fields?.bumped, lastBumped: updated[updated.length - 1]?.fields?.bumped }));
  };
  return (
    <Page title="Batch probe">
      <div className="pa-actions">
        <Button onClick={() => void runList()}>Run list</Button>
        <Button onClick={() => void runBatchUpdate()}>Run update</Button>
      </div>
      <pre id="out">{out}</pre>
    </Page>
  );
}
`;
  const probe = await record(h, "create", {
    path: "Applets/Batch Probe",
    extension: "tsx",
    tags: ["applet"],
    body: probeBody,
    fields: {
      applet: {
        contract: 2,
        id: "batch-probe",
        name: "Batch Probe",
        access: [{ vault: "here", allow: [{ path: "Bulk/", verbs: ["read", "create", "update"] }] }],
      },
      opens: [{ type: "item", path: "Bulk/" }],
    },
  });
  made.push(probe.id);

  try {
    await page.goto(`/v/${VAULT}/a/${probe.id}`);
    await page.getByRole("button", { name: "Allow" }).click();
    const f = page.frameLocator("iframe.applet-frame:visible");
    await expect(f.locator("#out")).toHaveText("ready", { timeout: 30_000 });

    // 1. 1,500-record field-only listing + 50-cap check for bodies
    await page.evaluate(() => { (window as unknown as { __pfr: FrameCall[] }).__pfr = []; });
    const t0 = Date.now();
    await f.getByRole("button", { name: "Run list" }).click();
    await expect(f.locator("#out")).toContainText('"total":1500', { timeout: 60_000 });
    const listMs = Date.now() - t0;
    const listRes = JSON.parse((await f.locator("#out").textContent())!) as { total: number; unique: number; listCalls: number; sampleField: unknown; hasBody: boolean; bodyPageLen: number };
    const listPfr = await page.evaluate(() => (window as unknown as { __pfr: FrameCall[] }).__pfr);
    const fieldOnlyPfr = listPfr.filter((c) => c.method === "GET" && !c.path.includes("include_content=true"));
    console.log(`[T-476 e2e] 1,500-record field listing: ${fieldOnlyPfr.length} frame calls (body page cap: ${listRes.bodyPageLen}), ${listMs} ms`);
    expect(listRes.total).toBe(1500);
    expect(listRes.unique).toBe(1500);
    expect(listRes.hasBody).toBe(false);
    expect(typeof listRes.sampleField).toBe("number");
    expect(listRes.listCalls).toBeLessThanOrEqual(4);
    expect(fieldOnlyPfr.length).toBeLessThanOrEqual(4);
    expect(listRes.bodyPageLen).toBe(50);

    // 2. Batch updateRecords (10 records in 1 frame call)
    await page.evaluate(() => { (window as unknown as { __pfr: FrameCall[] }).__pfr = []; });
    await f.getByRole("button", { name: "Run update" }).click();
    await expect(f.locator("#out")).toContainText('"updated":10', { timeout: 60_000 });
    const updRes = JSON.parse((await f.locator("#out").textContent())!) as { updated: number; firstBumped: number; lastBumped: number };
    const updPfr = await page.evaluate(() => (window as unknown as { __pfr: FrameCall[] }).__pfr);
    const patchPfr = updPfr.filter((c) => c.method === "PATCH");
    console.log(`[T-476 e2e] batch updateRecords (10 records): ${patchPfr.length} PATCH frame call`);
    expect(updRes).toEqual({ updated: 10, firstBumped: 1, lastBumped: 10 });
    expect(patchPfr).toHaveLength(1);
  } finally {
    for (const id of made) await api(h, "DELETE", `notes/${id}`).catch(() => {});
  }
});

test("Languages loads cards field-only, lazily backfills legacy reviewed cards once, and preserves body on answer (T-566)", async ({ page }) => {
  const h = hubState();
  const made: string[] = [];
  await page.addInitScript(RECORD_PFR);
  const applet = await record(h, "create", appletRecord("languages"));
  made.push(applet.id);
  const day = (d = 0) => {
    const t = new Date(Date.now() + d * 86_400_000);
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
  };
  const legacyLines = [
    `- ${day(-20)} 09-10 · Good · new → 1d · ease 2.50 · due ${day(-19)}`,
    `- ${day(-18)} 09-15 · Good · 1d → 3d · ease 2.50 · due ${day(-15)}`,
  ];
  const legacyBody = `My own note about water.\n${legacyLines.join("\n")}\n`;

  try {
    // Seed 20 Spanish words (60 cards: 1 legacy reviewed card with body-only history + 59 unreviewed new cards)
    const wordsBatch = Array.from({ length: 20 }, (_, i) => ({
      path: `Words/Spanish/palabra${String(i).padStart(2, "0")}`,
      content: "",
      types: ["word"],
      metadata: { language: "spanish", gloss: `meaning ${i}`, cue: `cue ${i}` },
    }));
    const createdWords = await api(h, "POST", "notes", { notes: wordsBatch }) as Note[];
    for (const w of createdWords) made.push(w.id);

    const cardsBatch = createdWords.flatMap((w, wi) =>
      (["picture-to-word", "word-to-meaning", "script"] as const).map((ask, ai) => {
        const isLegacy = wi === 0 && ai === 0;
        return {
          path: `Cards/Spanish/palabra${String(wi).padStart(2, "0")} ${ask}`,
          content: isLegacy ? legacyBody : "",
          types: ["card"],
          metadata: isLegacy
            ? { word: w.path, ask, language: "spanish", state: "review", due: day(-15), interval: 3, ease: 2.5, reps: 2, lapses: 0, last_reviewed: `${day(-18)}T09:15:00.000Z` }
            : { word: w.path, ask, language: "spanish", state: "new", due: day(0), interval: 0, reps: 0, lapses: 0 },
        };
      }),
    );
    const createdCards = await api(h, "POST", "notes", { notes: cardsBatch }) as Note[];
    for (const c of createdCards) made.push(c.id);
    const legacyCardId = createdCards[0].id;

    // 1. First load: lists 60 cards in 1 field-only call (limit=500), reads ONLY the 1 legacy card's body, backfills fields.reviews
    await page.goto(`/v/${VAULT}/a/${applet.id}`);
    await page.getByRole("button", { name: "Allow" }).click();
    const f = page.frameLocator("iframe.applet-frame:visible");
    await expect(f.getByRole("heading", { name: "Spanish today" })).toBeVisible({ timeout: 30_000 });
    await expect(f.getByRole("region", { name: "Today's plan" })).toContainText("1 review", { timeout: 30_000 });

    // a hub that can't order by created_at (core 0.8) refuses each ordered listing, and the applet lists again unordered:
    // when any card listing went unordered, the ordered ones were those refusals, not reads
    const cardReads = (cs: FrameCall[]) => {
      const lists = cs.filter((c) => c.method === "GET" && c.path.includes("Cards%2F"));
      return lists.some((c) => !c.path.includes("order_by")) ? lists.filter((c) => !c.path.includes("order_by")) : lists;
    };
    const isSingleGet = (c: FrameCall) => c.method === "GET" && (/\/api\/notes\/[^?]+/.test(c.path) || /[?&]id=/.test(c.path));
    const firstCalls = await page.evaluate(() => (window as unknown as { __pfr: FrameCall[] }).__pfr);
    const firstCardLists = cardReads(firstCalls);
    const firstSingleGets = firstCalls.filter(isSingleGet);
    console.log(`[T-566 e2e] Languages first load (60 cards, 1 legacy): ${firstCardLists.length} card list call(s), ${firstSingleGets.length} single get(s)`);
    expect(firstCardLists.length).toBeLessThanOrEqual(2);
    expect(firstCardLists.every((c) => !c.path.includes("include_content=true"))).toBe(true);
    expect(firstSingleGets).toHaveLength(1);

    // Hub now has fields.reviews on the legacy card, and its body (with personal note) is untouched
    const backfilled = await api(h, "GET", `notes/${legacyCardId}?include_content=true&include_metadata=true`) as { content: string; metadata: Record<string, unknown> };
    expect(backfilled.metadata.reviews).toEqual(legacyLines);
    expect(backfilled.content).toBe(legacyBody);

    // 2. Second load (reload): 1 field-only card list call, ZERO single body fetches, ZERO PATCH writes
    await page.reload();
    await page.evaluate(() => { (window as unknown as { __pfr: FrameCall[] }).__pfr = []; });
    await page.getByRole("button", { name: "Open Languages" }).click().catch(() => {});
    await expect(f.getByRole("region", { name: "Today's plan" })).toContainText("1 review", { timeout: 30_000 });
    const reloadCalls = await page.evaluate(() => (window as unknown as { __pfr: FrameCall[] }).__pfr);
    const reloadCardLists = cardReads(reloadCalls);
    const reloadSingleGets = reloadCalls.filter(isSingleGet);
    const reloadPatches = reloadCalls.filter((c) => c.method === "PATCH");
    console.log(`[T-566 e2e] Languages second load (backfilled): ${reloadCardLists.length} card list call(s), ${reloadSingleGets.length} single get(s), ${reloadPatches.length} patch(es)`);
    expect(reloadCardLists).toHaveLength(1);
    expect(reloadCardLists[0].path).not.toContain("include_content=true");
    expect(reloadSingleGets).toHaveLength(0);
    expect(reloadPatches).toHaveLength(0);

    // 2b. Card detail Reviews list works from fields.reviews without loading bodies
    await f.getByRole("button", { name: /^Words · / }).click();
    await f.getByRole("button", { name: /palabra00/ }).click();
    await f.getByRole("button", { name: /Picture → word/ }).click();
    await expect(f.getByRole("dialog", { name: "Picture → word" })).toContainText(legacyLines[1].slice(2));
    await expect(f.getByRole("dialog", { name: "Picture → word" })).toContainText(legacyLines[0].slice(2));
    await f.getByRole("button", { name: "Close" }).click();
    await f.getByRole("button", { name: "← Words" }).click();
    await f.getByRole("button", { name: /^Today/ }).click();

    // 3. Answer the field-only-loaded card: fetches body first, preserves personal note + prior lines, appends new review to both body and fields.reviews
    await f.getByRole("button", { name: /^Start · / }).click();
    await f.getByRole("button", { name: "Show answer" }).click();
    await f.getByRole("button", { name: /^Good, next in/ }).click();
    await expect.poll(async () => {
      const updated = await api(h, "GET", `notes/${legacyCardId}?include_content=true&include_metadata=true`) as { content: string; metadata: Record<string, unknown> };
      return Array.isArray(updated.metadata.reviews) ? updated.metadata.reviews.length : 0;
    }, { timeout: 20_000 }).toBe(3);

    const answered = await api(h, "GET", `notes/${legacyCardId}?include_content=true&include_metadata=true`) as { content: string; metadata: Record<string, unknown> };
    expect(answered.content).toContain("My own note about water.");
    expect(answered.content).toContain(legacyLines[0]);
    expect(answered.content).toContain(legacyLines[1]);
    expect((answered.metadata.reviews as string[]).slice(0, 2)).toEqual(legacyLines);
    expect((answered.metadata.reviews as string[])[2]).toMatch(new RegExp(`^- ${day()} \\d{2}-\\d{2} · Good · `));
  } finally {
    for (const r of [...await listHub("Words/"), ...await listHub("Cards/")]) made.push(r.id);
    for (const id of new Set(made)) await api(h, "DELETE", `notes/${id}`).catch(() => {});
  }
});

test("People imports 65 vCard contacts (with intra-file duplicate) via batch createRecords (T-566)", async ({ page }) => {
  const h = hubState();
  const made: string[] = [];
  await page.addInitScript(RECORD_PFR);
  const applet = await record(h, "create", appletRecord("people"));
  made.push(applet.id);

  // Build a .vcf with 65 distinct new contacts + 1 intra-file duplicate of contact #1
  const entries: string[] = [];
  for (let i = 1; i <= 65; i++) {
    const pad = String(i).padStart(3, "0");
    entries.push([
      "BEGIN:VCARD",
      "VERSION:3.0",
      `FN:Batch Person ${pad}`,
      `EMAIL:batch${pad}@example.test`,
      `TEL;TYPE=CELL:+1 303-555-${String(1000 + i)}`,
      "END:VCARD",
    ].join("\r\n"));
  }
  entries.push([
    "BEGIN:VCARD",
    "VERSION:3.0",
    "FN:Batch Person 001 Dup",
    "EMAIL:batch001@example.test",
    "CATEGORIES:Imported",
    "END:VCARD",
  ].join("\r\n"));
  const vcfText = entries.join("\r\n") + "\r\n";

  try {
    await page.goto(`/v/${VAULT}/a/${applet.id}`);
    await page.getByRole("button", { name: "Allow" }).click();
    const f = page.frameLocator("iframe.applet-frame:visible");
    await expect(f.getByRole("heading", { name: "People" })).toBeVisible({ timeout: 30_000 });

    await f.getByRole("button", { name: "vCard" }).click();
    await expect(f.getByRole("dialog", { name: "Contacts in and out" })).toBeVisible();
    await f.getByRole("button", { name: "Choose .vcf file" }).click();
    const picker = page.getByRole("dialog", { name: /People asks for (a file|files)/ });
    await expect(picker).toBeVisible();
    await picker.locator("input[type=file]").setInputFiles({
      name: "batch65.vcf",
      mimeType: "text/vcard",
      buffer: Buffer.from(vcfText, "utf8"),
    });
    await expect(f.getByRole("dialog", { name: "Contacts in and out" }).getByRole("button", { name: /Import 66/ })).toBeVisible({ timeout: 15_000 });

    await page.evaluate(() => { (window as unknown as { __pfr: FrameCall[] }).__pfr = []; });
    const t0 = Date.now();
    await f.getByRole("dialog", { name: "Contacts in and out" }).getByRole("button", { name: /Import 66/ }).click();
    await expect(f.getByText(/65 added, 1 merged/)).toBeVisible({ timeout: 30_000 });
    const ms = Date.now() - t0;

    const calls = await page.evaluate(() => (window as unknown as { __pfr: FrameCall[] }).__pfr);
    const postCalls = calls.filter((c) => c.method === "POST");
    console.log(`[T-566 e2e] People vCard import (65 new + 1 intra-file dup): ${postCalls.length} POST frame call(s), ${ms} ms`);
    expect(postCalls).toHaveLength(1);

    const people = (await listHub("People/")).filter((n) => n.path.startsWith("People/Batch Person "));
    expect(people).toHaveLength(65);
    const first = people.find((n) => n.path === "People/Batch Person 001");
    expect(first?.metadata?.groups).toEqual(["Imported"]);
  } finally {
    for (const r of await listHub("People/")) if (r.path.startsWith("People/Batch Person ")) made.push(r.id);
    for (const id of new Set(made)) await api(h, "DELETE", `notes/${id}`).catch(() => {});
  }
});
