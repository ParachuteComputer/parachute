import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { builtPage, framing, hostedCsp, hostedManifest } from "./hostedPolicy";
import { FRAME_DOC_CSP } from "./frameDoc";

const app = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8")).app.security.csp as Record<string, string>;

describe("the policy a web host sends with the app's page", () => {
  const csp = hostedCsp(app);
  const of = (name: string) => csp.split("; ").find((d) => d.startsWith(`${name} `))?.slice(name.length + 1);
  it("is the app's own policy without the shell's sources", () => {
    expect(csp).not.toMatch(/tauri:|ipc|localhost|127\.0\.0\.1/);
    expect(of("default-src")).toBe("'self'");
    expect(of("connect-src")).toBe("'self' https: wss:");
    expect(of("img-src")).toBe(app["img-src"]);
  });
  it("lets applet frames run and nothing else be framed: inline script stays, frames are about: only", () => {
    // a srcdoc frame inherits the page's policy before its own narrows it: without 'unsafe-inline' no applet runs
    expect(of("script-src")).toBe("'self' 'unsafe-inline'");
    expect(FRAME_DOC_CSP).toContain("script-src 'unsafe-inline'");
    expect(of("frame-src")).toBe("about:");
    expect(csp).not.toMatch(/unsafe-eval|script-src[^;]*https?:/);
  });
  it("adds what only a header can say", () => {
    expect(of("frame-ancestors")).toBe("'none'");
    expect(of("base-uri")).toBe("'self'");
    expect(of("form-action")).toBe("'self'");
    expect(of("object-src")).toBe("'none'");
  });
  it("names the app's own screens, and never /vault (a host that keeps vaults there takes it)", () => {
    const m = hostedManifest(app);
    expect(m.contract).toBe(1);
    expect(m.spa).toContain("/oauth/callback");
    expect(m.spa).toContain("/parts");
    expect(m.spa).toContain("/invite");
    expect(m.spa).toContain("/vaults/new");
    expect(m.spa).not.toContain("/vault");
    expect(m.csp).toBe(csp);
  });
  it("frames a sandbox origin only when the build was told of one, runs no inline script then, and changes nothing else", () => {
    const told = hostedManifest(app, "https://frames.example");
    expect(told.sandbox).toBe("https://frames.example");
    expect(told.csp).toBe(csp.replace("frame-src about:", "frame-src about: https://frames.example").replace("script-src 'self' 'unsafe-inline'", "script-src 'self'"));
    expect(told.csp).toContain("; script-src 'self';");
    expect(hostedManifest(app)).not.toHaveProperty("sandbox");
    // one on this machine (the tests' own host) stays too: only the shell's own sources are dropped
    const here = hostedCsp(app, "http://127.0.0.1:4174");
    expect(here).toContain("frame-src about: http://127.0.0.1:4174;");
    expect(here).toContain("; script-src 'self';");
  });
  it("stops a build with a sandbox origin whose policy doesn't let the page's own script run", () => {
    const { "script-src": _, ...none } = app;
    for (const policy of [none, { ...app, "script-src": "" }, { ...app, "script-src": "tauri: 'unsafe-inline'" }]) {
      expect(() => hostedCsp(policy, "https://frames.example")).toThrow(/script-src/);
      expect(() => hostedCsp(policy)).not.toThrow();
    }
  });
  it("drops 'unsafe-inline' in any case, and from the directives that would decide instead of script-src", () => {
    const page = builtPage({ ...app, "script-src": "'self' 'Unsafe-Inline'", "script-src-elem": "'self' 'unsafe-inline'", "script-src-attr": "'unsafe-inline'" }, "https://frames.example");
    expect([page["script-src"], page["script-src-elem"], page["script-src-attr"]]).toEqual(["'self'", "'self'", ""]);
    expect(page["style-src"]).toBe(app["style-src"]);
  });
  it("leaves the dev server's page its inline script (@vitejs/plugin-react's), and the unconfigured page as it is", () => {
    expect(framing(app, "https://frames.example")["script-src"]).toBe("'self' 'unsafe-inline'");
    expect(builtPage(app, null)).toEqual(app);
  });
});
