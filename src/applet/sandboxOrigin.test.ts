// @vitest-environment jsdom
// The sandbox proxy's origin on the web: what the build takes as one, what whoever serves it must send, and which pages
// use it (docs/design/APPLET-ORIGIN.md PR 3).
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { get } from "node:http";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startCloudDoor } from "../../e2e/cloudDoor";
import { SEEN_MAX, startSandboxServer } from "../../scripts/sandbox-server";
import { loopbackPort, parseSandboxOrigin, sandboxHeaders } from "./sandboxOrigin";

describe("parseSandboxOrigin", () => {
  it.each(["https://frames.example", "https://a.b-c.example:8443", "http://127.0.0.1:4174"])("takes %s", (o) => { expect(parseSandboxOrigin(o)).toBe(o); });
  it.each([undefined, null, "", "https://frames.example/", "https://frames.example/x", "https://*.example", "https://*", "https:", "*", "http://frames.example", "http://localhost:4174", "http://127.0.0.1", "http://127.0.0.1:*",
    "http://127.0.0.1:0", "http://127.0.0.1:80", "http://127.0.0.1:59999", "http://127.0.0.1:65536", "https://frames.example:443", "https://u@frames.example", "https://Frames.example", "https://a.example https://b.example", "https://a.example;script-src", "https://a.example\n", "'self'", "data:"])(
    "refuses %j", (o) => { expect(parseSandboxOrigin(o)).toBeNull(); });
  it("gives a port to serve only for this machine", () => {
    expect(loopbackPort("http://127.0.0.1:4174")).toBe(4174);
    expect(loopbackPort("https://frames.example:8443")).toBeNull();
    expect(loopbackPort(null)).toBeNull();
    // nor for an address the proxy can't be at
    for (const o of ["http://127.0.0.1:59999", "http://127.0.0.1:80", "http://127.0.0.1:99999"]) expect(loopbackPort(o), o).toBeNull();
  });
});

describe("what the proxy's host sends", () => {
  it("is what the app's own server on a device sends (sandbox_server.rs), and what docs/HOSTING.md tells a host", () => {
    const rs = readFileSync("src-tauri/src/sandbox_server.rs", "utf8"), doc = readFileSync("docs/HOSTING.md", "utf8");
    for (const path of ["/sandbox.html", "/sandbox.js"]) {
      const h = sandboxHeaders(path, ["{shell_origin}"]);
      expect(rs).toContain(`"${h["content-security-policy"]}"`);
      expect(doc).toContain(h["content-security-policy"].replace("{shell_origin}", "https://<the app's origin>"));
      expect(rs).toContain(`content_type: "${h["content-type"]}"`);
      for (const k of ["cache-control", "referrer-policy", "x-content-type-options"]) expect(rs).toContain(`${k}: ${h[k]}\\r\\n`);
    }
  });
  it("lets nothing frame it while the app's page is unknown", () => {
    expect(sandboxHeaders("/sandbox.html", [])["content-security-policy"]).toMatch(/frame-ancestors 'none'$/);
  });

  const ask = (url: string, options: { method?: string; path?: string; headers?: Record<string, string> } = {}) => new Promise<{ status: number; body: string }>((ok, no) => {
    get(url, { agent: false, ...options }, (res) => { let body = ""; res.on("data", (c) => { body += c; }); res.on("end", () => ok({ status: res.statusCode!, body })); }).on("error", no);
  });
  /** A path sent as written: a URL made of it here would throw first, or be changed. */
  const raw = (origin: string, path: string) => ask(origin, { path });
  const MALFORMED = ["/%ZZ", "/%", "/%E0%A4%A", "/sandbox.html%ZZ", "//", "//vault/x", "//vault/../../x", "/\\vault/../../x", "//mcp", "/\\vault/x", "/%2Fvault/x", "/a/..//vault/x", "/a/..%2Fvault/x", "/.%2Fvault/x", "//x/sandbox.html", "http://evil.example/x", "*", "/%2Fvault/../../x", "/%5Cvault/../../x", "/%2fvault/../x", "/a/../x", "/vault\\x"];
  it("is two files, GET only, under its own address only", async () => {
    const s = await startSandboxServer(0, () => ["http://localhost:1420"]);
    try {
      expect(await ask(`${s.origin}/sandbox.html?shell=x`)).toEqual({ status: 200, body: readFileSync("sandbox/sandbox.html", "utf8") });
      expect(await ask(`${s.origin}/sandbox.js`)).toEqual({ status: 200, body: readFileSync("sandbox/sandbox.js", "utf8") });
      for (const path of ["/", "/package.json", "/%2e%2e/package.json", "/constructor"]) expect((await ask(`${s.origin}${path}`)).status, path).toBe(404);
      // a path that can't be read is refused, and it goes on serving (this line's next ask)
      for (const path of MALFORMED) expect((await raw(s.origin, path)).status, path).toBe(400);
      expect((await ask(`${s.origin}/sandbox.html`, { method: "POST" })).status).toBe(405);
      expect((await ask(`${s.origin}/sandbox.html`, { headers: { host: `rebound.example:${new URL(s.origin).port}` } })).status).toBe(404);
      // it remembers what it served, not what it was asked for, and only the last of it
      expect(s.seen).toEqual(["GET /sandbox.html", "GET /sandbox.js"]);
      for (let i = 0; i < SEEN_MAX; i++) await ask(`${s.origin}/sandbox.js?${i}`);
      expect(s.seen).toEqual(Array(SEEN_MAX).fill("GET /sandbox.js"));
    } finally { await s.close(); }
  });
  it("and the tests' stand-in host answer a path that can't be read with 400, and go on", async () => {
    const at = mkdtempSync(join(tmpdir(), "door-"));
    writeFileSync(join(at, "hosted.json"), JSON.stringify({ csp: "default-src 'self'; connect-src 'self'", spa: [] }));
    writeFileSync(join(at, "index.html"), "the page");
    const door = await startCloudDoor(relative(process.cwd(), at), { origin: "http://127.0.0.1:1" });
    try {
      for (const path of MALFORMED) expect((await raw(door.origin, path)).status, path).toBe(400);
      expect(await ask(`${door.origin}/any%20where`)).toEqual({ status: 200, body: "the page" });
      expect((await ask(`${door.origin}/vault/x`)).status).toBe(503);
      expect(door.seen).toEqual(["GET /any where", "GET /vault/x"]);
    } finally { await door.close(); rmSync(at, { recursive: true }); }
  });
  it("nor does that host start with a hub that isn't one http(s) origin: it is named in the policy", async () => {
    const at = mkdtempSync(join(tmpdir(), "door-")), start = (origin: string) => startCloudDoor(relative(process.cwd(), at), { origin });
    writeFileSync(join(at, "hosted.json"), JSON.stringify({ csp: "default-src 'self'; connect-src 'self'", spa: [] }));
    try {
      for (const bad of ["http://127.0.0.1:1\n", "http://127.0.0.1:1 https://other.example", "http://127.0.0.1:1/", "http://a.example;script-src", "http://*", "ws://127.0.0.1:1", "127.0.0.1:1", "null", "", "http://[::1]:8080"])
        await expect(start(bad).then((d) => d.close()), bad).rejects.toThrow("one http(s) origin");
      for (const good of ["http://127.0.0.1:1", "https://hub.example"]) {
        const door = await start(good);
        try { expect((await fetch(`${door.origin}/vault/x`)).headers.get("content-security-policy")).toBe(`default-src 'self'; connect-src 'self' ${good} ${good.replace(/^http/, "ws")}`); } finally { await door.close(); }
      }
    } finally { rmSync(at, { recursive: true }); }
  });
});

describe("the page's sandbox origin", () => {
  const invoke = vi.hoisted(() => vi.fn());
  vi.mock("@tauri-apps/api/core", () => ({ invoke }));
  beforeEach(() => { vi.resetModules(); invoke.mockReset(); });
  afterEach(() => { vi.unstubAllGlobals(); delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__; });
  const origin = async (built: string | null) => { vi.stubGlobal("__SANDBOX_ORIGIN__", built); return (await import("./sandboxTransport")).sandboxOrigin(); };

  it("on the web is the one the build was told of, or none", async () => {
    expect(await origin("https://frames.example")).toBe("https://frames.example");
    vi.resetModules();
    expect(await origin(null)).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });
  it("is never the app's own", async () => {
    vi.stubGlobal("location", { origin: "https://app.example" });
    expect(await origin("https://app.example")).toBeNull();
  });
  it("in the shell is the shell's, whatever the build was told", async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    invoke.mockResolvedValue("http://127.0.0.1:43210");
    expect(await origin("https://frames.example")).toBe("http://127.0.0.1:43210");
    vi.resetModules();
    invoke.mockResolvedValue(null);
    expect(await origin("https://frames.example")).toBeNull();
  });
});
