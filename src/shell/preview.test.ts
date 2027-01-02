// @vitest-environment node
// `vite preview` itself (vite.config.ts), on a build's folder made here: it goes by that build's hosted.json, read once as it starts.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { preview } from "vite";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { hostedManifest, previewCsp } from "./hostedPolicy";

const app = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8")).app.security.csp as Record<string, string>;
let dist = "", at = "";
const declare = (sandbox: string | null) => { const m = hostedManifest(app, sandbox); writeFileSync(at, JSON.stringify(m)); return previewCsp(m.csp); };
const start = () => preview({ configFile: "vite.config.ts", logLevel: "silent", build: { outDir: dist }, preview: { port: 0, host: "127.0.0.1", strictPort: false } });
/** A free port below the ones the system hands out, so nothing takes it before the proxy does. */
const freePort = async (): Promise<number> => {
  const port = 20_000 + Math.floor(Math.random() * 10_000);
  const free = await new Promise<boolean>((ok) => { const s = createServer().once("error", () => ok(false)).listen(port, "127.0.0.1", () => s.close(() => ok(true))); });
  return free ? port : freePort();
};

beforeEach(() => {
  dist = mkdtempSync(join(tmpdir(), "preview-")); at = join(dist, "hosted.json");
  writeFileSync(join(dist, "index.html"), "the page");
  vi.stubEnv("PARACHUTE_SANDBOX_ORIGIN", "not an origin"); // a preview never reads it
});
afterEach(() => { vi.unstubAllEnvs(); rmSync(dist, { recursive: true }); });

it("serves the build's policy and its proxy, and keeps both when the build changes under it", async () => {
  const sandbox = `http://127.0.0.1:${await freePort()}`, policy = declare(sandbox);
  const server = await start();
  try {
    const page = `http://127.0.0.1:${(server.httpServer.address() as AddressInfo).port}/`;
    const policyNow = async () => (await fetch(page)).headers.get("content-security-policy");
    expect(await policyNow()).toBe(policy);
    expect((await fetch(`${sandbox}/sandbox.html`)).status).toBe(200);
    declare(null);
    expect(await policyNow()).toBe(policy);
  } finally { await server.close(); }
}, 60_000);

it("doesn't start on a build with no hosted.json, a linked one, a pipe, or one that declares no policy", async () => {
  await expect(start()).rejects.toThrow(/No build to preview/);
  declare(null);
  renameSync(at, join(dist, "other.json"));
  symlinkSync(join(dist, "other.json"), at);
  await expect(start()).rejects.toThrow(/it is a link/);
  rmSync(at);
  if (process.platform !== "win32") {
    execFileSync("mkfifo", [at]);
    await expect(start()).rejects.toThrow(/isn't a regular file/);
    rmSync(at);
  }
  rmSync(at, { force: true });
  writeFileSync(at, JSON.stringify({ csp: "" }));
  await expect(start()).rejects.toThrow(/declares no policy/);
}, 60_000);
