// Batch writes (createRecords / updateRecords) and large field-only listings (limit up to 500) over the frame, against
// a real Parachute hub (T-476):
//   1. An applet creates 164 records (41 parents + 123 children) in <= 2 frame calls and 0 reload reads.
//   2. A 1,500-record field listing (no bodies) finishes in <= 4 frame calls (bodies still cap at 50), and
//      vault.updateRecords updates multiple records in 1 frame call.
import { expect, test } from "./test";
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

test("batch createRecords seeds 164 records (41 items + 123 sub-items) in <= 2 frame calls with no reload reads", async ({ page }) => {
  const h = hubState();
  const made: string[] = [];
  await page.addInitScript(RECORD_PFR);
  const seedBody = `import { useState } from "react";
import { Button, Page, vault } from "parachute";
export default function SeedProbe() {
  const [out, setOut] = useState("ready");
  const run = async () => {
    const parents = Array.from({ length: 41 }, (_, i) => ({ path: \`SeedA/Item \${String(i).padStart(2, "0")}\`, body: "", tags: ["item"], fields: { idx: i } }));
    const children = parents.flatMap((p, i) => [0, 1, 2].map((k) => ({ path: \`SeedB/Sub \${String(i).padStart(2, "0")}-\${k}\`, body: "", tags: ["sub"], fields: { parent: p.path, k } })));
    const a = await vault.createRecords!(parents);
    const b = await vault.createRecords!(children);
    setOut(\`done:\${a.length}:\${b.length}\`);
  };
  return <Page title="Seed probe"><Button onClick={() => void run()}>Seed 164</Button><pre id="out">{out}</pre></Page>;
}
`;
  const applet = await record(h, "create", {
    path: "Applets/Seed Probe", extension: "tsx", tags: ["applet"], body: seedBody,
    fields: {
      applet: { contract: 2, id: "seed-probe", name: "Seed Probe", access: [{ vault: "here", allow: [{ path: "SeedA/", verbs: ["read", "create"] }, { path: "SeedB/", verbs: ["read", "create"] }] }] },
      opens: [{ type: "item", path: "SeedA/" }, { type: "sub", path: "SeedB/" }],
    },
  });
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
    await expect(f.locator("#out")).toHaveText("ready", { timeout: 30_000 });

    await page.evaluate(() => { (window as unknown as { __pfr: FrameCall[] }).__pfr = []; });
    trackingHub = true;
    const t0 = Date.now();
    await f.getByRole("button", { name: "Seed 164" }).click();
    await expect(f.locator("#out")).toHaveText("done:41:123", { timeout: 60_000 });
    const ms = Date.now() - t0;
    trackingHub = false;

    const calls = await page.evaluate(() => (window as unknown as { __pfr: FrameCall[] }).__pfr);
    const writeCalls = calls.filter((c) => c.method === "POST" || c.method === "PATCH");
    const readCalls = calls.filter((c) => c.method === "GET");
    console.log(`[T-476 e2e] batch seed (164 records): ${writeCalls.length} write frame calls, ${readCalls.length} read frame calls, ${hubWrites.length} hub POSTs, ${ms} ms`);

    expect(await listHub("SeedA/")).toHaveLength(41);
    expect(await listHub("SeedB/")).toHaveLength(123);
    expect(writeCalls.length).toBeLessThanOrEqual(2);
    expect(readCalls.length).toBe(0);
    expect(hubWrites.length).toBeLessThanOrEqual(2);
  } finally {
    for (const r of [...await listHub("SeedA/"), ...await listHub("SeedB/")]) made.push(r.id);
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
