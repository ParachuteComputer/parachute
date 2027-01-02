// Loopback bind helper for the sandbox proxy e2e harness: mirrors src-tauri/src/sandbox_server.rs by never picking
// the self-test navigation probe port (src/applet/selftest/probe.ts NAV_PROBE_URL).
export const NAV_PROBE_PORT = 59999;

/** A port for the e2e servers from the environment variable `name`, with the `after` ports following it that they use too:
 *  a plain number, since it goes into a shell command, and none of them one only the system may use (so never 80 or 443, which an origin
 *  doesn't name), past the last port, or the self-test's own. */
export function testPort(name: string, raw: string, after: number): number {
  const port = /^[1-9]\d{0,4}$/.test(raw) ? Number(raw) : 0, last = port + after;
  if (port < 1024 || last > 65535 || (port <= NAV_PROBE_PORT && last >= NAV_PROBE_PORT)) throw new Error(`Invalid ${name} (expected 1024-${65535 - after}, and not ${NAV_PROBE_PORT - after}-${NAV_PROBE_PORT}): ${JSON.stringify(raw)}`);
  return port;
}

/** The web builds told of a sandbox origin (playwright.sandbox.config.ts), on the ports after `base`: where the app's page
 *  is, and the origin its proxy is served on. */
export const webPorts = (base: number) => ({
  preview: { app: base + 1, sandbox: `http://127.0.0.1:${base + 2}` },
  dev: { app: base + 3, sandbox: `http://127.0.0.1:${base + 4}` },
});

export type BindableServer = {
  once(event: "error", listener: (err: Error) => void): unknown;
  listen(port: number, host: string, cb: () => void): unknown;
  address(): { port: number } | string | null;
  close(cb: () => void): unknown;
};

/** Bind a freshly created server to `127.0.0.1:0`, avoiding `avoidPort` by holding it open while picking another. */
export async function bindAvoidingPort<S extends BindableServer>(create: () => S, avoidPort = NAV_PROBE_PORT): Promise<{ server: S; port: number }> {
  const bind = async () => {
    const server = create();
    const port = await new Promise<number>((ok, no) => {
      server.once("error", no);
      server.listen(0, "127.0.0.1", () => ok((server.address() as { port: number }).port));
    });
    return { server, port };
  };
  const first = await bind();
  if (first.port !== avoidPort) return first;
  try {
    return await bind();
  } finally {
    await new Promise<void>((ok) => first.server.close(() => ok()));
  }
}
