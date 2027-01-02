// What stands in for a hash-locked page policy where the app is served on the web (shell/hostedPolicy.ts): the page's
// `script-src` keeps 'unsafe-inline' where applet frames are srcdoc (every build not told of a sandbox origin), so nothing the page itself draws may ever be HTML
// from a vault or a hub, and no frame may share the page's origin. Both are held here, over the source as written:
// a change that adds an HTML sink or loosens a frame's sandbox fails, and is then argued for on purpose.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { frameCspFindings, frameSrcFindings, proxyHtmlFindings, sandboxJsFindings } from "../applet/seal.testlib";
import { FRAME_DOC_CSP } from "./frameDoc";

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$|\.testlib\.ts$/.test(f) ? [p] : []; });
}
const SRC = files("src").map((p) => ({ p, text: readFileSync(p, "utf8") }));
/** The code without its comments' words (a comment may name what is forbidden). */
const code = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

describe("the page draws no HTML and seals every frame", () => {
  it("has files to read", () => { expect(SRC.length).toBeGreaterThan(100); });
  it("no HTML sink anywhere in the app's own code", () => {
    const sink = /dangerouslySetInnerHTML|\.innerHTML\s*=|\.outerHTML\s*=|insertAdjacentHTML|document\.write(?:ln)?\s*\(|createContextualFragment|\bsrcdoc\s*=\s*[^{"']/;
    // (the self-test's probe is a hostile applet written as strings: its code runs inside a sealed frame, never in the page)
    const INSIDE_A_FRAME = ["src/applet/selftest/probe.ts"];
    expect(SRC.filter((f) => !INSIDE_A_FRAME.includes(f.p) && sink.test(code(f.text))).map((f) => f.p)).toEqual([]);
  });
  it("every frame is sandboxed to scripts alone: an opaque origin, never the page's", () => {
    const frames = SRC.flatMap((f) => [...code(f.text).matchAll(/<iframe\b[^>]*>/g)].map((m) => ({ p: f.p, tag: m[0] })));
    expect(frames.length).toBeGreaterThan(2);
    for (const f of frames) expect(f.tag, f.p).toMatch(/\bsandbox="allow-scripts"/);
    for (const f of frames) expect(frameSrcFindings(f.tag), f.p).toEqual([]);
    expect(SRC.filter((f) => /allow-same-origin|allow-top-navigation|allow-popups|allow-forms/.test(code(f.text))).map((f) => f.p)).toEqual([]);
  });
  it("the sandbox proxy keeps its inner frame sealed and validates sources and origins", () => {
    expect(proxyHtmlFindings(readFileSync("sandbox/sandbox.html", "utf8"))).toEqual([]);
    expect(sandboxJsFindings(readFileSync("sandbox/sandbox.js", "utf8"))).toEqual([]);
    expect(frameCspFindings(FRAME_DOC_CSP, { requireMedia: false })).toEqual([]);
    const transport = code(SRC.find((f) => f.p === "src/applet/sandboxTransport.ts")!.text);
    expect(transport).toMatch(/const LOOPBACK = \/\^http:\\\/\\\/127\\\.0\\\.0\\\.1:/);
    expect(transport).toMatch(/e\.origin !== "null"/);
    expect(transport).toMatch(/e\.source !== frame\.contentWindow/);
    expect(transport).toMatch(/d\.token !== token/);
    const frameHost = code(SRC.find((f) => f.p === "src/shell/FrameHost.tsx")!.text);
    expect(frameHost).toMatch(/\buseHostProxyOrigin\b/);
    expect(frameHost).toMatch(/\buseProxyHandshakeTimeout\b/);
    expect(frameHost).toMatch(/\buseProxyTransport\b/);
  });
  it("no frame is made any other way, and nothing an applet hands over becomes a document of the page's origin", () => {
    // frames made by hand, an srcdoc set by hand, a sink reached by its name in brackets
    const byHand = /createElement\(\s*["']iframe["']|setAttribute\(\s*["']srcdoc["']|\[\s*["'](?:innerHTML|outerHTML|srcdoc)["']\s*\]/;
    expect(SRC.filter((f) => f.p !== "src/applet/selftest/probe.ts" && byHand.test(code(f.text))).map((f) => f.p)).toEqual([]);
    // a blob address is a document of this origin if a browser opens it. Each maker of one is read and listed here:
    //   shell/device.ts    saveFileOut: a download, always typed application/octet-stream (never a page or a picture)
    const blobs = SRC.filter((f) => /createObjectURL\s*\(/.test(code(f.text))).map((f) => f.p).sort();
    // (src/kit and src/frame are what applets are built from: they run inside the sealed frame, never in the page. So
    // does the self-test's probe, which is kept as text and run in a sealed frame of its own.)
    const inFrame = (p: string) => p.startsWith("src/kit/") || p.startsWith("src/frame/") || p === "src/applet/selftest/probe.ts";
    expect(blobs.filter((p) => !inFrame(p))).toEqual(["src/shell/device.ts"]);
    const device = code(SRC.find((f) => f.p === "src/shell/device.ts")!.text);
    expect(device).toMatch(/createObjectURL\(new Blob\(\[bytes\], \{ type: "application\/octet-stream" \}\)\)/);
    expect([...device.matchAll(/createObjectURL\s*\(/g)]).toHaveLength(1);
  });
});

describe("public/sw.js", () => {
  it("purges legacy caches, never caches API/auth/cross-origin traffic, and validates push click URLs", () => {
    const sw = readFileSync("public/sw.js", "utf8");
    expect(sw).toContain("self.skipWaiting()");
    expect(sw).toContain("self.caches.delete(");
    expect(sw).toContain("SHELL_CACHE");
    // Never loads external scripts into the worker
    expect(sw).not.toMatch(/importScripts/);
    // Never caches authenticated or sensitive routes
    for (const path of ["/api/", "/vault/", "/oauth/", "/account/", "/mcp/"]) {
      expect(sw).toContain(path);
    }
    expect(sw).toContain("authorization");
    expect(sw).toContain("url.origin !== self.location.origin");
    // Handles Web Push and validates same-origin click navigation
    expect(sw).toMatch(/addEventListener\(\s*["']push["']/);
    expect(sw).toMatch(/addEventListener\(\s*["']notificationclick["']/);
    expect(sw).toContain("safeTargetPath");
  });
});
