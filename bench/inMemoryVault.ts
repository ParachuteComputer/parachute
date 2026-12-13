// The bench's vault (docs/BENCH.md): a schema-34 engine in memory, the same fake the unit tests use
// (src/vault/fakeV34.testlib.ts), seeded for one of three data states, with the few routes an applet's screen meets
// beyond the record door (a record's attachments and their bytes). No hub, no sign-in: the app's own client chain
// (vault/client.ts clientFor) is pointed at it by the page (bench/main.ts), so every read and write an applet makes goes
// through the same code as in the app, and only the network is faked.
//   empty    a new vault: no records at all
//   sample   a lived-in one: typed notes in folders, meetings, a recording, links between them, a picture attached
//   refused  every call refused (reads 403, writes 503): the applet must say so, not crash or draw nothing
import { fakeV34 } from "../src/vault/fakeV34.testlib";

export type BenchState = "empty" | "sample" | "refused";
export const STATES: readonly BenchState[] = ["empty", "sample", "refused"];

// a 2×2 PNG, terracotta: small enough to inline, real enough for an <img> and the kit's picture checks
const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGM4EGUDRAwQCgAnhgVZJzctXQAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));

type Attachment = { id: string; path: string; mimeType: string; size: number; createdAt: string; filename: string };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A vault in memory for one bench run: `fetch` answers the vault's API at `api`; `misses` lists the calls it had no
 *  route for (a 404 the applet may have meant to reach), so a bench report can say what was asked of it. */
export function inMemoryVault(state: BenchState, origin: string, vault: string) {
  const v = fakeV34(origin, vault);
  const files = new Map<string, Attachment[]>();
  const bytes = new Map<string, Uint8Array>();
  const misses: string[] = [];
  if (state === "sample") seed(v, files, bytes);
  const base = `/vault/${vault}/api`;
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const at = url.pathname.startsWith(base) ? url.pathname.slice(base.length) : url.pathname;
    if (state === "refused") {
      // the vault is there and says no: a read refused, a write that can't land
      return method === "GET" ? json(403, { error: "This key can't read this vault.", error_type: "forbidden" }) : json(503, { error: "The vault isn't taking changes right now.", error_type: "unavailable" });
    }
    const att = /^\/(?:records|notes)\/([^/]+)\/attachments$/.exec(at);
    if (att && method === "GET") {
      const id = decodeURIComponent(att[1]);
      const r = v.records.get(id) ?? [...v.records.values()].find((x) => x.path === id);
      return r ? json(200, files.get(r.id) ?? []) : json(404, { error: "Not found", error_type: "not_found" });
    }
    const stored = /^\/storage\/(.+)$/.exec(at);
    if (stored && method === "GET") {
      const b = bytes.get(decodeURIComponent(stored[1]));
      return b ? new Response(new Blob([b as BlobPart], { type: "image/png" }), { status: 200, headers: { "content-type": "image/png" } }) : json(404, { error: "Not found", error_type: "not_found" });
    }
    if (at === "/tags" && method === "GET") {
      const counts = new Map<string, number>();
      for (const r of v.records.values()) for (const t of r.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
      return json(200, [...counts].map(([name, count]) => ({ name, count })));
    }
    const res = await v.fetch(input, init);
    if (res.status === 404 && misses.length < 50) misses.push(`${method} ${at}${url.search}`);
    return res;
  }) as typeof globalThis.fetch;
  return { api: v.api, fetch, records: v.records, misses };
}

/** A lived-in vault: what Starter (Notes/), Capture (Inbox/, Recordings/), Vault (everything) and an AI's own applet
 *  would meet. Dates are fixed, so screenshots compare run to run. */
function seed(v: ReturnType<typeof fakeV34>, files: Map<string, Attachment[]>, bytes: Map<string, Uint8Array>) {
  const garden = v.plant({ path: "Notes/Garden plan", types: ["note"], tags: ["garden"], fields: { title: "Garden plan" },
    body: "# Garden plan\n\nTomatoes along the south fence, beans on the trellis, and the herbs by the kitchen door.\n\n- [x] Order seeds\n- [ ] Turn the compost\n- [ ] Fix the gate\n\nSee [[Notes/Seed list]] for what to order." });
  const seeds = v.plant({ path: "Notes/Seed list", types: ["note"], tags: ["garden", "shopping"], fields: { title: "Seed list" },
    body: "Cherry tomatoes (Sungold), runner beans, basil, coriander, a long row of marigolds to keep the aphids off." });
  v.plant({ path: "Notes/A very long title that keeps going well past the width of a phone screen so it has to wrap", types: ["note"], tags: [],
    fields: { title: "A very long title that keeps going well past the width of a phone screen so it has to wrap" },
    body: "Averyveryverylongwordwithnobreakpointsthatmustwrapsomehowwithoutpushingthepagesidewaysonanarrowscreen and a link https://example.org/a/really/long/path/that/also/has/to/wrap/somewhere/on/a/phone" });
  v.plant({ path: "Notes/Reading", types: ["note"], tags: ["books"], fields: { title: "Reading" }, body: "Currently: *The Overstory*. Next: *Braiding Sweetgrass*." });
  v.plant({ path: "Inbox/2026-12-12 call the plumber", types: ["note"], tags: ["capture"], fields: { title: "Call the plumber" }, body: "Call the plumber about the kitchen tap before Friday." });
  v.plant({ path: "Inbox/2026-12-13 idea", types: ["note"], tags: ["capture"], fields: { title: "Idea" }, body: "A bench that renders every applet on every screen before it ships." });
  const standup = v.plant({ path: "Meetings/2026-12-10 Weekly", types: ["meeting"], tags: ["work"],
    fields: { title: "Weekly", date: "2026-12-10", attendees: ["Sam", "Ines", "Kofi"], decisions: 2 },
    body: "## Decisions\n\n1. Ship the bench.\n2. Daylight gets its own pass.\n\n## Next\n\n| Who | What |\n|---|---|\n| Sam | Matrix |\n| Ines | CLI |" });
  v.plant({ path: "Meetings/2026-12-03 Weekly", types: ["meeting"], tags: ["work"], fields: { title: "Weekly", date: "2026-12-03", attendees: ["Sam", "Ines"] }, body: "Quiet week." });
  const rec = v.plant({ path: "Recordings/2026-12-11 walk", types: ["recording"], tags: [], fields: { title: "Walk notes", seconds: 94 }, body: "Thinking out loud about the garden on the walk home." });
  const proj = v.plant({ path: "Projects/Garden/Overview", types: ["note"], tags: ["garden"], fields: { title: "Garden project", status: "active" }, body: "The whole garden project, with a picture of the bed.\n\n![bed](attachment)" });
  v.plant({ path: "Projects/Bench/Overview", types: ["note"], tags: ["work"], fields: { title: "Bench", status: "doing" }, body: "Render every applet before it ships." });
  v.link(garden, seeds);
  v.link(proj, garden);
  v.link(standup, rec, "mentions");
  const pic: Attachment = { id: "a1", path: "2026-12-11/garden-bed.png", mimeType: "image/png", size: PNG.byteLength, createdAt: "2026-12-11T09:00:00.000Z", filename: "garden-bed.png" };
  files.set(proj.id, [pic]);
  bytes.set(pic.path, PNG);
}
