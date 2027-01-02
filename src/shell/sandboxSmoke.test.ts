// @vitest-environment node
// The smoke check's report channel (scripts/sandbox-smoke.mjs `wait`, run as it is): only its own page's reports count, and
// a bad one fails the run.
import { spawn } from "node:child_process";
import { createServer, type AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";

const TOKEN = "test".repeat(5), PAGE = "tauri://localhost", SRC = `http://127.0.0.1:4555/sandbox.html?shell=${encodeURIComponent(PAGE)}`;
const frame = (title: string, more = {}) => ({ title, src: SRC, srcdoc: false, ack: true, refused: 0, reports: [] as unknown[], ...more });
const report = (parts: unknown[]) => ({ page: PAGE, agent: "a", at: "/parts", taken: false, kept: { mode: "sealed" }, logs: [],
  frames: [frame("Applet self-test"), ...Array.from({ length: 4 }, () => frame("Applet self-test", { refused: 1 })), frame("Parts", { reports: parts })] });
const DREW = report([{ status: "ok", message: "" }]);

let kill = () => {};
afterEach(() => kill());
async function waiting(minutes = "1") {
  const free = createServer();
  const port = await new Promise<number>((ok) => free.listen(0, "127.0.0.1", () => ok((free.address() as AddressInfo).port)));
  await new Promise((ok) => free.close(ok));
  const child = spawn(process.execPath, ["scripts/sandbox-smoke.mjs", "wait"], { env: { ...process.env, SMOKE_TOKEN: TOKEN, SMOKE_PORT: String(port), SMOKE_MINUTES: minutes } });
  kill = () => child.kill("SIGKILL");
  let said = "";
  child.stdout.on("data", (c) => { said += c; }); child.stderr.on("data", (c) => { said += c; });
  const ended = new Promise<{ code: number | null; said: string }>((ok) => child.on("close", (code) => ok({ code, said })));
  const send = (body: string, path = `/report?token=${TOKEN}`, method = "POST") => fetch(`http://127.0.0.1:${port}${path}`, { method, ...(method === "POST" ? { body } : {}) }).then((r) => r.status, () => 0);
  await expect.poll(() => send("", "/", "GET"), { timeout: 10_000 }).toBe(404);
  return { send, ended };
}

describe("the sandbox smoke check", () => {
  it("takes a report only at its one address with this run's token", async () => {
    const { send, ended } = await waiting();
    const good = JSON.stringify(DREW);
    for (const path of ["/report", "/report?token=", `/report?token=${TOKEN}x`, `/?token=${TOKEN}`, "//"]) expect(await send(good, path), path).toBe(404);
    expect(await send("", `/report?token=${TOKEN}`, "GET")).toBe(404);
    await send(good);
    const { code, said } = await ended;
    expect(said).toContain("PASS (wait)");
    expect(code).toBe(0);
  }, 20_000);
  it.each([
    ["an empty object", "{}", "isn't a report"],
    ["no JSON", "{", "isn't a report"],
    ["a frame's report of another shape", JSON.stringify(report([null])), "isn't a report"],
    ["more than 64 KB", JSON.stringify({ ...DREW, logs: ["x".repeat(65 * 1024)] }), "over 64 KB"],
    ["an app with a vault of its own", JSON.stringify({ ...DREW, taken: true }), "a vault of its own"],
  ])("fails, and doesn't crash, on %s", async (_what, body, why) => {
    const { send, ended } = await waiting();
    await send(body);
    const { code, said } = await ended;
    expect(said).toMatch(/^FAIL \(wait\)/m);
    expect(said).toContain(why);
    expect(code).toBe(1);
  }, 20_000);
  it("fails when Parts stopped, whatever it says, once its time is up", async () => {
    const { send, ended } = await waiting("0.1");
    await send(JSON.stringify(report([{ status: "error", message: "it imports react/jsx-runtime, and an applet can import only react" }])));
    const { code, said } = await ended;
    expect(said).toContain("FAIL (wait): not done in 0.1 minutes; Parts hasn't drawn through the proxy; Parts stopped: it imports react/jsx-runtime");
    expect(code).toBe(1);
  }, 20_000);
});
