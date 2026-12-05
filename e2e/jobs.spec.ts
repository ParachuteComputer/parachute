// Jobs (T-476, docs/design/JOBS.md): an applet leaves a job, a helper on the box takes it within seconds of the write
// (core's `parachute jobs run`, woken by the vault's live query), and the applet shows what it made.
//   1. word-sound: "Make its sound" on a word; a runner whose stub makes a 900 KB test tone takes it, attaches the file
//      and sets `sound`; the applet plays it (vault.file up to 1 MB)
//   2. summarize-book: "Summarize" on a book; a stub summary lands in Summaries/ and shows under the book
// Against the real hub of e2e/hub.ts, with the runner from the same core (a core before `jobs` skips, saying so).
// Made-up words and books only. JOBS_SHOTS=<dir> for the walkthrough's screenshots.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "./test";
import { api, hubState, mintToken, record, VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json", viewport: { width: 390, height: 844 } });
test.setTimeout(180_000);

const BIN = process.env.PARACHUTE_CORE || "parachute-core";
const HERE = join(import.meta.dirname, "fixtures", "jobs");
const SHOTS = process.env.JOBS_SHOTS || "";
const shot = async (page: Page, name: string) => { if (!SHOTS) return; mkdirSync(SHOTS, { recursive: true }); await page.waitForTimeout(250); await page.screenshot({ path: join(SHOTS, `${name}.png`) }); };
const hasJobs = spawnSync(BIN, ["jobs", "--help"], { stdio: "pipe" }).status === 0;
// the types the runner and the applet write, as the packs that once shipped them defined them: the vault is shared with
// the other specs, so these must match (book is the Reading list pack's, src/kit/packs/reading.json), or a field clashes
const reading = JSON.parse(readFileSync(join(import.meta.dirname, "..", "src", "kit", "packs", "reading.json"), "utf8")) as { types: Record<string, { fields: Record<string, unknown> }> };
const JOB_TYPES: Record<string, Record<string, unknown>> = {
  job: { do: { type: "string" }, kind: { type: "string" }, target: { type: "reference", cardinality: "one" }, input: { type: "string" },
    status: { type: "string", enum: ["uploading", "waiting", "working", "done", "failed"], default: "waiting" }, by: { type: "string" },
    taken: { type: "date" }, until: { type: "date" }, attempts: { type: "integer" }, after: { type: "date" },
    result: { type: "reference", cardinality: "one" }, note: { type: "string" } },
  book: reading.types.book!.fields,
  summary: { of: { type: "reference", cardinality: "one" }, sources: { type: "reference", cardinality: "many" }, by: { type: "string" }, made: { type: "date" } },
  word: { language: { type: "string" }, sound: { type: "string" }, state: { type: "string" }, sound_by: { type: "string" }, sound_text: { type: "string" } },
};

/** The fixture applet's record: words and books to read, its own Jobs/ folder to leave jobs in. */
const helpers = () => ({
  path: "Applets/Helpers", extension: "tsx", tags: ["applet"], body: readFileSync(join(HERE, "Helpers.tsx"), "utf8"),
  fields: {
    applet: {
      contract: 2, id: "helpers", name: "Helpers", glyph: "◎", note: "leaves jobs for a helper on the box",
      access: [{ vault: "here", allow: [
        { path: "Words/", verbs: ["read"] }, { path: "Books/", verbs: ["read"] }, { path: "Summaries/", verbs: ["read"] },
        { path: "Jobs/Helpers/", verbs: ["read", "create", "update"] },
      ] }],
      screens: [{ id: "home", name: "Helpers" }],
    },
    opens: [{ type: "job", path: "Jobs/Helpers/" }],
  },
});

test.describe("jobs", () => {
  // runs where the core has the runner (core #184, not yet in a release: CI's legs are 0.8.0 and 0.9.0-pre.2, so there it
  // skips; run it with PARACHUTE_CORE set to a core build from next)
  test.skip(!hasJobs, `${BIN} has no \`jobs\` command (core before T-476's runner, #184)`);

  test("an applet leaves a word-sound and a summarize-book job; a runner on the box takes each within seconds; the applet shows the sound and the summary", async ({ page }) => {
    const h = hubState();
    const admin = { ...h, token: mintToken(`vault:${VAULT}:admin`) };
    for (const [name, fields] of Object.entries(JOB_TYPES)) {
      await api(admin, "PUT", `types/${name}`, { kind: "type", fields });
    }
    const made: string[] = [];
    const dir = mkdtempSync(join(tmpdir(), "parachute-e2e-jobs-"));
    const runners: ChildProcess[] = [];
    const logs: string[] = [];
    try {
      for (const r of [
        { path: "Words/Spanish/perro", body: "perro", types: ["word"], metadata: { language: "Spanish" } },
        { path: "Books/El faro", body: "Un faro guarda la costa. Cada noche gira su luz.", types: ["book"], metadata: { author: "Nadie" } },
      ]) made.push((await api(h, "POST", "notes", { path: r.path, content: r.body, types: r.types, metadata: r.metadata })).id);
      made.push((await record(h, "create", helpers())).id);

      // the box's helper: a key that touches only jobs, words, books and summaries (the hub's bound), never shown to the stubs
      const key = join(dir, "worker.key");
      writeFileSync(key, mintToken(`vault:${VAULT}:write`, h, ["--permissions", JSON.stringify({ scoped_tags: ["job", "word", "book", "summary"] })]), { mode: 0o600 });
      const run = (kind: string, reach: string[], stub: string) => {
        const p = spawn(BIN, ["jobs", "run", "--hub", h.origin, "--vault", VAULT, "--token-file", key, "--kind", kind, "--folder", "Jobs/Helpers/",
          ...reach.flatMap((r) => ["--reach", r]), "--by", "the e2e box", "--", process.execPath, join(HERE, stub)], { stdio: ["ignore", "pipe", "pipe"] });
        p.stdout!.on("data", (d) => logs.push(String(d))); p.stderr!.on("data", (d) => logs.push(String(d)));
        runners.push(p);
      };
      run("word-sound", ["Words/"], "word-sound.mjs");
      run("summarize-book", ["Books/", "Summaries/"], "summarize-book.mjs");
      await expect.poll(() => logs.join("").match(/waiting for/g)?.length ?? 0, { timeout: 20_000 }).toBe(2);

      await page.goto(`/v/${VAULT}/a/${made[2]}`);
      const card = page.getByRole("region", { name: /asking for access/ });
      await expect(card).toContainText("Jobs/Helpers/");
      await page.getByRole("button", { name: "Allow" }).click();
      const f = page.frameLocator("iframe.applet-frame:visible");
      await expect(f.getByRole("heading", { name: "Helpers" })).toBeVisible({ timeout: 30_000 });
      await shot(page, "01-before");

      // 1. the word's sound
      const perro = f.getByRole("listitem", { name: "perro" });
      const t0 = Date.now();
      await perro.getByRole("button", { name: "Make its sound" }).click();
      const sound = perro.getByLabel("perro's sound");
      await expect(sound).toBeVisible({ timeout: 15_000 });
      const shown = Date.now() - t0;
      expect(Number(await sound.getAttribute("data-bytes"))).toBe(900 * 1024);
      const job = (await api(h, "GET", "notes?path_prefix=Jobs%2FHelpers%2F&include_metadata=true&limit=10") as { metadata: Record<string, unknown> }[]).find((j) => j.metadata.kind === "word-sound")!;
      expect(job.metadata).toMatchObject({ status: "done", by: "the e2e box", attempts: 1, target: made[0] });
      const word = await api(h, "GET", `notes/${made[0]}`) as { metadata: Record<string, unknown> };
      expect(String(word.metadata.sound)).toMatch(/^\/api\/storage\/.+\.mp3$/);
      // it plays: the browser read the 900 KB file as audio
      await expect.poll(() => sound.evaluate((a: HTMLAudioElement) => a.readyState), { timeout: 10_000 }).toBeGreaterThan(0);
      await shot(page, "02-sound");
      console.log(`[jobs] word-sound: tap → sound on screen in ${shown} ms`);

      // 2. the book's summary
      const faro = f.getByRole("listitem", { name: "El faro" });
      const t1 = Date.now();
      await faro.getByRole("button", { name: "Summarize" }).click();
      await expect(faro.getByLabel("El faro's summary")).toHaveText("In short: Un faro guarda la costa.", { timeout: 15_000 });
      console.log(`[jobs] summarize-book: tap → summary on screen in ${Date.now() - t1} ms`);
      await shot(page, "03-summary");
      const summary = await api(h, "GET", `notes/${encodeURIComponent("Summaries/El faro")}`) as { id: string; metadata: Record<string, unknown> };
      made.push(summary.id);
      expect(summary.metadata).toMatchObject({ of: made[1], by: "a stub" });
    } finally {
      for (const p of runners) p.kill("SIGTERM");
      for (const j of await api(h, "GET", "notes?path_prefix=Jobs%2FHelpers%2F&limit=50").catch(() => []) as { id: string }[]) made.push(j.id);
      for (const id of made) await api(h, "DELETE", `notes/${id}`).catch(() => {});
      rmSync(dir, { recursive: true, force: true });
      if (test.info().status !== test.info().expectedStatus) console.log(logs.join("").slice(-3000));
    }
  });
});
