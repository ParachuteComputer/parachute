import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build, defineConfig, type Plugin, type PreviewServer, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import { startSandboxServer, type SandboxServer } from "./scripts/sandbox-server";
import { loopbackPort, parseSandboxOrigin } from "./src/applet/sandboxOrigin";
import { framing, headerOf, hostedManifest, previewCsp, readManifest } from "./src/shell/hostedPolicy";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };
// Which build this is (src/shell/updates.ts): its commit and that commit's time, which only grows along next, so a feed's
// newer build is the one with the later time (and, for the Android APK, the version code, scripts/android-build.sh). From
// PARACHUTE_BUILD_AT / PARACHUTE_BUILD_COMMIT, else git; neither (a tarball) is build 0, which is offered nothing.
function git(...args: string[]) { try { return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return ""; } }
const BUILD = { at: Number(process.env.PARACHUTE_BUILD_AT || git("log", "-1", "--format=%ct")) || 0, commit: process.env.PARACHUTE_BUILD_COMMIT || git("rev-parse", "--short=7", "HEAD") };

// Where the web build's sandbox proxy is (docs/design/APPLET-ORIGIN.md PR 3, docs/HOSTING.md), from
// PARACHUTE_SANDBOX_ORIGIN; unset, there is none and every frame is srcdoc. It goes into the page's code, its policy and
// hosted.json from here alone; a preview never reads it, and goes by the hosted.json of the build it serves. On this machine
// (http://127.0.0.1:<port>) the dev and preview servers serve it too.
function toldOrigin(): string | null {
  const told = process.env.PARACHUTE_SANDBOX_ORIGIN, origin = parseSandboxOrigin(told);
  if (told && !origin) throw new Error(`PARACHUTE_SANDBOX_ORIGIN must be one origin, https://<host> or http://127.0.0.1:<port>, with no path (and not the self-test's own, http://127.0.0.1:59999): ${JSON.stringify(told)}`);
  return origin;
}

// The app's content policy lives in src-tauri/tauri.conf.json (frame-src about: is what stops an applet frame from
// navigating). The dev server sends the same policy, so the browser the tests drive behaves like the app; a preview sends
// the one its build declares. Told of a sandbox origin, a build's has no 'unsafe-inline' for scripts; the dev server's keeps
// it, because @vitejs/plugin-react puts an inline script in its page and nothing is drawn without it.
const csp = JSON.parse(readFileSync(new URL("./src-tauri/tauri.conf.json", import.meta.url), "utf8")).app.security.csp as Record<string, string>;

// What the build asks of a web host that serves it (docs/HOSTING.md): dist/hosted.json, its policy from the same source.
function hosted(sandbox: string | null): Plugin {
  return { name: "parachute-hosted", apply: "build", generateBundle() {
    this.emitFile({ type: "asset", fileName: "hosted.json", source: `${JSON.stringify(hostedManifest(csp, sandbox), null, 2)}\n` });
    // which build this is, for a host's own checks (Cloud's release job reads the version here)
    this.emitFile({ type: "asset", fileName: ".parachute/info", source: `${JSON.stringify({ name: "parachute", version: pkg.version, commit: BUILD.commit })}\n` });
  } };
}

// What the build a preview serves declares: its hosted.json, a file of its own (not a link to one). Opened once, so what is
// checked is what is read; O_NONBLOCK, so a pipe there is refused instead of waited on.
function declared({ root, build }: PreviewServer["config"]) {
  const at = resolve(root, build.outDir, "hosted.json");
  try {
    // The build folder itself is trusted (whoever can replace it can replace the build); the file in it must not be a link.
    // A link is refused before anything is opened (on Windows, opening one can reach a network share). O_NOFOLLOW isn't on
    // Windows, so the opened file is also matched to that lstat, in case the name was swapped in between.
    const before = lstatSync(at);
    if (before.isSymbolicLink()) throw Object.assign(new Error("it is a link"), { code: "ELOOP" });
    const fd = openSync(at, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      const st = fstatSync(fd);
      if (!st.isFile()) throw new Error("it isn't a regular file");
      if (st.ino !== before.ino || st.dev !== before.dev) throw Object.assign(new Error("it is a link"), { code: "ELOOP" });
      return readManifest(readFileSync(fd, "utf8"));
    } finally { closeSync(fd); }
  } catch (e) { throw new Error(`No build to preview: ${at} can't be used (${(e as NodeJS.ErrnoException).code === "ELOOP" ? "it is a link" : (e as Error).message}). Run npm run build first.`, { cause: e }); }
}

// The sandbox proxy beside the dev and preview servers, when its origin is on this machine. It starts once the app's
// server listens (a restarted dev server opens before the old one closes) and lets only that server's page frame it; the
// app answers nothing until it is up. A port already taken stops the server, as the app's own does (strictPort).
function sandboxPort(sandbox: string | null): Plugin {
  const beside = ({ httpServer: app, middlewares }: Pick<ViteDevServer | PreviewServer, "httpServer" | "middlewares">, origin: string | null) => {
    const port = loopbackPort(origin);
    if (!app || port === null) return;
    let proxy: Promise<SandboxServer> | null = null;
    app.once("listening", () => {
      const at = (app.address() as { port: number }).port;
      proxy = startSandboxServer(port, () => [`http://localhost:${at}`, `http://127.0.0.1:${at}`]);
      proxy.catch((e: Error) => { console.error(`The sandbox proxy can't start on ${origin}: ${e.message}`); process.exit(1); });
    });
    middlewares.use((_req, _res, next) => { if (proxy) proxy.then(() => next(), next); else next(); });
    app.once("close", () => { proxy?.then((p) => p.close(), () => {}); });
  };
  return { name: "parachute-sandbox", configureServer: (s) => beside(s, sandbox), configurePreviewServer: (s) => {
    // read once: the policy and the proxy are one build's. A build made under a running preview needs the preview started again
    const build = declared(s.config), policy = previewCsp(build.csp);
    s.middlewares.use((_req, res, next) => { res.setHeader("Content-Security-Policy", policy); next(); });
    beside(s, build.sandbox);
  } };
}

// The note renderer lives in this repo (packages/surface-render, copied from parachute-surface; AUDIT.md), under its
// published name, so its imports read the same. Every build below (the app, the frame, the kits) resolves it here.
const sr = (p: string) => fileURLToPath(new URL(`./packages/surface-render/${p}`, import.meta.url));
const alias = [
  { find: /^@openparachute\/surface-render\/(styles\.css|rich-notes-kit\.css)$/, replacement: sr("$1") },
  { find: /^@openparachute\/surface-render\/(\w+)$/, replacement: sr("src/$1/index.ts") },
  { find: /^@openparachute\/surface-render$/, replacement: sr("src/index.ts") },
];

// Code the app puts inside sealed frames, each bundled once to an IIFE string (src/applet/kits): surface-client's
// VaultClient (from the Uni app's vite.config.ts), and React for applets written as TSX/JSX modules.
// The kit's own sheets (base.css, parts.css) are not in these: every frame has them in its head (src/kit/frameCss.ts).
const KIT_SHEET = /[\\/]src[\\/]kit[\\/](?:base|parts)\.css$/;
const noKitSheets: Plugin = {
  name: "no-kit-sheets",
  enforce: "pre",
  async resolveId(source, importer) {
    if (!importer || !source.endsWith(".css")) return null;
    const r = await this.resolve(source, importer, { skipSelf: true });
    return r && KIT_SHEET.test(r.id) ? "\0no-kit-sheet.css" : null;
  },
  load: (id) => (id === "\0no-kit-sheet.css" ? "" : null),
};
/** A frame's code is React's production build, and its JSX must be too: without this, a build inside the dev server takes the
 *  server's NODE_ENV and calls `jsxDEV`, which that React doesn't have. */
const productionJsx = { jsxDev: false };
function iifeKit(id: string, entry: string, name: string): Plugin {
  return {
    name: id,
    resolveId: (source) => (source === id ? `\0${id}` : null),
    async load(resolved) {
      if (resolved !== `\0${id}`) return null;
      const out = await build({
        configFile: false, logLevel: "silent", resolve: { alias }, esbuild: productionJsx,
        define: { "process.env.NODE_ENV": JSON.stringify("production") },
        plugins: [noKitSheets, react()],
        build: { write: false, minify: true, cssCodeSplit: false, lib: { entry: new URL(entry, import.meta.url).pathname, formats: ["iife"], name } },
      });
      const result = Array.isArray(out) ? out[0] : out;
      const files = "output" in result ? result.output : [];
      const code = files.flatMap((f) => (f.type === "chunk" ? [f.code] : []))[0] ?? "";
      // the note renderer's styles go in with the script (the frame's CSP allows inline styles, and loads nothing), at the
      // end of the head: they share the parts' layer with the kit's sheet and come after it there, as they did when the
      // parts' sheet was bundled with them (ahead of them)
      const css = files.filter((f) => f.type === "asset" && f.fileName.endsWith(".css")).map((f) => (f.type === "asset" ? String(f.source) : "")).join("\n");
      const withCss = css ? `(function(){var s=document.createElement("style");s.setAttribute("data-parachute-parts","");s.textContent=${JSON.stringify(css)};document.head.appendChild(s)})();\n${code}` : code;
      return `export default ${JSON.stringify(withCss)};`;
    },
  };
}

// The frame (src/frame): its own bundle, one script and its styles, which the shell runs in a sealed frame.
function frameKit(): Plugin {
  const id = "virtual:frame-kit";
  return {
    name: id,
    resolveId: (source) => (source === id ? `\0${id}` : null),
    async load(resolved) {
      if (resolved !== `\0${id}`) return null;
      const out = await build({
        configFile: false, logLevel: "silent", plugins: [react()], resolve: { alias }, esbuild: productionJsx,
        define: { "process.env.NODE_ENV": JSON.stringify("production") },
        build: { write: false, minify: true, cssCodeSplit: false, lib: { entry: new URL("./src/frame/entry.tsx", import.meta.url).pathname, formats: ["iife"], name: "__ParachuteFrame" } },
      });
      const result = Array.isArray(out) ? out[0] : out;
      const files = "output" in result ? result.output : [];
      const js = files.flatMap((f) => (f.type === "chunk" ? [f.code] : []))[0] ?? "";
      const css = files.filter((f) => f.type === "asset" && f.fileName.endsWith(".css")).map((f) => (f.type === "asset" ? String(f.source) : "")).join("\n");
      return `export default ${JSON.stringify({ js, css })};`;
    },
  };
}

/** The app's config, its web build told of `sandbox` or of none (the bench and the applet host take their kits from it). */
export const appConfig = (sandbox: string | null) => defineConfig({
  plugins: [react(), iifeKit("virtual:vault-client-kit", "./src/applet/kits/vaultClientEntry.ts", "__UniVC"), iifeKit("virtual:react-kit", "./src/applet/kits/reactEntry.ts", "__ParachuteReact"), iifeKit("virtual:react-note-kit", "./src/applet/kits/reactNoteEntry.ts", "__ParachuteReactNote"), iifeKit("virtual:yaml-kit", "./src/applet/kits/yamlEntry.ts", "__ParachuteYamlKit"), frameKit(), hosted(sandbox), sandboxPort(sandbox)],
  resolve: { alias },
  define: { __APP_VERSION__: JSON.stringify(pkg.version), __BUILD__: JSON.stringify(BUILD), __SANDBOX_ORIGIN__: JSON.stringify(sandbox) },
  clearScreen: false,
  server: { port: 1420, strictPort: true, headers: { "Content-Security-Policy": headerOf(framing(csp, sandbox)) } },
  preview: { headers: {} }, // (unset, a preview would send the dev server's, over its build's)
  build: { target: "es2022" },
  test: { environment: "jsdom", include: ["src/**/*.test.{ts,tsx}", "packages/applet-kit/src/**/*.test.{ts,tsx}", "packages/applet-host/src/**/*.test.{ts,tsx}"], setupFiles: ["src/test-setup.ts"], globals: false,
    // Parachute's own folder applets' CSS, read as text into the app (src/applet/officialFiles.ts `?raw`): as written, not emptied
    css: { include: [/[\\/]applets[\\/][^\\/]+[\\/][^\\/]+\.css(?:\?|$)/] } },
});

export default defineConfig(({ isPreview }) => appConfig(isPreview ? null : toldOrigin()));
