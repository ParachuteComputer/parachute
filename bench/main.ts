// The applet bench (docs/BENCH.md): one applet, in the app's sealed frame, on a vault in memory, in one look.
//   bench/?applet=<starter|capture|vault|parts|fixture:<name>|custom>&theme=<light|dark|daylight>&state=<empty|sample|refused>[&webview=old][&sheet=<example|hostile>]
//   bench/?sheets=<corpus|cascade>[&still=1]   the theme's stylesheet judged by Chromium itself (bench/sheets.ts)
// It runs the applet as the app's applet screen does (views/AppletScreen.tsx) and as the MCP view does
// (packages/applet-host/src/main.ts): the record read by readApplet, the code compiled by transpile, the page built by
// modulePage, the frame `sandbox="allow-scripts"` with no devices and no referrer under the frame's own content policy
// (srcdoc.ts), and its only door the contract session, routed to the app's own modules. The vault behind them is
// bench/inMemoryVault.ts, reached through the app's own client chain (vault/client.ts), so no hub and no sign-in.
// `webview=old` serves the kit's sheets as a WebView older than Chromium 108 reads them (the Daylight DC-1,
// e2e/oldwebview.ts). What it sees is in `window.__BENCH__` (BenchStatus), for the matrix and the agent CLI.
import vaultClientSource from "virtual:vault-client-kit";
import { buildKitSource } from "../src/applet/kits";
import { buildSrcdoc, NO_DEVICES } from "../src/applet/srcdoc";
import { modulePage, transpile } from "../src/applet/code";
import { kitFor } from "../src/applet/kits/kitFor";
import { resolvedOf, type AppletEntry } from "../src/applet/discovery";
import { checkAppletRecord } from "../src/applet/check";
import { fileModule } from "../src/applet/imports";
import { createRouter } from "../src/applet/router";
import { createSession, type Session } from "../src/applet/session";
import { createVaultModule } from "../src/applet/modules/vault";
import { createVaultsModule } from "../src/applet/modules/vaults";
import { createAppModule } from "../src/applet/modules/app";
import { createThemeModule } from "../src/applet/modules/theme";
import { createSavedModule } from "../src/applet/modules/saved";
import { createStorageModule } from "../src/applet/modules/storage";
import { createSignalsModule } from "../src/applet/modules/signals";
import { createVoiceModule } from "../src/applet/modules/voice";
import { createBackModule } from "../src/applet/modules/back";
import { createEditingModule } from "../src/applet/modules/editing";
import { ContractError, ERROR_CODES } from "../src/applet/contract";
import { appDeps } from "../src/shell/appDeps";
import { vaultsDeps } from "../src/shell/vaultsDeps";
import { vaultDeps } from "../src/applet/vaultDeps";
import { clientFor } from "../src/vault/client";
import { saveVault } from "../src/vault/store";
import { DEFAULT_THEME, cssOf, onScreen, tokensOf, type Tokens } from "../src/theme/theme";
import { frameHead } from "../src/kit/frameCss";
import { checkSheet, sha256Hex } from "../src/theme/sheet";
import { chooseSheet } from "../src/theme/sheetChoice";
import { BENCH_SHEETS, cascade, corpus, type CascadeReport, type CorpusRow } from "./sheets";
import { asOldWebView } from "../e2e/oldwebview";
import { benchApplet, type BenchApplet } from "./applets";
import { inMemoryVault, STATES, type BenchState } from "./inMemoryVault";
import { PROBE_JS, type ProbeReport } from "./probe";

export const THEMES = ["light", "dark", "daylight"] as const;
export type BenchTheme = (typeof THEMES)[number];

/** What the bench saw, in `window.__BENCH__`: `ready` once there is something to judge (the frame settled, or the applet
 *  couldn't be built at all). */
export type BenchStatus = {
  applet: string; theme: BenchTheme; state: BenchState; webview: "current" | "old";
  ready: boolean; mounted: boolean;
  /** Anything that went wrong: the record or code refused, a compile error, an uncaught error, the kit's "This applet
   *  stopped", the frame leaving its document. */
  errors: string[];
  /** What a content policy refused: the frame's own (a fetch, an image from the web) and the page's (a navigation). */
  cspViolations: string[];
  /** console.error inside the frame: reported, not judged (an applet may log a refusal it shows the person). */
  consoleErrors: string[];
  /** Calls the in-memory vault had no route for (a 404 the applet may have meant to reach): reported, not judged. */
  misses: string[];
  horizontalOverflow: boolean; scrollWidth: number; clientWidth: number;
  bodyHeight: number; viewportHeight: number;
  /** Blank band under the frame in the bench's page (px; reported, not judged: the bench's page always fills the
   *  screen, the app's own screen is safearea.spec.ts's), and under the lowest bar pinned to the frame's own foot. */
  frameGap: number; pinnedGap: number;
  hasVisibleContent: boolean;
  /** `sheet=`: the person's stylesheet kept on this device, and whether the frame got it (never in Daylight). */
  sheet?: { name: string; sent: boolean; rules: number; cut: number };
  /** `sheets=`: what Chromium made of the check's output. */
  corpus?: CorpusRow[];
  cascade?: CascadeReport;
  /** The rubric's checks, as the probe read them once the frame settled (probe.ts): whether the pointer is coarse (a
   *  touch screen, where `targets` is judged), each text's contrast, each control's hit box, and what is still moving
   *  (judged in a still look). */
  coarse: boolean;
  contrast: ProbeReport["contrast"];
  targets: ProbeReport["targets"];
  animations: ProbeReport["animations"];
};

const ORIGIN = "https://bench.invalid";
const VAULT = "bench";
const params = new URLSearchParams(location.search);
const which = params.get("applet") ?? "starter";
const theme = (THEMES as readonly string[]).includes(params.get("theme") ?? "") ? params.get("theme") as BenchTheme : "light";
const state = (STATES as readonly string[]).includes(params.get("state") ?? "") ? params.get("state") as BenchState : "sample";
const old = params.get("webview") === "old";

const status: BenchStatus = { applet: which, theme, state, webview: old ? "old" : "current", ready: false, mounted: false, errors: [], cspViolations: [], consoleErrors: [], misses: [],
  horizontalOverflow: false, scrollWidth: 0, clientWidth: 0, bodyHeight: 0, viewportHeight: 0, frameGap: 0, pinnedGap: 0, hasVisibleContent: false,
  coarse: false, contrast: { checked: 0, total: 0, failing: [] }, targets: { checked: 0, total: 0, small: [] }, animations: { total: 0, running: [] } };
(window as { __BENCH__?: BenchStatus }).__BENCH__ = status;

const root = document.getElementById("root")!;
const say = (words: string) => root.replaceChildren(Object.assign(document.createElement("p"), { className: "say", textContent: words }));
const fail = (why: string) => { status.errors.push(why); status.ready = true; say(why); };

/** The look: Paper light, Paper dark, or Daylight (black on white, still), as the app derives each (theme.ts). */
const tokens: Tokens = theme === "daylight" ? tokensOf(onScreen(DEFAULT_THEME, "daylight"), false) : tokensOf({ ...DEFAULT_THEME, scheme: theme }, theme === "dark");
document.documentElement.style.background = tokens.bg;
document.documentElement.style.colorScheme = theme === "dark" ? "dark" : "light";

// the vault: the app's client chain, its network this vault in memory
const mem = inMemoryVault(state, ORIGIN, VAULT);
const realFetch = window.fetch.bind(window);
window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  return url.startsWith(`${ORIGIN}/`) ? mem.fetch(input, init) : realFetch(input, init);
}) as typeof fetch;
// the vault's live query (vault.watch) is a socket: one to the vault in memory stays connecting, quietly (no network)
const RealSocket = window.WebSocket;
window.WebSocket = new Proxy(RealSocket, { construct(target, args: [string | URL, (string | string[])?]) {
  if (String(args[0]).startsWith(`wss://${new URL(ORIGIN).host}/`)) return Object.assign(new EventTarget(), { readyState: 0, url: String(args[0]), protocol: "", extensions: "", bufferedAmount: 0, binaryType: "blob", send() {}, close() {}, onopen: null, onclose: null, onerror: null, onmessage: null });
  return new target(...(args as [string]));
} });
try { localStorage.clear(); } catch { /* a private window: the chain keeps this run's state in memory */ }
const rec = saveVault({ issuer: ORIGIN, vault: VAULT, tokenEndpoint: `${ORIGIN}/oauth/token`, clientId: "bench", accessToken: "bench", refreshToken: "bench", scope: `vault:${VAULT}:write`, addedAt: "2026-12-13T00:00:00.000Z" });

// the person's stylesheet, kept on this device as the app keeps one (theme/sheetChoice.ts): sent but in Daylight
const sheetName = params.get("sheet");
const sheetSource = sheetName ? BENCH_SHEETS[sheetName] ?? "" : "";
const sheetCss = (() => {
  if (!sheetName) return undefined;
  const hash = sha256Hex(sheetSource);
  const run = chooseSheet({ home: VAULT, noteHash: hash, here: { kept: { vault: VAULT, hash, raw: {}, source: sheetSource } }, preview: null, builtIn: false, daylight: tokens.daylight === "true" }).run;
  const checked = checkSheet(sheetSource);
  status.sheet = { name: sheetName, sent: !!run && checked.ok, rules: checked.ok ? checked.rules : 0, cut: checked.ok ? checked.cut : 0 };
  return run && checked.ok ? checked.css : "";
})();

/** The kit's sheets as the frame gets them; as an older WebView reads them with `webview=old`. */
const head = (): string => {
  const h = frameHead(cssOf(tokens), sheetCss === undefined ? {} : { sheet: sheetCss });
  return old ? h.replace(/<style>([\s\S]*?)<\/style>/g, (_m, css: string) => `<style>${asOldWebView(css)}</style>`) : h;
};

/** The page that runs in the frame: its module with React and the kit, and each of its own files compiled on its own
 *  (a CSS file as a module that adds its sheet), as the app's applet screen builds it. */
async function pageOf(a: BenchApplet, name: string): Promise<{ ok: true; html: string } | { ok: false; why: string }> {
  // its own CSS too, as the old WebView reads it with webview=old
  const files = (a.files ?? []).map((f) => ({ id: f.extension === "css" ? `./${f.name}.css` : `./${f.name}`, kind: f.extension === "jsx" ? "jsx" as const : "tsx" as const,
    source: fileModule(f.extension === "css", f.extension === "css" && old ? asOldWebView(f.body) : f.body) }));
  const [out, ...parts] = await Promise.all([transpile(a.body, a.extension), ...files.map((f) => transpile(f.source, f.kind))]);
  if (!out.ok) return { ok: false, why: `${name} couldn't be read: ${out.error}` };
  const bad = parts.findIndex((c) => !c.ok);
  if (bad >= 0) return { ok: false, why: `${name} couldn't be read: «${files[bad].id}»: ${(parts[bad] as { error: string }).error}` };
  return { ok: true, html: modulePage(out.js, kitFor(a.body, ...files.map((f) => f.source)), files.map((f, k) => ({ id: f.id, js: (parts[k] as { js: string }).js })), name) };
}

const notHere = () => new ContractError(ERROR_CODES.failed, "not on the bench");

function routerFor(entry: AppletEntry, emit: (event: string, data: unknown) => void, frame: () => HTMLIFrameElement | null) {
  const saved: Record<string, unknown> = {};
  let stored: Record<string, unknown> = {};
  const subject = `${rec.key}:bench`;
  return createRouter([
    createVaultModule(vaultDeps(clientFor(rec)), { opens: entry.opens, name: rec.vault, vaultKey: rec.key, emit }),
    ...(entry.app.includes("vaults") || entry.app.includes("sharing") ? [createVaultsModule(entry.app, vaultsDeps({ confirm: async () => "no", emit, back: () => "/", applet: subject, appletName: entry.manifest.name, given: (k) => k === rec.key, here: rec.key, lists: { tapped: () => false } }))] : []),
    createThemeModule({ theme: () => tokens }),
    createAppModule(entry.app, appDeps(() => {}, frame, { pick: () => Promise.reject(notHere()) }, () => rec, entry.manifest.allow.filter((r) => r.verbs.includes("read")).map((r) => r.path), (k) => k === rec.key)),
    // no microphone on the bench: the recorder refuses, and the long recorder holds no recordings on this device
    createVoiceModule(!!entry.manifest.reach?.includes("voice"), { record: () => Promise.reject(notHere()), long: {
      start: () => Promise.reject(notHere()), pause: async () => null, resume: async () => null, stop: async () => null, now: async () => null,
      recordings: async () => [], part: () => Promise.reject(notHere()), rename: () => Promise.reject(notHere()), remove: () => Promise.reject(notHere()) } }),
    createStorageModule(entry.app.includes("storage"), { read: () => ({ ...stored }), write: (all) => { stored = { ...all }; } }),
    createSavedModule({ all: async () => ({ ...saved }), put: async (entries) => { Object.assign(saved, entries); return "ok"; } }),
    createSignalsModule({ set: () => true }),
    createBackModule(() => {}),
    createEditingModule(() => {}),
  ]);
}

function judge(r: ProbeReport, frame: HTMLIFrameElement) {
  const own = (list: string[], add: string[]) => { for (const x of add) if (!list.includes(x)) list.push(x); };
  own(status.errors, r.errors);
  if (r.failure) own(status.errors, [`the kit stopped it: ${r.failure}`]);
  own(status.cspViolations, r.cspViolations);
  own(status.consoleErrors, r.consoleErrors);
  status.mounted = r.mounted;
  status.scrollWidth = r.scrollWidth; status.clientWidth = r.clientWidth;
  status.horizontalOverflow = r.scrollWidth > r.clientWidth + 1;
  status.bodyHeight = r.bodyHeight; status.viewportHeight = r.viewportHeight;
  status.pinnedGap = r.pinnedGap;
  status.frameGap = Math.round(window.innerHeight - frame.getBoundingClientRect().bottom);
  status.hasVisibleContent = r.mounted && !r.failure && (r.textLength > 0 || r.media > 0);
  status.misses = [...mem.misses];
  status.coarse = r.coarse;
  status.contrast = r.contrast; status.targets = r.targets; status.animations = r.animations;
  if (r.settled) status.ready = true;
}

async function main() {
  const sheets = params.get("sheets");
  if (sheets === "corpus") { status.corpus = corpus(); status.mounted = true; status.ready = true; say(`${status.corpus.length} sheets read.`); return; }
  if (sheets === "cascade") { status.cascade = await cascade(params.get("still") === "1"); status.mounted = true; status.ready = true; return; }
  const a = benchApplet(which);
  if (!a) { fail(which === "custom" ? "No applet was handed in (window.__BENCH_APPLET__)." : `No applet "${which}" on the bench.`); return; }
  // the record as the app reads it, and the code's own checks (its imports, its default export): what would stop it
  const checked = await checkAppletRecord({ path: a.path, extension: a.extension, types: a.types, tags: a.tags, fields: a.fields, body: a.body, ...(a.files ? { files: a.files } : {}) });
  const entry = checked.entry;
  if (!entry) { fail(checked.errors.join("; ") || "the record isn't an applet"); return; }
  const name = entry.manifest.name;
  const page = await pageOf(a, name);
  if (!page.ok) { fail(page.why); return; }
  for (const e of checked.errors) status.errors.push(`check: ${e}`);

  const frame = document.createElement("iframe");
  frame.title = name;
  frame.className = "applet";
  // the app's seal: scripts only, an opaque origin, no devices, no referrer (frame.tsx AppletFrame)
  frame.setAttribute("sandbox", "allow-scripts");
  frame.setAttribute("allow", NO_DEVICES);
  frame.referrerPolicy = "no-referrer";
  let session: Session | null = null;
  const router = routerFor(entry, (event, data) => session?.sendEvent(event, data), () => frame);
  session = createSession({ post: (m) => frame.contentWindow?.postMessage(m, "*"), router, grant: resolvedOf(entry.manifest) });
  window.addEventListener("message", (e) => {
    if (e.source === null || e.source !== frame.contentWindow) return;
    const d = e.data as { __bench?: unknown; report?: ProbeReport } | null;
    if (d && d.__bench === 1 && d.report) { judge(d.report, frame); return; }
    session?.handle(e.data);
  });
  // the page's own policy (frame-src about:, vite.config.ts) is what stops a frame navigating: the evidence it tried
  document.addEventListener("securitypolicyviolation", (e) => { status.cspViolations.push(`page ${e.effectiveDirective || e.violatedDirective} ${e.blockedURI}`); });
  let loaded = false;
  frame.addEventListener("load", () => {
    // a second load is a navigation away from its document: stopped, as the app stops it
    if (loaded) { session?.close(); session = null; status.errors.push(`${name} tried to leave its sandbox and was stopped.`); status.ready = true; return; }
    loaded = true;
    session?.sendEvent("ready", { contract: 1, applet: { id: entry.manifest.id, name }, access: entry.manifest.allow, services: [], shown: true, saved: {}, theme: tokens });
  });
  frame.srcdoc = buildSrcdoc(page.html, { kitSource: `${PROBE_JS}\n;${buildKitSource({ vaultClientSource })}`, headExtra: head() });
  root.replaceChildren(frame);
  // a frame that never reports (its realm stopped before the probe could) is judged as it is after a while
  setTimeout(() => { if (!status.ready) { status.errors.push("the frame never reported (it stopped before the bench could look)"); status.ready = true; } }, 30_000);
  // the page asks the frame to measure again after a resize (the CLI's viewports)
  window.addEventListener("resize", () => frame.contentWindow?.postMessage({ __bench: "measure" }, "*"));
}

main().catch((e) => fail(`the bench couldn't run it: ${e instanceof Error ? e.message : String(e)}`));
