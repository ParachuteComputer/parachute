// @vitest-environment node
// The guards have teeth (T-721 audit §4.4 #4): each check that holds an applet's seal or its fit on an older WebView is
// first shown to pass on what ships, then given one concrete break (a mutation) and shown to fail on it. A guard that
// stayed green on its mutation would be theatre. Ten mutations, each against the real validator:
//   the frame's content policy (seal.testlib.ts frameCspFindings, over srcdoc.ts FRAME_CSP)      1–3
//   the frame's sandbox, devices and referrer (frameTagFindings, handFrameFindings, noDevicesFindings: every <iframe> in
//   src, the frames made by hand in the MCP view and the bench, NO_DEVICES)  4–6
//   what an applet's record may ask for and import (check.ts checkAppletRecord, tiers.ts manifestRuleError)  7–8
//   the CSS inside a frame on the Daylight DC-1 (kit/oldWebviewCss.testlib.ts unguardedModernCss)  9–10
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FRAME_CSP, NO_DEVICES } from "./srcdoc";
import { FRAME_DOC_CSP } from "../shell/frameDoc";
import { frameCspFindings, frameSrcFindings, frameTagFindings, handFrameFindings, noDevicesFindings, proxyHtmlFindings, sandboxJsFindings } from "./seal.testlib";
import { checkAppletRecord, type AppletRecordInput } from "./check";
import { manifestRuleError } from "./tiers";
import { unguardedModernCss } from "../kit/oldWebviewCss.testlib";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? sources(p) : /\.tsx$/.test(f) && !/\.test\.tsx$/.test(f) ? [p] : []; });
}
/** Every <iframe …/> the app draws, as written (to its self-closing end: an attribute may hold `=>`). */
const FRAMES = sources("src").flatMap((p) => [...readFileSync(p, "utf8").matchAll(/<iframe\b[\s\S]*?\/>/g)].map((m) => ({ p, tag: m[0] })));
/** The frames made by hand: the MCP view's (packages/applet-host) and the bench's. */
const HAND_FRAMES = ["packages/applet-host/src/main.ts", "bench/main.ts"];
const APPLET_FRAME = FRAMES.find((f) => f.p.endsWith("src/applet/frame.tsx"))!.tag;
const EMBED_FRAME = FRAMES.find((f) => f.p.endsWith("src/views/Embeds.tsx"))!.tag;
const SHELL_FRAMES = FRAMES.filter((f) => f.p.endsWith("src/shell/FrameHost.tsx")).map((f) => f.tag);
const SANDBOX_HTML = read("sandbox/sandbox.html");
const SANDBOX_JS = read("sandbox/sandbox.js");

/** Starter as it ships (applets/starter.json, applets/starter.tsx): a clean record to break. */
function starter(): AppletRecordInput {
  const meta = JSON.parse(read("applets/starter.json")) as Omit<AppletRecordInput, "body">;
  return { path: meta.path, extension: meta.extension, types: meta.types, fields: meta.fields, body: read("applets/starter.tsx") };
}
const withAccess = (r: AppletRecordInput, path: string): AppletRecordInput => ({ ...r, fields: { ...r.fields, access: [{ vault: "here", allow: [{ path, verbs: ["read", "update"] }] }] } });

/** A rule of the kind the kit ships (parts.css), with its vh fallback, and the same without it. */
const DVH_OK = ".pa-drawer { max-height: 86vh; max-height: 86dvh; }";
const DVH_NO_FALLBACK = ".pa-drawer { max-height: 86dvh; }";

describe("the seal's guards pass on what ships", () => {
  it("the frame's content policy", () => { expect(frameCspFindings(FRAME_CSP)).toEqual([]); });
  it("the shell frame and bar content policy (omits media-src so default-src 'none' blocks media)", () => {
    expect(frameCspFindings(FRAME_DOC_CSP, { requireMedia: false })).toEqual([]);
  });
  it("the devices it is refused", () => { expect(noDevicesFindings(NO_DEVICES)).toEqual([]); });
  it("every <iframe> the app draws", () => {
    expect(FRAMES.length).toBeGreaterThanOrEqual(3);
    expect(FRAMES.flatMap((f) => frameTagFindings(f.tag).map((w) => `${f.p}: ${w}`))).toEqual([]);
  });
  it("every frame made by hand (the MCP view, the bench)", () => {
    expect(HAND_FRAMES.flatMap((p) => handFrameFindings(read(p)).map((w) => `${p}: ${w}`))).toEqual([]);
  });
  it("the sandbox proxy's page and relay", () => {
    expect(proxyHtmlFindings(SANDBOX_HTML)).toEqual([]);
    expect(sandboxJsFindings(SANDBOX_JS)).toEqual([]);
  });
  it("Starter's record and code", async () => { expect((await checkAppletRecord(starter())).errors).toEqual([]); });
  it("a dvh with its vh fallback", () => { expect(unguardedModernCss(DVH_OK)).toEqual([]); });
});

describe("each guard goes red on its mutation", () => {
  it("1. the frame's policy without connect-src 'none' (the frame could reach the network)", () => {
    expect(frameCspFindings(FRAME_CSP.replace("connect-src 'none'; ", ""))).toContain("connect-src is missing");
    expect(frameCspFindings(FRAME_CSP.replace("connect-src 'none'", "connect-src https:"))).toContain("connect-src allows https:");
  });

  it("2. the frame's policy without default-src 'none' (every directive not named would load from anywhere)", () => {
    expect(frameCspFindings(FRAME_CSP.replace("default-src 'none'; ", ""))).toContain("default-src is missing");
    expect(frameCspFindings(`${FRAME_CSP}; worker-src https:`)).toContain("worker-src https: widens default-src 'none'");
    // said twice, the first counts: a loose one ahead of the strict one is the loose one
    expect(frameCspFindings(`connect-src *; ${FRAME_CSP}`)).toEqual(expect.arrayContaining(["connect-src is said twice (the first counts)", "connect-src allows *"]));
  });

  it("3. the frame's policy allowing eval (a hostile applet could build code from strings)", () => {
    expect(frameCspFindings(FRAME_CSP.replace("script-src 'unsafe-inline'", "script-src 'unsafe-inline' 'unsafe-eval'"))).toContain("script-src allows 'unsafe-eval'");
  });

  it("4. an applet frame given allow-same-origin (it would share the page's origin: its storage, its keys)", () => {
    const mutated = APPLET_FRAME.replace('sandbox="allow-scripts"', 'sandbox="allow-scripts allow-same-origin"');
    expect(mutated).not.toBe(APPLET_FRAME);
    expect(frameTagFindings(mutated)).toContain('sandbox is "allow-scripts allow-same-origin", not "allow-scripts"');
    // and the MCP view's frame, made by hand
    const host = read("packages/applet-host/src/main.ts");
    expect(handFrameFindings(host.replace('setAttribute("sandbox", "allow-scripts")', 'setAttribute("sandbox", "allow-scripts allow-same-origin")')).length).toBeGreaterThan(0);
  });

  it("5. an applet frame without referrerPolicy=\"no-referrer\" (its requests would name the page)", () => {
    const mutated = APPLET_FRAME.replace(' referrerPolicy="no-referrer"', "");
    expect(mutated).not.toBe(APPLET_FRAME);
    expect(frameTagFindings(mutated)).toContain('no referrerPolicy="no-referrer"');
  });

  it("6. the devices policy without microphone 'none' (a frame could take the microphone itself)", () => {
    expect(noDevicesFindings(NO_DEVICES.replace("microphone 'none'; ", ""))).toEqual(["microphone isn't refused"]);
    expect(frameTagFindings(APPLET_FRAME.replace(" allow={NO_DEVICES}", ""))).toContain("its devices aren't refused (allow={NO_DEVICES})");
    expect(handFrameFindings(read("packages/applet-host/src/main.ts").replace('frame.setAttribute("allow", NO_DEVICES);', ""))).toContain("its devices aren't refused (allow, NO_DEVICES)");
  });

  it("7. a record widened to Parachute/Approvals/ (the trust records)", async () => {
    expect(manifestRuleError("Parachute/Approvals/")).toMatch(/trust records/);
    const r = await checkAppletRecord(withAccess(starter(), "Parachute/Approvals/"));
    expect(r.ok).toBe(false);
    expect(r.errors.join("\n")).toMatch(/trust records/);
  });

  it("8. code that imports a package the frame doesn't give (an npm import)", async () => {
    const s = starter();
    const r = await checkAppletRecord({ ...s, body: `import chunk from "lodash/chunk";\n${s.body}\nexport const rows = chunk([1, 2, 3], 2);\n` });
    expect(r.ok).toBe(false);
    expect(r.errors.join("\n")).toMatch(/unsupported import "lodash\/chunk"/);
  });

  it("9. a dvh with its vh fallback dropped (the Daylight blank band: the old WebView keeps no height at all)", () => {
    expect(unguardedModernCss(DVH_NO_FALLBACK).map((f) => f.what)).toEqual(["viewport-unit"]);
    // and with var() beside it, where even a fallback is clobbered (IACVT) unless @supports guards it
    expect(unguardedModernCss(".a { min-height: calc(100vh - var(--bar)); min-height: calc(100dvh - var(--bar)); }").map((f) => f.what)).toEqual(["viewport-unit"]);
  });

  it("10. an unguarded :has() rule, or a color-mix() custom property, slipped into the kit's CSS", () => {
    const parts = read("src/kit/parts.css");
    expect(unguardedModernCss(parts)).toEqual([]);
    const slipped = `${parts}\n.pa-card:has(img) { padding: 0; }\n.pa-card { --pa-tint: color-mix(in srgb, var(--accent) 20%, transparent); }`;
    expect(unguardedModernCss(slipped).map((f) => `${f.what}: ${f.where}`)).toEqual(["has: .pa-card:has(img)", "custom-property: .pa-card"]);
    // guarded, both are fine
    expect(unguardedModernCss("@supports selector(:has(a)) { .pa-card:has(img) { padding: 0; } } @supports (color: color-mix(in srgb, red, red)) { .pa-card { --pa-tint: color-mix(in srgb, var(--accent) 20%, transparent); } }")).toEqual([]);
  });

  it("11. a host frame given an arbitrary src URL instead of the validated proxy src={src}", () => {
    expect(SHELL_FRAMES).toHaveLength(2);
    for (const tag of [APPLET_FRAME, EMBED_FRAME, ...SHELL_FRAMES]) {
      const mutated = tag.replace("src={src}", 'src="https://evil.example/frame"');
      expect(mutated).not.toBe(tag);
      expect(frameSrcFindings(mutated)).toEqual(['src is src="https://evil.example/frame", not src={src}']);
      expect(frameTagFindings(mutated)).toContain('src is src="https://evil.example/frame", not src={src}');
    }
  });

  it("13. the shell frame's policy widened with media-src or without connect-src 'none'", () => {
    expect(frameCspFindings(`${FRAME_DOC_CSP}; media-src data:`, { requireMedia: false })).toContain("media-src allows data:");
    expect(frameCspFindings(FRAME_DOC_CSP.replace("connect-src 'none'; ", ""), { requireMedia: false })).toContain("connect-src is missing");
    expect(frameCspFindings(FRAME_DOC_CSP.replace("script-src 'unsafe-inline'", "script-src 'unsafe-inline' 'unsafe-eval'"), { requireMedia: false })).toContain("script-src allows 'unsafe-eval'");
  });

  it("12. the sandbox proxy's inner frame or relay loosened (allow-same-origin, missing devices/referrer/checks)", () => {
    expect(proxyHtmlFindings(SANDBOX_HTML.replace('sandbox="allow-scripts"', 'sandbox="allow-scripts allow-same-origin"'))).toEqual(expect.arrayContaining(['sandbox is "allow-scripts allow-same-origin", not "allow-scripts"', "a sandbox token beyond allow-scripts"]));
    expect(proxyHtmlFindings(SANDBOX_HTML.replace("microphone 'none'; ", ""))).toContain("microphone isn't refused");
    expect(proxyHtmlFindings(SANDBOX_HTML.replace(' referrerpolicy="no-referrer"', ""))).toContain('no referrerpolicy="no-referrer"');
    expect(proxyHtmlFindings(SANDBOX_HTML.replace('<script src="./sandbox.js"></script>', "<script>alert(1)</script>"))).toContain('must load only <script src="./sandbox.js"></script>');
    expect(sandboxJsFindings(SANDBOX_JS.replace("e.source !== window.parent", "false"))).toContain("missing window.parent source check");
    expect(sandboxJsFindings(SANDBOX_JS.replace("e.source === next.contentWindow", "true"))).toContain("missing inner contentWindow source check");
    expect(sandboxJsFindings(`${SANDBOX_JS}\ndocument.body.innerHTML = "";`)).toContain("HTML sink in sandbox.js");
    expect(sandboxJsFindings(SANDBOX_JS.replace('e.origin === "null"', "false"))).toContain("missing opaque parent origin rejection");
    expect(sandboxJsFindings(SANDBOX_JS.replace("if (bound) return;", ""))).toContain("missing single-document bind guard");
    expect(sandboxJsFindings(SANDBOX_JS.replace('postToShell(withToken({ px: "ack" }, frameToken));', ""))).toContain("missing px:ack before srcdoc assignment");
  });
});
