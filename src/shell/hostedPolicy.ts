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

/** The app's policy with the sandbox proxy's origin in `frame-src`, and nothing else changed (as lib.rs
 *  `frame_src_allows` does on a device); the policy as it is when there is no such origin. */
export function framing(app: Record<string, string>, sandbox: string | null): Record<string, string> {
  if (!sandbox) return app;
  if (!app["frame-src"]) throw new Error("the app's policy has no frame-src to add PARACHUTE_SANDBOX_ORIGIN to");
  return { ...app, "frame-src": `${app["frame-src"]} ${sandbox}` };
}

/** The built page's policy: `framing`'s, and, when there is a sandbox origin, no inline script (docs/design/
 *  PR4-UNSAFE-INLINE.md slice 1). The dev server sends `framing`'s alone: its page has an inline script (vite.config.ts). */
export function builtPage(app: Record<string, string>, sandbox: string | null): Record<string, string> {
  if (!sandbox) return app;
  const own = Object.entries(framing(app, sandbox)).map(([k, v]) => [k, /^script-src(?:-elem|-attr)?$/.test(k) ? v.split(/\s+/).filter((s) => s.toLowerCase() !== "'unsafe-inline'").join(" ") : v]);
  const page = Object.fromEntries(own) as Record<string, string>;
  // the page's own script comes from 'self': without it there, the build would be a blank page (or default-src would decide)
  if (!page["script-src"]?.split(" ").includes("'self'")) throw new Error("the app's policy has no script-src 'self', the one script source a build with PARACHUTE_SANDBOX_ORIGIN needs");
  return page;
}

export function hostedCsp(app: Record<string, string>, sandbox: string | null = null): string {
  const own = Object.entries(builtPage(app, sandbox)).map(([k, v]) => [k, v.split(/\s+/).filter((s) => s && !SHELL_ONLY.test(s)).join(" ")] as const);
  return [...own, ...Object.entries(HEADER_ONLY).filter(([k]) => !(k in app))].map(([k, v]) => `${k} ${v}`).join("; ");
}

/** dist/hosted.json: what the build asks of a host. `spa`: the addresses that are the app's own screens, which a host
 *  answers with the app's page (index.html); every other address the host doesn't keep for itself gets the page too
 *  (a note's, an applet's). `/vault` is an older way in to Vault that a host keeping vaults at `/vault` takes for
 *  itself: nothing in the app leads there by a page load. `sandbox`, only when the build was told of one: the origin that
 *  must serve the sandbox proxy for this build. */
export function hostedManifest(app: Record<string, string>, sandbox: string | null = null) {
  return { contract: 1, csp: hostedCsp(app, sandbox), ...(sandbox ? { sandbox } : {}), spa: ["/", "/add", "/accept", "/invite", "/vaults/new", "/oauth/callback", "/settings", "/settings/*", "/parts", "/open-link", "/key", "/key/pair", "/connect", "/capture", "/journal", "/v/*"] };
}
