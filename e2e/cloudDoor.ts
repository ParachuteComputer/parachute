// The web build served the way Parachute Cloud serves it (T-476, docs/HOSTING.md): a small server here stands in for
// Cloud's identity worker. The built files at the root, the app's page for every address the host doesn't keep for
// itself, the policy from dist/hosted.json on every answer, `/vault` and `/mcp` kept by the host, and
// /.well-known/parachute-account on the page's own origin naming the hub people sign in to (as my.parachute.computer
// names cloud.parachute.computer) with `door: "cloud"`. Used by e2e/hosted.spec.ts and e2e/fewerallows.spec.ts. A build told of a
// sandbox origin on this machine (PARACHUTE_SANDBOX_ORIGIN; hosted.json `sandbox`) gets its proxy served there too, framed by
// this door's page alone: e2e/hostile.spec.ts.
import { createServer, type Server } from "node:http";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { extname, isAbsolute, join, relative, sep } from "node:path";
import { hubState } from "./hub";
import { loopbackPort } from "../src/applet/sandboxOrigin";
import { askedPath, startSandboxServer } from "../scripts/sandbox-server";

const ROOT = join(import.meta.dirname, "..");
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".txt": "text/plain" };
/** What Cloud's identity worker keeps for itself (parachute-cloud workers/identity/src/route-manifest.ts): never the app's page. */
const KEPT = [/^\/vault(\/|$)/, /^\/mcp(\/|$)/, /^\/oauth\/(?!callback$)/, /^\/account\//, /^\/console(\/|$)/, /^\/login$/, /^\/health$/];

export type CloudDoor = { origin: string; seen: string[]; slow(ms: number): void; close(): Promise<void>;
  /** The sandbox proxy beside it, when the build names one: its origin, and what it was asked for. */ sandbox: { origin: string; seen: string[] } | null };

/** The file at `path` in `dir`, by where it really is (links followed), or null: none there, not a file, or outside `dir`. */
export function fileIn(dir: string, path: string): string | null {
  const asked = join(dir, path);
  if (!existsSync(asked)) return null;
  const file = realpathSync(asked), rel = relative(realpathSync(dir), file);
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel) && statSync(file).isFile() ? file : null;
}

/** `raw` if it is one http(s) origin, written as one: it goes into the policy, where a space, a `;` or a `*` says more. */
function oneOrigin(raw: string): string {
  let u: URL | null = null;
  try { u = new URL(raw); } catch { /* said below */ }
  // (a URL's host may hold `;`, `,`, `*` and quotes; and a policy can't name an IPv6 address)
  if (!u || !/^https?:$/.test(u.protocol) || u.origin !== raw || !/^[a-z0-9.:-]+$/.test(u.host)) throw new Error(`the hub's origin isn't one http(s) origin: ${JSON.stringify(raw)}`);
  return raw;
}

export async function startCloudDoor(build = "dist", hub: { origin: string } = hubState()): Promise<CloudDoor> {
  const hubAt = oneOrigin(hub.origin), DIST = join(ROOT, build);
  if (!existsSync(join(DIST, "hosted.json"))) throw new Error(`${build}/ isn't built: playwright.config.ts's webServer builds it, unless a server was already running on E2E_PORT (stop that one)`);
  const hosted = JSON.parse(readFileSync(join(DIST, "hosted.json"), "utf8")) as { csp: string; spa: string[]; sandbox?: string };
  // the tests' hub is on this machine in the clear: a real host's policy takes https only. Nothing else is loosened.
  const csp = hosted.csp.replace("connect-src 'self'", `connect-src 'self' ${hubAt} ${hubAt.replace(/^http/, "ws")}`);
  const seen: string[] = [];
  let slowMs = 0;
  const server: Server = createServer((req, res) => {
    const path = askedPath(req.url);
    const send = (status: number, type: string, body: string | Buffer) => { res.writeHead(status, { "content-type": type, "content-security-policy": csp, "cache-control": "no-store" }); res.end(body); };
    if (path === null) return send(400, "text/plain", "bad request");
    seen.push(`${req.method} ${path}`);
    if (path === "/.well-known/parachute-account") return void setTimeout(() => send(200, "application/json", JSON.stringify({ issuer: hubAt, door: "cloud", account_mcp_endpoint: `${hubAt}/account/mcp`, vault_url_template: `${hubAt}/vault/{name}` })), slowMs);
    if (KEPT.some((k) => k.test(path))) return send(503, "application/json", JSON.stringify({ error: "route_missing" }));
    const file = fileIn(DIST, path);
    if (file) return send(200, TYPES[extname(file)] ?? "application/octet-stream", readFileSync(file));
    // any other address: the app's page (Cloud's not_found_handling = "single-page-application")
    const page = fileIn(DIST, "/index.html");
    if (!page) return send(500, "text/plain", "dist/index.html is missing or outside the build");
    return send(req.method === "GET" ? 200 : 405, TYPES[".html"], readFileSync(page));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const port = loopbackPort(hosted.sandbox ?? null);
  const sandbox = port === null ? null : await startSandboxServer(port, () => [origin]);
  return { origin, seen, sandbox, slow: (ms) => { slowMs = ms; }, close: async () => { await sandbox?.close(); await new Promise<void>((r) => server.close(() => r())); } };
}
