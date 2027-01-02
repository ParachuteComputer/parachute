import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { framing, hostedCsp, hostedManifest, previewCsp } from "./hostedPolicy";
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
  it("drops 'unsafe-inline' in any case, from a directive named in any case, and from those that would decide instead of script-src", () => {
    const { "script-src": _, ...rest } = app;
    const page = hostedCsp({ ...rest, "Script-Src": "'self' 'Unsafe-Inline'", "SCRIPT-SRC-ELEM": "'self' 'unsafe-inline'", "Script-Src-Attr": "'unsafe-hashes' 'unsafe-inline'" }, "https://frames.example");
    expect(page.split("; ").filter((d) => /^script/i.test(d))).toEqual(["script-src 'self'", "script-src-elem 'self'", "script-src-attr 'unsafe-hashes'"]);
    expect(page).toContain(`; style-src ${app["style-src"]};`);
  });
  it("stops a build whose policy names a directive twice, in whatever case", () => {
    for (const sandbox of [null, "https://frames.example"]) expect(() => hostedCsp({ ...app, "Script-Src": "'self'" }, sandbox)).toThrow(/script-src twice/);
    expect(hostedCsp({ ...app, "Frame-Ancestors": "'self'" }).match(/frame-ancestors [^;]*/gi)).toEqual(["frame-ancestors 'self'"]);
  });
  it("stops a build with a sandbox origin that would leave a script directive empty, or the page's own script refused by script-src-elem", () => {
    const more: [Record<string, string>, RegExp][] = [
      [{ "script-src-elem": "'unsafe-inline'" }, /leaves script-src-elem empty/],
      [{ "Script-Src-Attr": "tauri: 'unsafe-inline'" }, /leaves script-src-attr empty/],
      [{ "script-src-elem": "https://cdn.example 'unsafe-inline'" }, /no script-src-elem 'self'/],
    ];
    for (const [extra, why] of more) {
      expect(() => hostedCsp({ ...app, ...extra }, "https://frames.example")).toThrow(why);
      expect(() => hostedCsp({ ...app, ...extra })).not.toThrow();
    }
  });
  it("leaves the dev server's page its inline script (@vitejs/plugin-react's), and the unconfigured page as it is", () => {
    expect(framing(app, "https://frames.example")["script-src"]).toBe("'self' 'unsafe-inline'");
    expect(framing(app, null)).toEqual(app);
  });
  it("a preview adds to what the build declares only that the page may reach this machine", () => {
    expect(previewCsp(csp)).toBe(csp.replace("connect-src 'self' https: wss:", "connect-src 'self' https: wss: http://localhost:* http://127.0.0.1:* ws://localhost:* ws://127.0.0.1:*"));
  });
});
