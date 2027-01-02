// What a web host must send with the app's page when it serves the web build (docs/HOSTING.md): the content policy.
// It is the app's own policy (src-tauri/tauri.conf.json, which the phone and computer builds run under) without the
// sources only the shell has (its IPC, this machine's loopback), plus what only a response header can say. Applets run
// in srcdoc frames that inherit the page's policy and then narrow it (shell/frameDoc.ts), so `script-src` must keep
// 'unsafe-inline' and `frame-src about:` is what stops a frame from being sent anywhere. A build told of a sandbox origin
// (PARACHUTE_SANDBOX_ORIGIN) may frame that one origin too, where all its frames then run (proxyOnly,
// applet/sandboxTransport.ts), so its page runs no inline script. The build writes it into dist/hosted.json, so a host
// takes the policy from the build it serves instead of keeping a copy. Pure.

/** Sources that mean something only inside the shell. */
const SHELL_ONLY = /^(?:tauri:|ipc:|http:\/\/ipc\.localhost|(?:http|ws):\/\/(?:localhost|127\.0\.0\.1):\*)$/;
/** What a header adds: no page may frame the app, no base or form may point elsewhere, no plugins. */
const HEADER_ONLY: Record<string, string> = { "frame-ancestors": "'none'", "base-uri": "'self'", "form-action": "'self'", "object-src": "'none'" };

/** The policy with its directive names in lower case. A browser reads them in any case and takes the first of two alike, so
 *  two alike stop the build. */
function named(app: Record<string, string>): Record<string, string> {
  const own = Object.entries(app).map(([k, v]) => [k.toLowerCase(), v] as const), names = own.map(([k]) => k);
  const twice = names.find((k, i) => names.indexOf(k) !== i);
  if (twice) throw new Error(`the app's policy has ${twice} twice`);
  return Object.fromEntries(own);
}

/** The app's policy with the sandbox proxy's origin in `frame-src`, and nothing else changed (as lib.rs
 *  `frame_src_allows` does on a device); the policy as it is when there is no such origin. The dev server sends this one:
 *  its page has an inline script (vite.config.ts). */
export function framing(app: Record<string, string>, sandbox: string | null): Record<string, string> {
  const own = named(app);
  if (!sandbox) return own;
  if (!own["frame-src"]) throw new Error("the app's policy has no frame-src to add PARACHUTE_SANDBOX_ORIGIN to");
  return { ...own, "frame-src": `${own["frame-src"]} ${sandbox}` };
}

/** The built page's policy: `framing`'s without the shell's sources, and, when there is a sandbox origin, no inline script
 *  (docs/design/PR4-UNSAFE-INLINE.md slice 1). */
export function hostedCsp(app: Record<string, string>, sandbox: string | null = null): string {
  const script = /^script-src(?:-elem|-attr)?$/;
  const page = Object.fromEntries(Object.entries(framing(app, sandbox)).map(([k, v]) => [k, v.split(/\s+/)
    .filter((s) => s && !SHELL_ONLY.test(s) && !(sandbox && script.test(k) && s.toLowerCase() === "'unsafe-inline'")).join(" ")]));
  if (sandbox) {
    const empty = Object.keys(page).find((k) => script.test(k) && !page[k]);
    if (empty) throw new Error(`the app's policy leaves ${empty} empty in a build with PARACHUTE_SANDBOX_ORIGIN`);
    // the page's own script comes from 'self': without it the build would be a blank page. script-src-elem, when there is
    // one, decides instead of script-src; with no script-src, default-src would
    for (const k of ["script-src", ...("script-src-elem" in page ? ["script-src-elem"] : [])])
      if (!page[k]?.split(" ").includes("'self'")) throw new Error(`the app's policy has no ${k} 'self', which the page's own script needs in a build with PARACHUTE_SANDBOX_ORIGIN`);
  }
  return [...Object.entries(page), ...Object.entries(HEADER_ONLY).filter(([k]) => !(k in page))].map(([k, v]) => `${k} ${v}`).join("; ");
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
export function hostedManifest(app: Record<string, string>, sandbox: string | null = null) {
  return { contract: 1, csp: hostedCsp(app, sandbox), ...(sandbox ? { sandbox } : {}), spa: ["/", "/add", "/accept", "/invite", "/vaults/new", "/oauth/callback", "/settings", "/settings/*", "/parts", "/open-link", "/key", "/key/pair", "/connect", "/capture", "/journal", "/v/*"] };
}
