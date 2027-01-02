import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { framing, hostedCsp, hostedManifest, previewCsp, readManifest } from "./hostedPolicy";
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
  it("and keeps the app's own where it has one", () => {
    expect(hostedCsp({ ...app, "frame-ancestors": "'self'" }).match(/frame-ancestors [^;]*/g)).toEqual(["frame-ancestors 'self'"]);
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
  const told = "https://frames.example";
  it("stops a build whose policy doesn't let the page's own script run, or has another directive decide that", () => {
    const { "script-src": _, ...none } = app;
    for (const sandbox of [null, told]) {
      for (const policy of [none, { ...app, "script-src": "" }, { ...app, "script-src": "tauri: 'unsafe-inline'" }]) expect(() => hostedCsp(policy, sandbox)).toThrow(/script-src must be 'self'/);
      for (const k of ["script-src-elem", "script-src-attr"]) expect(() => hostedCsp({ ...app, [k]: "'self' 'unsafe-inline'" }, sandbox)).toThrow(`the policy has ${k}`);
    }
  });
  it("takes no other script source, in a build or from its hosted.json: it would switch the page's own off, or add to them", () => {
    for (const sandbox of [null, told]) {
      const own = sandbox ? "'self'" : "'self' 'unsafe-inline'", made = JSON.stringify(hostedManifest(app, sandbox));
      for (const more of ["'strict-dynamic'", "'nonce-abc'", "'sha256-abc='", "https://cdn.example", "https:", "*", "'unsafe-eval'"]) {
        expect(() => hostedCsp({ ...app, "script-src": `'self' 'unsafe-inline' ${more}` }, sandbox), more).toThrow(/script-src must be/);
        expect(() => readManifest(made.replace(`script-src ${own};`, `script-src ${own} ${more};`)), more).toThrow(/script-src must be/);
      }
    }
  });
  it("frames nothing but an origin the proxy can be at, whoever asks", () => {
    for (const bad of ["", "not-an-origin", "https://frames.example; script-src *", "https://frames.example,default-src", "https://frames.example\r\nx:1", "https://*.example"])
      for (const make of [framing, hostedCsp, hostedManifest]) expect(() => make(app, bad), JSON.stringify(bad)).toThrow(/isn't an origin/);
  });
  it("reads keywords in any case, as a browser does", () => {
    expect(hostedCsp({ ...app, "script-src": "'SELF' 'Unsafe-Inline'" })).toContain("; script-src 'SELF' 'Unsafe-Inline';");
    expect(hostedCsp({ ...app, "script-src": "'Self'  'Unsafe-Inline'" }, told)).toContain("; script-src 'Self';");
  });
  it("stops a build, and the dev server, whose policy has a name or a value that could say something else", () => {
    for (const bad of [{ "Script-Src": "'self'" }, { "script-src ": "'self'" }, { "x;script-src": "*" }, { "": "'self'" },
      ...["'self' 'unsafe-inline';", "'self'; script-src *", "'self', script-src *", "'self'\t'unsafe-inline'", "'self'\n", "'self'\u007f", "'self'\u2003'unsafe-inline'"].map((v) => ({ "script-src": v }))])
      for (const sandbox of [null, told]) for (const make of [hostedCsp, framing]) expect(() => make({ ...app, ...bad } as Record<string, string>, sandbox), JSON.stringify(bad)).toThrow(/^the policy/);
  });
  it("reads back what a build declares, and refuses what its page can't go by", () => {
    for (const sandbox of [null, told]) expect(readManifest(JSON.stringify(hostedManifest(app, sandbox)))).toEqual({ csp: hostedCsp(app, sandbox), sandbox });
    // the directives apart however they were joined, so what a preview adds finds its own
    const packed = `${csp.replaceAll("; ", ";").replace("connect-src 'self' https: wss:", "connect-src 'self' ")} ;`;
    expect(readManifest(JSON.stringify({ csp: packed })).csp).toBe(csp.replace("connect-src 'self' https: wss:", "connect-src 'self'"));
    for (const m of [null, {}, { csp: null }, { csp: "" }, { csp: " ; " }, { csp: ["script-src 'self'"] }, { csp: "default-src 'self'" }, { csp: "script-src 'self' 'unsafe-inline'" }, { csp: "script-src 'self'", sandbox: told }, { csp: "script-src *; script-src 'self' 'unsafe-inline'" }, { csp: "script-src 'self' 'unsafe-inline', script-src *" }, { csp: "script-src 'self' 'unsafe-inline'; script-src-elem *" },
      // a policy and an origin that aren't one build's: its frames wouldn't run
      { csp: hostedCsp(app, told) }, { csp: hostedCsp(app, told), sandbox: "https://other.example" },
      { csp, sandbox: told }, { csp: hostedCsp(app, told), sandbox: `${told}/x` }, { csp: hostedCsp(app, told), sandbox: "" }, { csp: hostedCsp(app, told), sandbox: 1 }])
      expect(() => readManifest(JSON.stringify(m)), JSON.stringify(m)).toThrow();
    expect(() => readManifest("{")).toThrow();
  });
  describe("requires the app's own directives and pins frame-src to framing()", () => {
    const headerOnly = ["frame-ancestors", "base-uri", "form-action", "object-src"];
    const required = [...Object.keys(app), ...headerOnly];
    const local = "http://127.0.0.1:4174";
    const without = (policy: string, name: string) => policy.split("; ").filter((d) => !d.startsWith(`${name} `)).join("; ");
    const setDir = (policy: string, name: string, value: string) => policy.split("; ").map((d) => (d.startsWith(`${name} `) ? `${name} ${value}` : d)).join("; ");

    it("matches the app's own srcdoc frame-src and accepts a loopback sandbox origin manifest", () => {
      expect(app["frame-src"]).toBe("about:");
      expect(readManifest(JSON.stringify(hostedManifest(app, local)))).toEqual({ csp: hostedCsp(app, local), sandbox: local });
    });
    it.each(required.flatMap((name) => ([null, told] as const).map((sandbox) => ({ name, sandbox }))))(
      "missing directive $name (sandbox: $sandbox)",
      ({ name, sandbox }) => {
        const base = hostedCsp(app, sandbox);
        const re = name === "script-src" ? /script-src must be/ : new RegExp(`the policy has no ${name}$`);
        expect(() => readManifest(JSON.stringify({ csp: without(base, name), ...(sandbox ? { sandbox } : {}) }))).toThrow(re);
        expect(() => readManifest(JSON.stringify({ csp: setDir(base, name, ""), ...(sandbox ? { sandbox } : {}) }))).toThrow(re);
        if (name in app) {
          const { [name]: _, ...dropped } = app;
          const buildRe = name === "frame-src" && sandbox ? /has no frame-src/ : re;
          expect(() => hostedCsp(dropped, sandbox)).toThrow(buildRe);
        } else {
          expect(() => hostedCsp({ ...app, [name]: "" }, sandbox)).toThrow(re);
        }
      },
    );
    it.each([
      { sandbox: null, frame: "about: https://evil.example" },
      { sandbox: null, frame: "about: https://frames.example" },
      { sandbox: null, frame: "about: data:" },
      { sandbox: null, frame: "about: about:" },
      { sandbox: null, frame: "https://frames.example" },
      { sandbox: null, frame: "'none'" },
      { sandbox: null, frame: "'self'" },
      { sandbox: null, frame: "ABOUT:" },
      { sandbox: told, frame: "about: https://frames.example https://evil.example" },
      { sandbox: told, frame: "about: https://frames.example data:" },
      { sandbox: told, frame: "about: https://frames.example about:" },
      { sandbox: told, frame: "about: https://frames.example https://frames.example" },
      { sandbox: told, frame: "about: https://frames.example/" },
      { sandbox: told, frame: "https://frames.example about:" },
      { sandbox: told, frame: "https://frames.example" },
      { sandbox: told, frame: "about:" },
      { sandbox: told, frame: "about: https://other.example" },
      { sandbox: local, frame: "about: http://127.0.0.1:41740" },
      { sandbox: local, frame: "about: http://localhost:4174" },
    ])("rejects unexpected frame-src $frame (sandbox: $sandbox)", ({ sandbox, frame }) => {
      const base = hostedCsp(app, sandbox);
      expect(() => readManifest(JSON.stringify({ csp: setDir(base, "frame-src", frame), ...(sandbox ? { sandbox } : {}) }))).toThrow(/frame-src must be/);
      if (frame !== "about:") expect(() => hostedCsp({ ...app, "frame-src": frame }, sandbox)).toThrow(/frame-src must be/);
    });
    it.each([
      { sandbox: null, frame: "*" },
      { sandbox: null, frame: "about: *" },
      { sandbox: null, frame: "https://*" },
      { sandbox: null, frame: "https://*.example" },
      { sandbox: null, frame: "http://127.0.0.1:*" },
      { sandbox: told, frame: "*" },
      { sandbox: told, frame: "about: *" },
      { sandbox: told, frame: "about: https://frames.example *" },
      { sandbox: told, frame: "about: https://*" },
      { sandbox: told, frame: "about: https://*.example" },
      { sandbox: local, frame: "about: http://127.0.0.1:*" },
    ])("rejects wildcard frame-src $frame (sandbox: $sandbox)", ({ sandbox, frame }) => {
      const base = hostedCsp(app, sandbox);
      expect(() => readManifest(JSON.stringify({ csp: setDir(base, "frame-src", frame), ...(sandbox ? { sandbox } : {}) }))).toThrow(/frame-src must be/);
      if (frame === "http://127.0.0.1:*") expect(() => hostedCsp({ ...app, "frame-src": frame }, sandbox)).toThrow(/the policy has no frame-src/);
      else if (frame === "about: http://127.0.0.1:*") expect(hostedCsp({ ...app, "frame-src": frame }, sandbox)).toContain(`; frame-src about: ${local};`);
      else expect(() => hostedCsp({ ...app, "frame-src": frame }, sandbox)).toThrow(/frame-src must be/);
    });
  });
  it("leaves the dev server's page its inline script (@vitejs/plugin-react's), and the unconfigured page as it is", () => {
    expect(framing(app, "https://frames.example")["script-src"]).toBe("'self' 'unsafe-inline'");
    expect(framing(app, null)).toEqual(app);
  });
  it("a preview adds to what the build declares only that the page may reach this machine", () => {
    expect(previewCsp(csp)).toBe(csp.replace("connect-src 'self' https: wss:", "connect-src 'self' https: wss: http://localhost:* http://127.0.0.1:* ws://localhost:* ws://127.0.0.1:*"));
  });
});
