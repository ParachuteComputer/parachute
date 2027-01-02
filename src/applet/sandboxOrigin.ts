// The sandbox proxy's origin on the web, as the build is told it, and what whoever serves it must send
// (docs/design/APPLET-ORIGIN.md PR 3, docs/HOSTING.md "A sandbox origin"). Pure: the build (vite.config.ts), the local
// servers (scripts/sandbox-server.ts), the tests and the app all read it from here.
import { isNavProbe } from "./selftest/probe";

const PORT = String.raw`(?::([1-9]\d{0,4}))?`;
const HTTPS = new RegExp(String.raw`^https://(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]*[a-z0-9])?${PORT}$`);
/** Plain http on this machine only, by address and with its port (never `localhost`: the app's page may be there). */
const LOOPBACK = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})$/;

/** `raw` if it is one exact origin the proxy can be at: https, or http://127.0.0.1:<port>. Anything else is null: it goes
 *  into the page's `frame-src`, where a path, a wildcard or a `;` would say something else. Nor the address the self-test
 *  tries to send a frame to: the page must refuse that one, or every applet is off. */
export function parseSandboxOrigin(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const m = LOOPBACK.exec(raw) ?? HTTPS.exec(raw);
  if (!m || Number(m[1] ?? 1) > 65535 || isNavProbe(raw)) return null;
  try { return new URL(raw).origin === raw ? raw : null; } catch { return null; }
}

/** The port to serve the proxy on here, when its origin is on this machine; null when another host serves it, or it is no
 *  origin the proxy can be at. */
export function loopbackPort(origin: string | null): number | null {
  const m = LOOPBACK.exec(parseSandboxOrigin(origin) ?? "");
  return m ? Number(m[1]) : null;
}

/** The headers of the proxy's answers, as src-tauri/src/sandbox_server.rs sends them (sandboxOrigin.test.ts holds the two
 *  together). `ancestors`: the app pages' origins, the only ones that may frame it. */
export function sandboxHeaders(path: string, ancestors: readonly string[]): Record<string, string> {
  const by = `frame-ancestors ${ancestors.length ? ancestors.join(" ") : "'none'"}`;
  const html = path === "/sandbox.html";
  return {
    "content-type": html ? "text/html; charset=utf-8" : path === "/sandbox.js" ? "text/javascript; charset=utf-8" : "text/plain; charset=utf-8",
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
    "content-security-policy": html
      ? `default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; frame-src about:; form-action 'none'; base-uri 'none'; ${by}`
      : `default-src 'none'; connect-src 'none'; ${by}`,
  };
}
