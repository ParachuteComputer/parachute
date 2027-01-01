// Tests for the sandbox proxy Playwright harness: its ports, avoiding NAV_PROBE_PORT, and what e2e/cloudDoor.ts serves.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fileIn } from "../../e2e/cloudDoor";
import { bindAvoidingPort, NAV_PROBE_PORT, type BindableServer } from "../../e2e/sandboxPort";

const origPort = process.env.SANDBOX_E2E_PORT, origMain = process.env.E2E_PORT;

afterEach(() => {
  if (origPort === undefined) delete process.env.SANDBOX_E2E_PORT;
  else process.env.SANDBOX_E2E_PORT = origPort;
  if (origMain === undefined) delete process.env.E2E_PORT;
  else process.env.E2E_PORT = origMain;
  vi.resetModules();
});

async function loadConfig(port: string | undefined) {
  if (port === undefined) delete process.env.SANDBOX_E2E_PORT;
  else process.env.SANDBOX_E2E_PORT = port;
  vi.resetModules();
  return (await import("../../playwright.sandbox.config")).default;
}

describe("playwright.sandbox.config.ts SANDBOX_E2E_PORT validation", () => {
  it.each([undefined, "4185", "1024", "65531"])("accepts valid port %s", async (port) => {
    const cfg = await loadConfig(port);
    const expected = port ?? "4185";
    expect(cfg.use?.baseURL).toBe(`http://localhost:${expected}`);
    expect((cfg.webServer as { command: string }[])[0].command).toContain(`--port ${expected} --strictPort`);
  });

  it.each([
    "",
    "0",
    "1",
    // a derived origin on port 80 or 443
    "76",
    "78",
    "80",
    "441",
    "1023",
    "04185",
    "65532",
    "65536",
    "99999",
    "59995",
    "59999",
    "4185;touch /tmp/pwn",
    "4185$(id)",
    "4185`id`",
    "4185\n",
    " 4185",
    "4185 ",
    "abc",
  ])("rejects invalid port %j", async (port) => {
    await expect(loadConfig(port)).rejects.toThrow(/SANDBOX_E2E_PORT/);
  });
});

describe("playwright.config.ts E2E_PORT validation", () => {
  const load = async (port: string) => { process.env.E2E_PORT = port; vi.resetModules(); return (await import("../../playwright.config")).default; };
  it("takes a plain port, and the one after it for the sandbox proxy", async () => {
    const { command } = (await load("4297")).webServer as { command: string };
    expect(command).toContain("--port 4297 --strictPort");
    expect(command).toContain("PARACHUTE_SANDBOX_ORIGIN=http://127.0.0.1:4298 ");
  });
  it.each(["", "0", "79", "80", "442", "443", "1023", "65535", "59998", "59999", "4173; touch /tmp/pwn", "4173$(id)", "4173\n", "abc"])("refuses %j", async (port) => {
    await expect(load(port)).rejects.toThrow(/E2E_PORT/);
  });
});

describe("the files e2e/cloudDoor.ts serves", () => {
  it("are the build's own, by where they really are", () => {
    const at = realpathSync(mkdtempSync(join(tmpdir(), "door-")));
    try {
      const dist = join(at, "dist");
      for (const d of ["dist/assets", "dist/..dots", "dist-other", "out"]) mkdirSync(join(at, d), { recursive: true });
      for (const f of ["dist/index.html", "dist/assets/a.js", "dist/..dots/a.js", "dist-other/b.js", "out/secret"]) writeFileSync(join(at, f), f);
      symlinkSync(join(at, "out/secret"), join(dist, "link"));
      symlinkSync(join(at, "out"), join(dist, "linked"));
      symlinkSync(join(dist, "index.html"), join(dist, "home.html"));
      symlinkSync(dist, join(at, "dist-link"));
      expect(fileIn(dist, "/assets/a.js")).toBe(join(dist, "assets/a.js"));
      expect(fileIn(dist, "/..dots/a.js")).toBe(join(dist, "..dots/a.js"));
      expect(fileIn(dist, "/home.html")).toBe(join(dist, "index.html"));
      // the build's folder named with a slash after it, or through a link
      for (const d of [`${dist}/`, join(at, "dist-link")]) expect(fileIn(d, "/index.html")).toBe(join(dist, "index.html"));
      for (const p of ["/link", "/linked/secret", "/../out/secret", "/../dist-other/b.js", "/", "/assets", "/none"]) expect([p, fileIn(dist, p)]).toEqual([p, null]);
    } finally { rmSync(at, { recursive: true }); }
  });
});

describe("bindAvoidingPort", () => {
  function fakeServer(port: number, events: string[], fail?: Error): BindableServer {
    let onError: ((err: Error) => void) | null = null;
    return {
      once(event, listener) { if (event === "error") onError = listener; },
      listen(_p, host, cb) {
        events.push(`listen:${port}:${host}`);
        if (fail) onError?.(fail);
        else cb();
      },
      address: () => ({ port }),
      close(cb) { events.push(`close:${port}`); cb(); },
    };
  }

  it("holds the avoided port open until a second server binds another port, then closes it", async () => {
    const events: string[] = [];
    const ports = [NAV_PROBE_PORT, 45678];
    const servers: BindableServer[] = [];
    const bound = await bindAvoidingPort(() => {
      const s = fakeServer(ports.shift()!, events);
      servers.push(s);
      return s;
    });
    expect(bound.port).toBe(45678);
    expect(bound.server).toBe(servers[1]);
    expect(events).toEqual([
      `listen:${NAV_PROBE_PORT}:127.0.0.1`,
      "listen:45678:127.0.0.1",
      `close:${NAV_PROBE_PORT}`,
    ]);
  });

  it("closes the held avoided-port server if rebinding fails", async () => {
    const events: string[] = [];
    let call = 0;
    await expect(bindAvoidingPort(() => {
      call++;
      return call === 1
        ? fakeServer(NAV_PROBE_PORT, events)
        : fakeServer(45679, events, new Error("boom"));
    })).rejects.toThrow("boom");
    expect(events).toEqual([
      `listen:${NAV_PROBE_PORT}:127.0.0.1`,
      "listen:45679:127.0.0.1",
      `close:${NAV_PROBE_PORT}`,
    ]);
  });

  it("returns the first server immediately when it does not hit the avoided port", async () => {
    const events: string[] = [];
    const bound = await bindAvoidingPort(() => fakeServer(41234, events));
    expect(bound.port).toBe(41234);
    expect(events).toEqual(["listen:41234:127.0.0.1"]);
  });
});
