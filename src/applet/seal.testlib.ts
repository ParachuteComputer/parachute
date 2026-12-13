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
export function frameCspFindings(csp: string): string[] {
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
  for (const n of ["img-src", "media-src"]) only(n, ["data:", "blob:"]);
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
 *  no devices, no referrer. */
export function frameTagFindings(tag: string): string[] {
  const out: string[] = [];
  const sandbox = /\bsandbox="([^"]*)"/.exec(tag);
  if (!sandbox) out.push("no sandbox");
  else if (sandbox[1].trim() !== "allow-scripts") out.push(`sandbox is "${sandbox[1]}", not "allow-scripts"`);
  if (!/\ballow=\{NO_DEVICES\}/.test(tag)) out.push("its devices aren't refused (allow={NO_DEVICES})");
  if (!/\breferrerPolicy="no-referrer"/.test(tag)) out.push('no referrerPolicy="no-referrer"');
  return out;
}
