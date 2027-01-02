// @vitest-environment node
// `tauri dev` (docs/design/PR4-UNSAFE-INLINE.md slice 3): the dev server Tauri starts is told of the sandbox proxy's origin
// the shell names (src-tauri/src/lib.rs `dev_sandbox_origin`, tested there), its page may frame it, and nothing of that is in
// what a release is built from.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveConfig } from "vite";

const conf = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));
const DEFAULT = readFileSync("src-tauri/dev-sandbox-origin.txt", "utf8").trim();

/** The origin Vite is told when Tauri runs its `beforeDevCommand` with PARACHUTE_SANDBOX_ORIGIN as `told`: the command
 *  itself, with a config that says what it was given and stops before anything listens. */
function toldByTauri(told?: string): string {
  const dir = mkdtempSync(join(tmpdir(), "dev-shell-"));
  try {
    const config = join(dir, "vite.config.mjs");
    writeFileSync(config, `console.log("TOLD=" + process.env.PARACHUTE_SANDBOX_ORIGIN); process.exit(0);`);
    const env = { ...process.env };
    delete env.PARACHUTE_SANDBOX_ORIGIN;
    if (told !== undefined) env.PARACHUTE_SANDBOX_ORIGIN = told;
    const [cmd, ...args] = (conf.build.beforeDevCommand as string).split(" ");
    return /^TOLD=(.*)$/m.exec(execFileSync(cmd, [...args, "--", "--config", config], { env, encoding: "utf8", stdio: "pipe" }))![1];
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
/** The policy the dev server sends with its page when told of `origin`, by directive. */
async function devPolicy(origin: string) {
  vi.stubEnv("PARACHUTE_SANDBOX_ORIGIN", origin);
  const { server } = await resolveConfig({ configFile: "vite.config.ts", logLevel: "silent" }, "serve");
  return Object.fromEntries(String(server.headers["Content-Security-Policy"]).split("; ").map((d) => { const [k, ...v] = d.split(" "); return [k, v]; }));
}
afterEach(() => { vi.unstubAllEnvs(); });

describe("tauri dev", () => {
  it("starts Vite told of the origin the shell names when nobody says, and its page may frame that one alone", async () => {
    expect(toldByTauri()).toBe(DEFAULT);
    expect(toldByTauri("")).toBe(DEFAULT);
    const policy = await devPolicy(DEFAULT);
    expect(policy["frame-src"]).toEqual(["about:", DEFAULT]);
    // Vite's page has an inline script (@vitejs/plugin-react): the dev server keeps this whatever a built page's says
    expect(policy["script-src"]).toContain("'unsafe-inline'");
  }, 30_000);
  it("takes the origin it is given instead", async () => {
    expect(toldByTauri("http://127.0.0.1:4174")).toBe("http://127.0.0.1:4174");
    expect((await devPolicy("http://127.0.0.1:4174"))["frame-src"]).toEqual(["about:", "http://127.0.0.1:4174"]);
  }, 30_000);
  it("doesn't start on a remote origin: the shell's frames may be srcdoc, which could go there", () => {
    expect(() => toldByTauri("https://frames.example")).toThrow(/tauri dev needs PARACHUTE_SANDBOX_ORIGIN at http:\/\/127/);
  });
  it("is dev only: a release's build command and policy name no origin", () => {
    const script = (command: string) => JSON.parse(readFileSync("package.json", "utf8")).scripts[command.replace("npm run ", "")] as string;
    expect(script(conf.build.beforeDevCommand)).toContain("dev-shell");
    expect(script(conf.build.beforeBuildCommand)).not.toMatch(/dev-shell|PARACHUTE_SANDBOX_ORIGIN/);
    expect(conf.app.security.csp["frame-src"]).toBe("about:");
  });
});
