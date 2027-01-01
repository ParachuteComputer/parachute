// The seal of an applet's frame, as rules a test can hold the shipped values to (T-721 Phase 2, sealMutations.test.ts):
// the frame's own content policy (srcdoc.ts FRAME_CSP), the devices it is refused (NO_DEVICES), and the attributes of
// every <iframe> the app draws. Each returns what breaks the seal, or nothing. pageSeal.test.ts holds the page's side.

/** A policy's directives as a browser reads them: the first of a name counts, a later one is ignored (CSP3 §2.2.1;
 *  permissions policy likewise). `repeated`: names said more than once, which a guard reports (the first may be loose). */
function directives(csp: string): Map<string, string[]> & { repeated: string[] } {
  const out = Object.assign(new Map<string, string[]>(), { repeated: [] as string[] });
  for (const d of csp.split(";").map((x) => x.trim()).filter(Boolean)) {
    const [name, ...v] = d.split(/\s+/), n = name.toLowerCase();
    if (out.has(n)) out.repeated.push(n); else out.set(n, v);
  }
  return out;
}

/** What the frame's content policy must say: nothing loads from anywhere (no network, no frames, no forms, no base),
 *  scripts and styles only inline, never eval; pictures, sound and faces only from data: and blob:. */
export function frameCspFindings(csp: string, opts: { requireMedia?: boolean } = {}): string[] {
  const { requireMedia = true } = opts;
  const d = directives(csp), out: string[] = d.repeated.map((n) => `${n} is said twice (the first counts)`);
  const only = (name: string, allowed: readonly string[]) => {
    const v = d.get(name);
    if (!v) { out.push(`${name} is missing`); return; }
    for (const s of v) if (!allowed.includes(s)) out.push(`${name} allows ${s}`);
  };
  only("default-src", ["'none'"]);
  for (const n of ["connect-src", "frame-src", "form-action", "base-uri"]) only(n, ["'none'"]);
  only("script-src", ["'unsafe-inline'"]);
  only("style-src", ["'unsafe-inline'"]);
  only("img-src", ["data:", "blob:"]);
  if (requireMedia || d.has("media-src")) only("media-src", requireMedia ? ["data:", "blob:"] : ["'none'"]);
  only("font-src", ["data:"]);
  // a directive not named above falls back to default-src only if it is absent: one named with a source widens it
  for (const [n, v] of d) if (!["default-src", "connect-src", "frame-src", "form-action", "base-uri", "script-src", "style-src", "img-src", "media-src", "font-src"].includes(n) && !(v.length === 1 && v[0] === "'none'")) out.push(`${n} ${v.join(" ")} widens default-src 'none'`);
  return out;
}

/** The devices a sealed frame is refused (permissions policy `allow`): each of these, 'none'. */
export const REFUSED_DEVICES = ["microphone", "camera", "display-capture", "geolocation"] as const;
export function noDevicesFindings(allow: string): string[] {
  const d = directives(allow);
  return [...d.repeated.map((n) => `${n} is said twice (the first counts)`), ...REFUSED_DEVICES.filter((k) => !(d.get(k)?.length === 1 && d.get(k)![0] === "'none'")).map((k) => `${k} isn't refused`)];
}

/** What a frame made by hand (`document.createElement("iframe")` and `setAttribute`, the MCP view and the bench) must
 *  set, read from its source: the same three. */
export function handFrameFindings(source: string): string[] {
  const out: string[] = [];
  const attr = (name: string) => [...source.matchAll(new RegExp(String.raw`setAttribute\(\s*"${name}"\s*,\s*([^)]*)\)`, "g"))].map((m) => m[1].trim());
  const sandbox = attr("sandbox");
  if (sandbox.length !== 1 || sandbox[0] !== '"allow-scripts"') out.push(`sandbox is set to ${sandbox.join(", ") || "nothing"}, not "allow-scripts"`);
  if (!attr("allow").includes("NO_DEVICES")) out.push("its devices aren't refused (allow, NO_DEVICES)");
  if (!/\.referrerPolicy\s*=\s*"no-referrer"/.test(source)) out.push('no referrerPolicy = "no-referrer"');
  if (/allow-same-origin|allow-top-navigation|allow-popups|allow-forms/.test(source.replace(/\/\/.*$/gm, ""))) out.push("a sandbox token beyond allow-scripts");
  return out;
}

/** What an <iframe> tag the app draws (JSX as written) must carry: scripts alone in its sandbox (an opaque origin),
 *  no devices, no referrer, and no `src` except the `useSealedFrame` proxy binding (`src={src}`). */
export function frameTagFindings(tag: string): string[] {
  const out: string[] = [];
  const sandbox = /\bsandbox="([^"]*)"/.exec(tag);
  if (!sandbox) out.push("no sandbox");
  else if (sandbox[1].trim() !== "allow-scripts") out.push(`sandbox is "${sandbox[1]}", not "allow-scripts"`);
  if (!/\ballow=\{NO_DEVICES\}/.test(tag)) out.push("its devices aren't refused (allow={NO_DEVICES})");
  if (!/\breferrerPolicy="no-referrer"/.test(tag)) out.push('no referrerPolicy="no-referrer"');
  return [...out, ...frameSrcFindings(tag)];
}

/** An <iframe> in `src/` may set `src` only to `useSealedFrame`'s validated loopback proxy URL (`src={src}`). */
export function frameSrcFindings(tag: string): string[] {
  const srcs = [...tag.matchAll(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|\{([^}]*)\})/g)];
  const bad = srcs.filter((m) => (m[3] ?? "").trim() !== "src");
  return bad.map((m) => `src is ${m[0]}, not src={src}`);
}

/** The sandbox proxy page (`sandbox/sandbox.html`): one inner iframe sealed like the shell's, no inline script, no meta CSP. */
export function proxyHtmlFindings(html: string): string[] {
  const out: string[] = [];
  const iframes = [...html.matchAll(/<iframe\b[^>]*>/gi)].map((m) => m[0]);
  if (iframes.length !== 1) return [`expected 1 iframe, found ${iframes.length}`];
  const tag = iframes[0];
  const sandbox = /\bsandbox="([^"]*)"/i.exec(tag);
  if (!sandbox) out.push("no sandbox");
  else if (sandbox[1].trim() !== "allow-scripts") out.push(`sandbox is "${sandbox[1]}", not "allow-scripts"`);
  if (/allow-same-origin|allow-top-navigation|allow-popups|allow-forms/i.test(tag)) out.push("a sandbox token beyond allow-scripts");
  const allow = /\ballow="([^"]*)"/i.exec(tag);
  if (!allow) out.push("no allow attribute");
  else out.push(...noDevicesFindings(allow[1]));
  if (!/\breferrerpolicy="no-referrer"/i.test(tag)) out.push('no referrerpolicy="no-referrer"');
  if (/\bsrc(?:doc)?\s*=/i.test(tag)) out.push("inner iframe must not start with src or srcdoc");
  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
  if (scripts.length !== 1 || !/\bsrc="\.\/sandbox\.js"/i.test(scripts[0][0]) || scripts[0][1].trim() !== "") {
    out.push('must load only <script src="./sandbox.js"></script>');
  }
  if (/http-equiv=["']Content-Security-Policy["']/i.test(html)) out.push("must not embed a meta CSP");
  return out;
}

/** The sandbox proxy relay (`sandbox/sandbox.js`): no HTML sinks or dynamic iframes, checks parent/inner sources and rejects null parent origin. */
export function sandboxJsFindings(js: string): string[] {
  const out: string[] = [];
  const code = js.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
  if (/\.innerHTML\s*=|\.outerHTML\s*=|insertAdjacentHTML|document\.write(?:ln)?\s*\(|createContextualFragment/.test(code)) out.push("HTML sink in sandbox.js");
  if (/createElement\(\s*["']iframe["']|setAttribute\(\s*["']sandbox["']/.test(code)) out.push("creates or reconfigures iframe sandbox");
  if (/allow-same-origin|allow-top-navigation|allow-popups|allow-forms/.test(code)) out.push("loosened sandbox token in sandbox.js");
  if (!/e\.source\s*!==\s*window\.parent/.test(code)) out.push("missing window.parent source check");
  if (!/e\.source\s*===\s*next\.contentWindow/.test(code)) out.push("missing inner contentWindow source check");
  if (!/e\.origin\s*===\s*["']null["']/.test(code)) out.push("missing opaque parent origin rejection");
  if (!/if\s*\(\s*bound\s*\)\s*return;/.test(code)) out.push("missing single-document bind guard");
  const ackAt = code.indexOf('px: "ack"');
  const srcdocAt = code.indexOf("next.srcdoc = srcdoc");
  if (ackAt === -1 || srcdocAt === -1 || ackAt > srcdocAt) out.push("missing px:ack before srcdoc assignment");
  return out;
}
