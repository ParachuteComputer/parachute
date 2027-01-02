// What a web host must send with the app's page when it serves the web build (docs/HOSTING.md): the content policy.
// It is the app's own policy (src-tauri/tauri.conf.json, which the phone and computer builds run under) without the
// sources only the shell has (its IPC, this machine's loopback), plus what only a response header can say. Applets run
// in srcdoc frames that inherit the page's policy and then narrow it (shell/frameDoc.ts), so `script-src` must keep
// 'unsafe-inline' and `frame-src about:` is what stops a frame from being sent anywhere. A build told of a sandbox origin
// (PARACHUTE_SANDBOX_ORIGIN) may frame that one origin too, where all its frames then run (proxyOnly,
// applet/sandboxTransport.ts), so its page runs no inline script. The build writes it into dist/hosted.json, so a host
// takes the policy from the build it serves instead of keeping a copy. Pure.
import { parseSandboxOrigin } from "../applet/sandboxOrigin";

/** Sources that mean something only inside the shell. */
const SHELL_ONLY = /^(?:tauri:|ipc:|http:\/\/ipc\.localhost|(?:http|ws):\/\/(?:localhost|127\.0\.0\.1):\*)$/;
/** Directives the app's own policy (src-tauri/tauri.conf.json) sets; hostedPolicy.test.ts holds this to that file. */
const APP_DIRECTIVES = ["default-src", "connect-src", "img-src", "media-src", "style-src", "script-src", "font-src", "frame-src"] as const;
/** What a header adds: no page may frame the app, no base or form may point elsewhere, no plugins. */
const HEADER_ONLY: Record<string, string> = { "frame-ancestors": "'none'", "base-uri": "'self'", "form-action": "'self'", "object-src": "'none'" };
/** Every directive the built page's policy must carry, non-empty. */
const REQUIRED_DIRECTIVES = [...APP_DIRECTIVES, ...Object.keys(HEADER_ONLY)];
/** The app's own `frame-src` (src-tauri/tauri.conf.json): srcdoc frames only; hostedPolicy.test.ts holds this to that file. */
const SRCDOC_FRAME_SRC = "about:";

type Policy = Record<string, string>;

/** The policy these directives make, or an error: the one place their form is checked, for the app's own (tauri.conf.json)
 *  and for what a build declares. A name is lower-case letters and dashes, given once; a value is printable ASCII with no `;`
 *  or `,`, so none can end its directive or the policy. */
function policyOf(directives: [string, string][]): Policy {
  const policy: Policy = {};
  for (const [name, value] of directives) {
    if (!/^[a-z-]+$/.test(name)) throw new Error(`the policy has a directive named ${JSON.stringify(name)}`);
    if (Object.hasOwn(policy, name)) throw new Error(`the policy has ${name} twice`);
    if (typeof value !== "string" || !/^[ -~]*$/.test(value) || /[;,]/.test(value)) throw new Error(`the policy's ${name} can't be ${JSON.stringify(value)}`);
    policy[name] = value;
  }
  return policy;
}
const sources = (value = "") => value.split(" ").filter(Boolean);
/** A source counts in any case, as a browser reads it. */
const has = (value: string | undefined, source: string) => sources(value).some((s) => s.toLowerCase() === source);

/** `policy` if a built page can go by it, or an error: its own script runs, every directive the app's own policy sets is
 *  present and non-empty, and its frames run either as srcdoc (which needs inline script in the page too) or on the sandbox
 *  origin (and then the page runs none), with `frame-src` equal to what `framing()` produces for that build. So `script-src`
 *  is one of two values and nothing else: a nonce, a hash or 'strict-dynamic' would switch those sources off, and a host's
 *  address would add to them. Only `script-src` says so: -elem or -attr would decide instead of it. */
function forPage(policy: Policy, sandbox: string | null): Policy {
  const instead = ["script-src-elem", "script-src-attr"].find((k) => k in policy);
  if (instead) throw new Error(`the policy has ${instead}, which would decide instead of script-src`);
  const needed = sandbox ? "'self'" : "'self' 'unsafe-inline'", script = sources(policy["script-src"]).join(" ");
  if (script.toLowerCase() !== needed) throw new Error(`the policy's script-src must be ${needed} when frames run ${sandbox ? `on ${sandbox}` : "as srcdoc"}, not ${JSON.stringify(script)}`);
  const missing = REQUIRED_DIRECTIVES.find((k) => !sources(policy[k]).length);
  if (missing) throw new Error(`the policy has no ${missing}`);
  const expectedFrame = framing({ "frame-src": SRCDOC_FRAME_SRC }, sandbox)["frame-src"];
  const frame = sources(policy["frame-src"]).join(" ");
  if (frame !== expectedFrame) throw new Error(`the policy's frame-src must be ${expectedFrame} when frames run ${sandbox ? `on ${sandbox}` : "as srcdoc"}, not ${JSON.stringify(frame)}`);
  return policy;
}

/** The policy as the header says it. */
export const headerOf = (policy: Policy) => Object.entries(policy).map(([k, v]) => `${k} ${v}`).join("; ");

/** The app's policy with the sandbox proxy's origin in `frame-src`, and nothing else changed (as lib.rs
 *  `frame_src_allows` does on a device); the policy as it is when there is no such origin. The dev server sends this one:
 *  its page has an inline script (vite.config.ts). */
export function framing(app: Policy, sandbox: string | null): Policy {
  const own = policyOf(Object.entries(app));
  if (sandbox === null) return own;
  if (!parseSandboxOrigin(sandbox)) throw new Error(`the policy can't frame ${JSON.stringify(sandbox)}: it isn't an origin frames can run on`);
  if (!own["frame-src"]) throw new Error("the app's policy has no frame-src to add PARACHUTE_SANDBOX_ORIGIN to");
  return { ...own, "frame-src": `${own["frame-src"]} ${sandbox}` };
}

/** The built page's policy: `framing`'s without the shell's sources, and, when there is a sandbox origin, no inline script
 *  (docs/design/PR4-UNSAFE-INLINE.md slice 1). */
export function hostedCsp(app: Policy, sandbox: string | null = null): string {
  const page = Object.fromEntries(Object.entries(framing(app, sandbox)).map(([k, v]) => [k, sources(v)
    .filter((s) => !SHELL_ONLY.test(s) && !(sandbox && k === "script-src" && has(s, "'unsafe-inline'"))).join(" ")]));
  return headerOf(forPage({ ...page, ...HEADER_ONLY, ...page }, sandbox));
}

/** What a build's hosted.json declares, for who serves that build (`vite preview`), or an error when it isn't a policy its page
 *  can go by. */
export function readManifest(text: string): { csp: string; sandbox: string | null } {
  const { csp, sandbox = null } = (JSON.parse(text) ?? {}) as { csp?: unknown; sandbox?: unknown };
  if (typeof csp !== "string" || !csp.trim()) throw new Error("it declares no policy");
  if (sandbox !== null && !parseSandboxOrigin(sandbox)) throw new Error(`what its frames run on isn't an origin: ${JSON.stringify(sandbox)}`);
  const policy = policyOf(csp.split(";").map((d) => d.trim()).filter(Boolean).map((d) => { const [name = "", ...value] = d.split(" "); return [name, value.join(" ")]; }));
  return { csp: headerOf(forPage(policy, sandbox as string | null)), sandbox: sandbox as string | null };
}

/** What `vite preview` sends with a build: the policy its hosted.json declares, and, since a preview is used with a hub on
 *  this machine, that the page may also reach this machine. */
export function previewCsp(declared: string): string {
  return declared.split("; ").map((d) => (d.startsWith("connect-src ") ? `${d} http://localhost:* http://127.0.0.1:* ws://localhost:* ws://127.0.0.1:*` : d)).join("; ");
}

/** dist/hosted.json: what the build asks of a host. `spa`: the addresses that are the app's own screens, which a host
 *  answers with the app's page (index.html); every other address the host doesn't keep for itself gets the page too
 *  (a note's, an applet's). `/vault` is an older way in to Vault that a host keeping vaults at `/vault` takes for
 *  itself: nothing in the app leads there by a page load. `sandbox`, only when the build was told of one: the origin that
 *  must serve the sandbox proxy for this build. */
export function hostedManifest(app: Policy, sandbox: string | null = null) {
  return { contract: 1, csp: hostedCsp(app, sandbox), ...(sandbox ? { sandbox } : {}), spa: ["/", "/add", "/accept", "/invite", "/vaults/new", "/oauth/callback", "/settings", "/settings/*", "/parts", "/open-link", "/key", "/key/pair", "/connect", "/capture", "/journal", "/v/*"] };
}
