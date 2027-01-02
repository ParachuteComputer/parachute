// The sandbox proxy on a port of its own on this machine, for the web build's dev and preview servers (vite.config.ts) and
// the tests' stand-in host (e2e/cloudDoor.ts): what src-tauri/src/sandbox_server.rs is to the app on a device. Two
// files, GET only, on 127.0.0.1 only.
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { sandboxHeaders } from "../src/applet/sandboxOrigin";

const read = (name: string) => readFileSync(join(import.meta.dirname, "..", "sandbox", name));
const FILES: Record<string, string> = { "/sandbox.html": "sandbox.html", "/sandbox.js": "sandbox.js" };

/** The path a request asks for, decoded, or null, which is answered 400: one that doesn't start with exactly one `/` (a
 *  whole address, `http://…`, or another host's, `//vault/x`, `/\vault/x`), refused as it was sent, since a URL's own
 *  reading turns `//vault/../../x` into `/x`; one that can't be read (`/%ZZ`); or one that, once decoded, starts so or has a
 *  step left in it (`/%2Fvault/x`, `/a/..%2Fvault/x`). */
export function askedPath(url: string | undefined): string | null {
  const asked = url ?? "/";
  if (!/^\/(?![/\\])/.test(asked)) return null;
  // judge the path as sent, not after URL normalization (which would fold `/%2Fa/../x` into `/x`)
  const raw = asked.split(/[?#]/)[0];
  if (/%2f|%5c|\\/i.test(raw)) return null;
  try { const path = decodeURIComponent(raw); return /^\/[/\\]|[/\\]\.\.?(?:[/\\]|$)/.test(path) ? null : path; } catch { return null; }
}

/** How many of the last requests it remembers. */
export const SEEN_MAX = 200;
export type SandboxServer = { origin: string; /** The last requests for its own files (`GET /sandbox.html`). */ seen: string[]; close(): Promise<void> };

/** Serve it on `port` (0: any free one). `ancestors` is asked at each request: the app's page may not have its own port yet. */
export async function startSandboxServer(port: number, ancestors: () => readonly string[]): Promise<SandboxServer> {
  const seen: string[] = [];
  const server = createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    const file = Object.hasOwn(FILES, path) ? FILES[path] : null;
    const answer = (status: number, body: string | Buffer, as = "", extra: Record<string, string> = {}) => { res.writeHead(status, { ...sandboxHeaders(as, ancestors()), ...extra }); res.end(body); };
    // another name for this address (DNS rebinding) gets nothing
    if (req.headers.host !== `127.0.0.1:${at}`) return answer(404, "not found");
    if (askedPath(req.url) === null) return answer(400, "bad request");
    if (req.method !== "GET") return answer(405, "method not allowed", "", { allow: "GET" });
    if (!file) return answer(404, "not found");
    seen.push(`GET ${path}`);
    if (seen.length > SEEN_MAX) seen.shift();
    return answer(200, read(file), path);
  });
  await new Promise<void>((ok, no) => { server.once("error", no); server.listen(port, "127.0.0.1", ok); });
  const at = (server.address() as { port: number }).port;
  return { origin: `http://127.0.0.1:${at}`, seen, close: () => new Promise((ok) => { server.close(() => ok()); server.closeAllConnections(); }) };
}
