# Dropping `'unsafe-inline'` (Option C, PR 4): Audit and Plan

Status: **Slice 1 is done** (2027-01-01) and **slice 7 is done except the policy itself** (2027-01-02); what was found is under each in §6, and the sections before it describe the code before them. The rest is a research report and plan, written by reading the code only, not reviewed.
Inspected commit: `9045e9ab` (`next`, after PRs #465, #466, and #467).
Tracks high #2 in [AUDIT-app-trust.md](../../AUDIT-app-trust.md#L13-L15) and PR 4 in [APPLET-ORIGIN.md](APPLET-ORIGIN.md).

## Summary

- **`script-src 'unsafe-inline'` on the shell** is the security blocker (high #2). It exists only for legacy `srcdoc` fallback and unconfigured web builds, not for the shell's own code (`index.html:1-18` has no inline script and zero production HTML `on*=` attributes exist).
- **`style-src 'unsafe-inline'` on the shell** is a separate blocker that `APPLET-ORIGIN.md:34` deferred. The shell injects three `<style>` tags dynamically at runtime (`src/theme/store.ts:582-604`) for motion tokens and base64-inlined fonts. Dropping `style-src 'unsafe-inline'` without moving those to CSS files breaks shell fonts and motion tokens.
- **`'unsafe-inline'` in `sandbox/sandbox.html`, `FRAME_CSP`, and `FRAME_DOC_CSP` must stay.** Both inner CSPs inherit from `sandbox.html`'s response header (`src-tauri/src/sandbox_server.rs:146`, `src/applet/sandboxOrigin.ts:39`). Removing either `script-src 'unsafe-inline'` or `style-src 'unsafe-inline'` from `sandbox.html` breaks every applet and shell frame.
- **One extra CSP site outside `APPLET-ORIGIN.md`:** `src-tauri/src/oauth2.rs:1081,1132` serves a loopback OAuth completion page (`DONE_PAGE`) with `style-src 'unsafe-inline'` and an HTML `style=` attribute.
- **Smallest first slice (done; no cloud deploy needed):** in `src/shell/hostedPolicy.ts`, drop `'unsafe-inline'` from `script-src` when a web build is given a `sandbox` origin (`PARACHUTE_SANDBOX_ORIGIN`). Those builds already refuse all `srcdoc` frames (`proxyOnly()`). Unconfigured web builds and Tauri keep `'unsafe-inline'` unchanged until their blockers clear.

## Verification Limits

These are the audit's. Slice 1 ran what it relies on, and the lines it settled say so.

- `node_modules` is not installed in this worktree, so `npm run build` exited with `127` (`tsc: command not found`). `dist/`, `dist/hosted.json`, `dist/index.html`, and `@vitejs/plugin-react` internals could not be inspected.
- No Rust, Vitest, or Playwright tests were run in this audit (read/grep only; `node_modules` absent).
- Native platforms other than Linux WebKitGTK 2.54.1 remain **Unverified** (recorded from `APPLET-ORIGIN.md:5,17,116-123,206-214`).
- Every unverified claim below names the smallest experiment to settle it.

## 1. Every `'unsafe-inline'` Site in CSPs

No CSP occurrences were found in `services/`, `tools/`, `scripts/` (other than `scripts/sandbox-server.ts` importing `sandboxHeaders`), `.github/`, or `packages/applet-kit/`. `src/services/sw.test.ts:309,320` uses `default-src 'self'` with no `'unsafe-inline'`.

| # | Site | Directives with `'unsafe-inline'` | Source | Scope / consumers |
|---|---|---|---|---|
| 1 | Shell Tauri config | `script-src 'self' 'unsafe-inline'`; `style-src 'self' 'unsafe-inline'`; `dangerousDisableAssetCspModification: ["script-src"]` | `src-tauri/tauri.conf.json:30-31,35-37` | Tauri release webview (`get_asset` adds exact loopback origin to `frame-src`, `src-tauri/src/lib.rs:164-201`). Also the single source for sites 2–4. |
| 2 | `hostedCsp()` / `hostedManifest()` | Inherits `script-src` and `style-src` from site 1; **since slice 1, `script-src 'self'` when told of a sandbox origin** (`SHELL_ONLY` strips only `tauri:`, `ipc:`, `http://ipc.localhost`, loopback `*`) | `src/shell/hostedPolicy.ts` (`SHELL_ONLY`, `framing`, `hostedCsp`) | Emitted to `dist/hosted.json` by `vite.config.ts` `hosted()`. Used by hosted web (`docs/HOSTING.md:23-27`) and `e2e/cloudDoor.ts:43-50`. |
| 3 | Vite dev and preview servers | Dev inherits `script-src` and `style-src` from site 1 via `framing()`; **since slice 1 preview sends what the build's `hosted.json` declares (site 2), plus this machine in `connect-src`** (`previewCsp`) | `vite.config.ts` (`server.headers`, `sandboxPort`) | `npm run dev` (port 1420, including Tauri dev), `npm run preview` (4173), `playwright.config.ts:53`, `playwright.sandbox.config.ts:29-31`. |
| 4 | Bench Vite server | Reuses `server.headers` (the dev server's) of `appConfig(null)` from site 3, for its preview too: never told of a sandbox origin. Its page makes srcdoc frames (`bench/main.ts:235`), so it needs `'unsafe-inline'`: never hand it the preview's | `vite.bench.config.ts` | `bench/` matrix (`playwright.bench.config.ts:22`). Not shipped. |
| 5 | `FRAME_DOC_CSP` (meta CSP) | `script-src 'unsafe-inline'; style-src 'unsafe-inline'` (omits `media-src`, so `default-src 'none'` blocks media) | `src/shell/frameDoc.ts:12,69` | Inner `<meta http-equiv="Content-Security-Policy">` for `FrameHost` and `BarHost`. Enforced inside `srcdoc` (both direct and inside `sandbox.js`'s `next.srcdoc`). |
| 6 | `FRAME_CSP` (meta CSP) | `script-src 'unsafe-inline'; style-src 'unsafe-inline'` (includes `media-src data: blob:`) | `src/applet/srcdoc.ts:3,7,29-32` | Inner `<meta>` for `AppletFrame`, `EmbedIframe`, `ProbeFrame` (unless `stripCsp` test hook removes it, `src/applet/selftest/ProbeFrame.tsx:13-14,33`), `packages/applet-host/src/main.ts:65`, `bench/main.ts:235`. |
| 7 | Sandbox proxy header (Tauri Rust) | `script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'` on `/sandbox.html` (`other_csp` for `/sandbox.js` and 404 has `default-src 'none'`) | `src-tauri/src/sandbox_server.rs:144-152,260-280` | Loopback server `127.0.0.1:0` serving `sandbox/sandbox.html` and `sandbox/sandbox.js`. Inherited by `next.srcdoc` (`sandbox/sandbox.js:78`). |
| 8 | Sandbox proxy header (JS/TS) | Identical header string to site 7 (`sandboxHeaders`) | `src/applet/sandboxOrigin.ts:30-42` | Used by `scripts/sandbox-server.ts:7,35` (Vite dev/preview, `e2e/cloudDoor.ts:65`), `e2e/sandbox-probe.spec.ts:15,32-33`, and locked to Rust + docs by `src/applet/sandboxOrigin.test.ts:27-37`. |
| 9 | OAuth loopback completion page | `default-src 'none'; style-src 'unsafe-inline'` (no `script-src`) | `src-tauri/src/oauth2.rs:1081,1132` | `DONE_PAGE` served on loopback to the system browser after an applet's OAuth 2 callback. Not the shell origin. |
| 10 | E2E: `cloudDoor.ts` | Rewrites only `connect-src 'self'` of `dist/hosted.json`'s `csp` | `e2e/cloudDoor.ts:43-50` | `e2e/hosted.spec.ts`, `e2e/fewerallows.spec.ts`, `e2e/hostile.spec.ts` (`through the sandbox proxy`). |
| 11 | E2E: `sandbox-probe.spec.ts` | Calls `sandboxHeaders` (site 8); relays preview CSP replacing `frame-src about:` only | `e2e/sandbox-probe.spec.ts:32-33,52-55` | `playwright.sandbox.config.ts`. |
| 12 | E2E: `sandbox-spike.spec.ts` | Harness shell uses `script-src 'self'; style-src 'unsafe-inline'`; proxy uses parameterized `sandboxScriptSrc` (`'self' 'unsafe-inline'` at `:327,458`) + `style-src 'self' 'unsafe-inline'`; inner doc meta CSP has both | `e2e/sandbox-spike.spec.ts:43,139,235,327,337,458` | Standalone Chromium spike test. |
| 13 | E2E: `packages/applet-host/e2e/run.mjs` | `--strict` injects MCP Apps default CSP: `script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'` | `packages/applet-host/e2e/run.mjs:60-61` | External MCP Apps reference host (`basic-host`). Not the Parachute shell. |

## 2. What Currently Depends on `'unsafe-inline'`

### Inline `<script>`

| Where | Inline `<script>` | Required CSP |
|---|---|---|
| Shell `index.html:16` | **None.** Only `<script type="module" src="/src/main.tsx"></script>`. | `script-src 'self'` |
| `sandbox/sandbox.html:24` | **None.** Only `<script src="./sandbox.js"></script>`. (`src/applet/seal.testlib.ts:91-94` enforces this.) | `script-src 'self'` (for `sandbox.html` itself; see inheritance note below) |
| `FRAME_DOC_CSP` (`src/shell/frameDoc.ts:69`) | `NO_RTC`, `FAILURE`, optional `BAR_SLOT`, `runtime` (`virtual:frame-kit`), `importTable`, `LOADER_HEAD + frameJs + LOADER_TAIL`. | `script-src 'unsafe-inline'` |
| `FRAME_CSP` (`src/applet/srcdoc.ts:13,20,29-32`) | `NO_RTC`, `kitSource` (`vaultClientSource` + `FRAME_KIT`), `modulePage()` (`update + FAILURE`, `reactSource` + optional `yamlKit`, `importTable`, `LOADER_HEAD + js + LOADER_TAIL`, `src/applet/code.ts:256-261`), or raw HTML applet `<script>` blocks. | `script-src 'unsafe-inline'` |
| `ProbeFrame` (`src/applet/selftest/probe.ts:72,109,144-145`) | `PROBE_HTML` inline script, child `f.srcdoc` WebRTC probe `<script>`, and `navProbeHtml()` `<script>`. | `script-src 'unsafe-inline'` |
| `packages/applet-host/vite.config.ts:29`, `src/payload.ts:59` | Single-file MCP App view inlines `<script type="module">` and `<script type="application/json" id="parachute-applet">`. | External host CSP (not Parachute shell) |
| `applets/` (shipped applets) | **None.** TSX/JSX modules only (compiled into `modulePage()`'s inline loader script). | `script-src 'unsafe-inline'` via `modulePage()` |
| `e2e/hostile.spec.ts:14,167` | Test-injected hostile `srcdoc` documents with inline `<script>`. | Proxy or `srcdoc` CSP |
| Vite dev HMR (`@vitejs/plugin-react`) | **One inline module script**, the Refresh preamble (plugin-react 4.7.0, `transformIndexHtml`). Under `script-src 'self'` Chromium refuses it, each TSX module throws "@vitejs/plugin-react can't detect preamble", and `#root` stays empty. | `script-src 'unsafe-inline'` on the dev server (or the preamble's hash, which would change with the plugin) |

### HTML `on*=` attributes

- **Production code (`index.html`, `sandbox/sandbox.html`, `bench/index.html`, `packages/applet-host/index.html`, `src/`, `packages/`, `applets/`):** **0 occurrences.**
- Only match in repo: SVG test vector `src/theme/sheet.cases.ts:123` (`<svg/onload=alert(1)>`).
- JS property assignment `x.onclick = function () { ... }` exists in `src/applet/kits/frameKit.ts:1369` (runs inside sealed frames; allowed without `'unsafe-inline'`).
- User-authored HTML applets in vaults may still contain `onclick=` etc.

### HTML `style=` attributes vs React `style={...}` props

These are counted separately because React `style={...}` writes through CSSOM (`element.style`), which CSP `style-src` without `'unsafe-inline'` permits, whereas raw HTML `style="..."` attributes are blocked unless `'unsafe-inline'` or `'unsafe-hashes'` + hash is present.

- **HTML `style=` attributes (blocked by strict `style-src`):**
  - `src-tauri/src/oauth2.rs:1081`: 1 occurrence (`DONE_PAGE` `<body style="font:18px system-ui;margin:20vh auto;max-width:22em;padding:0 1em">`, 65 bytes, SHA-256 `oKYCmAj6I6HRLIbfblfOh3f3vM/Sozl5p50A9KZLEm8=`).
  - `index.html`, `sandbox/sandbox.html`, `bench/index.html`, `packages/applet-host/index.html`, `src/`, `packages/`, `applets/`: **0 occurrences.** (Only 2 SVG test vectors at `src/theme/sheet.cases.ts:117-118`.)
- **React JSX `style={...}` props in `src/` (non-test, CSSOM — fine):** **56 occurrences across 21 files**:
  - Shell (35 across 11 files): `src/views/ConflictCompare.tsx` (17), `src/views/ThemeSettings.tsx` (9), `src/shell/BarGroups.tsx` (1), `src/shell/BottomBar.tsx` (1), `src/shell/FrameHost.tsx` (1), `src/shell/MediaViewer.tsx` (1), `src/shell/OpenSignIns.tsx` (1), `src/views/BundleSections.tsx` (1), `src/views/Embeds.tsx` (1), `src/views/NewVault.tsx` (1), `src/views/StorageSettings.tsx` (1).
  - Frame/kit/applet code running inside sealed frames (21 across 10 files): `src/kit/parts-charts.tsx` (7), `src/kit/parts-figures.tsx` (4), `src/kit/attachments.tsx` (3), `src/applet/frame.tsx` (1), `src/frame/views/EmptyVault.tsx` (1), `src/frame/views/Launcher.tsx` (1), `src/kit/icons.tsx` (1), `src/kit/parts-compose.tsx` (1), `src/kit/parts-data.tsx` (1), `src/kit/screen.tsx` (1).
- **`element.style.cssText` (inside sealed frames only):** `src/applet/kits/frameKit.ts:1361,1368` (2 sites, error notice and close button). Usually treated as CSSOM, **Unverified** across pinned WebKitGTK / WKWebView / Android WebView under strict `style-src`.

### Injected `<style>` tags and `<style>` blocks

| Context | File:line | What it injects | Impact if `style-src 'unsafe-inline'` drops |
|---|---|---|---|
| **Shell `<head>`** | `src/theme/store.ts:582-586` | `document.createElement("style")` `#pa-motion` (`MOTION_CSS`, `src/theme/theme.ts:1174-1179`) | **Breaks** all canonical motion tokens, curves, and still-mode overrides in the shell. |
| **Shell `<head>`** | `src/theme/store.ts:589-593` | `document.createElement("style")` `#pa-fonts` (`FONTS_CSS`, `src/theme/fonts.ts:41`, ~310 KB WOFF2 `data:` URLs) | **Breaks** Fraunces, Literata, and Instrument Sans plus sized fallback faces in the shell. |
| **Shell `<head>`** | `src/theme/store.ts:596-604` | `document.createElement("style")` `#pa-look-fonts` (`lookFacesFor()`, `src/theme/fonts.ts:62-66`, lazy chunks `ink.ts`, `studio.ts`, `gallery.ts`, `broadsheet.ts`, `paper.ts`) | **Breaks** bundled Look fonts in the shell and Settings → Look tiles. |
| **Shell CSS file** | `src/main.tsx:3` (`import "./styles.css"`) | Zero `@import` or `url(` in `src/` or `packages/surface-render/` CSS files. | Vite dev injects imported CSS via `<style>` for HMR (**Unverified** here; `node_modules` absent). Prod build behavior in `dist/` is **Unverified** here (`npm run build` unavailable). |
| **Sandbox proxy** | `sandbox/sandbox.html:9-19` | 1 static `<style>` block (202 bytes, SHA-256 `iesf14ha8Kwkms6L2Mr7bDHFgBOSbGIq8PS4d6pEZFI=`). | Inherited by inner `srcdoc`; proxy header must keep `'unsafe-inline'` anyway (see below). |
| **Sandbox proxy JS** | `sandbox/sandbox.js:32` | `document.documentElement.style.colorScheme = scheme` | CSSOM — fine. |
| **`FRAME_DOC_CSP` (`FrameHost`/`BarHost`)** | `src/shell/frameDoc.ts:69` | 4 inline `<style>` tags: `LAYERS+GUARD_CSS`, `frameKit.css`, `theme` (`FONTS_CSS + lookFaces + cssOf`), `sheetStyle(sheet)`. | **Breaks** completely without `style-src 'unsafe-inline'`. |
| **`FRAME_DOC_CSP` runtime** | `src/frame/entry.tsx:34,45` | `document.createElement("style")` `#pa-sheet` and `#pa-look-fonts`. | **Breaks** live sheet and Look font updates. |
| **`FRAME_CSP` (`AppletFrame`/`EmbedIframe`)** | `src/kit/frameCss.ts:30,57`; `src/applet/code.ts:193` | 2–3 `<style>` tags from `frameHead()` + `FAILURE_STYLE` in `modulePage()`. | **Breaks** completely without `style-src 'unsafe-inline'`. |
| **`FRAME_CSP` kits/imports** | `vite.config.ts:99`; `src/applet/imports.ts:214`; `src/applet/kits/frameKit.ts:271,431` | `data-parachute-parts` (`reactNoteKit`), folder-applet `.css` modules, sized-page height `<style>`, `#pa-look-fonts`. | **Breaks** `Note`/`Markdown` styling, folder applet CSS, embed sizing, live Look fonts. |
| **Shipped applets & bench** | `applets/capture.tsx:679`; `applets/parts.tsx:1135`; `bench/craft/applets/habit-rhythm.tsx:425`, `project-board.tsx:209`, `reading-shelf.tsx:227` | JSX `<style>{...}</style>`. | **Breaks** without `style-src 'unsafe-inline'` in `FRAME_CSP`. |
| **Other non-shell** | `bench/index.html:7`, `bench/main.ts:137`, `bench/sheets.ts:56,80`; `packages/applet-host/index.html:7`, `packages/applet-host/vite.config.ts:31`; `packages/applet-kit/src/web.ts:574` (`#parachute-theme`). | Static or injected `<style>`. | Outside Parachute shell CSP. |

### Third-party libraries

- Checked `package.json:16-48`, `package-lock.json`, `src/`, and `packages/` for `codemirror`, `@emotion`, `styled-components`, `style-loader`, and `injectGlobal`: **none found.**
- `packages/surface-render/src/` has zero `createElement("style")`, `createElement("script")`, `<style>`, or `<script>` tags. It has 2 `dangerouslySetInnerHTML` calls (`CodeRenderer.tsx:37`, `MarkdownView.tsx:493`) used inside sealed frames only (syntax-highlighted code and Markdown).
- **Unverified (no `node_modules`):** runtime DOM style/script injection by installed dependencies (`react-markdown`, `rehype-highlight`, `react-router`, `@vitejs/plugin-react`). Experiment: run `npm ci && npm run build`, inspect `dist/assets/*.js`, and load the app under `style-src 'self'` checking console CSP errors.

## 3. Do `srcdoc` Frames Still Exist?

Yes. Four places still assign `srcdoc`:

1. **Tauri startup, fallback, and `srcdoc` self-test lane:**
   - `AppletFrame` (`src/applet/frame.tsx:498-530,621`), `EmbedIframe` (`src/views/Embeds.tsx:417-427`), `FrameHost` (`src/shell/FrameHost.tsx:95,215`), `BarHost` (`src/shell/FrameHost.tsx:231,434`) all fall back to `srcdoc` when `sandbox_origin` has not resolved/answered, when the in-memory proxy self-test has not passed yet, failed, or is weaker than `srcdoc`, or on an 8 s `px:ack` handshake timeout (`HOST_PROXY_TIMEOUT_MS`, `src/applet/frame.tsx:541-588`).
   - `SelfTestRunner` (`src/applet/selftest/run.tsx:183-278,363`) and `ProbeFrame` (`src/applet/selftest/ProbeFrame.tsx:23,82`) still run a `srcdoc` lane as the stored gate on Tauri and unconfigured web.
2. **Tauri dev mode:** `start_sandbox` returns `SandboxState(None)` when `tauri::is_dev()` is true (`src-tauri/src/lib.rs:164-167`), so all frames stay `srcdoc` under `npm run tauri dev`.
3. **Unconfigured web builds (including hosted Cloud today):** when `PARACHUTE_SANDBOX_ORIGIN` is unset, `proxyOnly()` is `false` (`src/applet/sandboxTransport.ts:42`), `webSandboxOrigin()` returns `null` (`:52-55`), and every frame is `srcdoc`.
4. **Non-shell or already-isolated `srcdoc`:**
   - `sandbox/sandbox.js:78` (`next.srcdoc = srcdoc`): runs inside the sandbox origin, never inherits the shell CSP. **This one stays.**
   - `src/applet/selftest/probe.ts:109` (`f.srcdoc = ...`): nested child inside `PROBE_HTML` (inside sandbox origin once PR 4 lands).
   - `packages/applet-host/src/main.ts:65,83` and `bench/main.ts:235`: separate non-shell hosts.

## 4. Check of `APPLET-ORIGIN.md`'s PR 4 Blockers (and Missed Items)

Checked against `9045e9ab`:

| Item from `APPLET-ORIGIN.md:13-18` | Current status | Verified `file:line` & drift notes |
|---|---|---|
| PR 3's hosted half: no host serves an HTTPS sandbox origin; `hostedPolicy.ts` reads `tauri.conf.json` | **Still open** | `docs/HOSTING.md:59,65,138`; `src/shell/hostedPolicy.ts:22-25`; `vite.config.ts:25-27,32`. `public/sw.js:220` skips cross-origin requests, so no offline sandbox copy exists. |
| Startup and fallback `srcdoc` paths on Tauri (`useHostProxyOrigin`, `HOST_PROXY_TIMEOUT_MS`, `ProbeFrame` `srcdoc` lane) | **Still open** | `src/applet/frame.tsx:498-530,541-588,621`; `src/shell/FrameHost.tsx:215,434`; `src/views/Embeds.tsx:417-427`; `src/applet/selftest/run.tsx:183-278,363`; `src/applet/selftest/gate.ts:26-30,129-137`. |
| Tauri dev server (`tauri::is_dev()`): `start_sandbox` returns `None`; Vite HMR under `script-src 'self'` unverified | **Still open** for `start_sandbox`; Vite's page can't draw under it (§2) | `src-tauri/src/lib.rs:164-167`. **Line drift:** `APPLET-ORIGIN.md:16` cites `vite.config.ts:105`; the dev server's are now `server.headers` in `vite.config.ts`, a preview's come from `sandboxPort` there. |
| Unverified Tauri platforms (Android WebView `minSdkVersion 26`/124 incl. LNA and touch activation, macOS WKWebView, iOS WKWebView ATS/backgrounding, Windows WebView2 LNA/firewall) | **Still open** | `src-tauri/tauri.conf.json:70,74`; `src-tauri/gen/apple/parachute_iOS/Info.plist:1-68` (no `NSAppTransportSecurity` exception); `src-tauri/gen/android/app/src/main/res/xml/network_security_config.xml:5-9` (allows `127.0.0.1` cleartext). |
| Tests, comments, and docs pinned to `'unsafe-inline'` / `srcdoc` | **Still open** | Confirmed: `src-tauri/src/lib.rs:649,667` (`only_the_apps_own_pages_reach_its_commands` moved to `:597` vs `:545-591` cited elsewhere in `APPLET-ORIGIN.md`), `src/shell/hostedPolicy.test.ts:18-22`, `src/shell/pageSeal.test.ts:2`, `docs/HOSTING.md:26,49,101`, `e2e/keptframe.spec.ts:14`, `e2e/lookfonts.spec.ts:25`. **Line drift:** `APPLET-ORIGIN.md:18` cites `e2e/hostile.spec.ts:48,107,134`; those are now `e2e/hostile.spec.ts:80-81,146` (and line `:50-51` selects `"srcdoc"` vs `"the sandbox proxy"`). |

**Additional items not listed in `APPLET-ORIGIN.md:13-18`:**

- `src-tauri/src/oauth2.rs:1081,1132` (`DONE_PAGE` CSP and `style=` attribute).
- Shell `style-src 'unsafe-inline'` blockers (`src/theme/store.ts:582-604`: `#pa-motion`, `#pa-fonts`, `#pa-look-fonts`).
- Additional tests asserting `srcdoc` / `FRAME_DOC_CSP` `'unsafe-inline'`: `src/applet/sealMutations.test.ts:45-48,80,144-146`, `src/views/Embeds.applet.test.tsx:98-122`, `src/views/AppletScreen.stopped.test.tsx:203,299`, `e2e/sandbox-probe.spec.ts:238-260,393-420,520-544,635-654`, `src/applet/selftest/runtime.ts:9` (`WEB_RUNTIME`).
- `APPLET-ORIGIN.md:200` PR 5 cleanup items (`src-tauri/src/applet_proto.rs`, `applet_doc_put`/`applet_doc_drop`, `APP_PROTOCOLS` `"applet"`, `src/applet/sealMutations.test.ts:45,129`, `README.md:208`) are **already absent** on `9045e9ab` (`src-tauri/src/hubwindow.rs:47` has only `["tauri", "ipc", "asset", "isolation"]`).

## 5. Strategy Per Site: Files vs Hashes vs Nonces vs Keep

**Why not nonces on the shell?** `APPLET-ORIGIN.md` (§"1. Nonce/hash route (keep `srcdoc`, per-load nonce)", `:73`) already rejected nonces: sharing a nonce with `srcdoc` leaks it to untrusted applet JS; `dist/hosted.json` is static; `public/sw.js` would replay cached nonces offline; and Tauri 2.12.7 generates a 64-bit random nonce per token occurrence (`replace_csp_nonce`) instead of a single 128-bit nonce per response.

| Site / directive | Action | Why |
|---|---|---|
| **Shell `script-src`** (`tauri.conf.json:31`, `hostedPolicy.ts`, `vite.config.ts`) | **Set `'self'`; remove `dangerousDisableAssetCspModification: ["script-src"]`** (staged: `proxyOnly` web first, then Tauri + unconfigured web). | `index.html:16` loads an external module only; zero inline scripts or HTML `on*=` attributes exist in the shell, and the built `index.html` has none either (checked in slice 1). The dev server keeps `'unsafe-inline'` in `server.headers`: Vite's page needs it (§2). |
| **Shell `style-src`** (`tauri.conf.json:30`, `hostedPolicy.ts`, `vite.config.ts`) | **Move to CSS files/lazy CSS imports** (`pa-motion`, `pa-fonts`, and the 5 look font chunks in `src/theme/store.ts:582-604`), then set `style-src 'self'`. (Fallback: `new CSSStyleSheet()` + `adoptedStyleSheets` — **Unverified** across older WebViews.) | Static CSS imports let Vite emit `<link rel="stylesheet">` assets under `'self'` with no inline `<style>` and no hashes to maintain (note: `font-src 'self' data:` already allows `data:` WOFF2 URLs inside external stylesheets; `src/theme/fonts.ts` keeps `data:` for frames). Watch Tauri's `inject_nonce_token`: `dangerousDisableAssetCspModification` does not include `"style-src"`, so do not add inline `<style>` to `index.html` or Tauri will inject `__TAURI_STYLE_NONCE__` and invalidate `'unsafe-inline'` while transitional (`APPLET-ORIGIN.md:73`). |
| **`sandbox/sandbox.html` header `script-src`** (`sandbox_server.rs:146`, `sandboxOrigin.ts:39`) | **Keep `'self' 'unsafe-inline'`.** | The inner `<iframe sandbox="allow-scripts" srcdoc=...>` inherits `sandbox.html`'s CSP header. Dropping `'unsafe-inline'` here breaks every applet and shell frame. The proxy holds no secrets, no storage, and no Tauri capabilities (`only_the_apps_own_pages_reach_its_commands`). |
| **`sandbox/sandbox.html` header `style-src`** (`sandbox_server.rs:146`, `sandboxOrigin.ts:39`) | **Keep `'self' 'unsafe-inline'`.** | Same inheritance rule: dropping `'unsafe-inline'` here breaks `frameHead()`, `FRAME_DOC_CSP` `<style>` tags, `data-parachute-parts`, folder applet CSS, and `<style>{css}</style>` inside applets. (Moving `sandbox/sandbox.html:9-19`'s 202-byte `<style>` to `./sandbox.css` or hashing `iesf14ha8Kwkms6L2Mr7bDHFgBOSbGIq8PS4d6pEZFI=` would not remove `'unsafe-inline'` from the header.) |
| **`FRAME_DOC_CSP`** (`src/shell/frameDoc.ts:12`) | **Keep `script-src 'unsafe-inline'; style-src 'unsafe-inline'`.** | Runs `frameDocument()` inline loader/runtime/styles inside the sandbox origin. |
| **`FRAME_CSP`** (`src/applet/srcdoc.ts:3`) | **Keep `script-src 'unsafe-inline'; style-src 'unsafe-inline'`.** | Runs `modulePage()` and arbitrary user HTML applets inside the sandbox origin. |
| **`oauth2.rs` `DONE_PAGE`** (`src-tauri/src/oauth2.rs:1081,1132`) | **Move `style=` attribute to `<style>` + `'sha256-…'` hash** (or omit `style-src` if unstyled). | CSP3 hashes match `<style>` elements cleanly without needing `'unsafe-hashes'` (unlike `style=` attributes). Note: `sha256-oKYCmAj6I6HRLIbfblfOh3f3vM/Sozl5p50A9KZLEm8=` only matches the raw `style=` attribute text under `'unsafe-hashes'`; moving to `<style>` avoids `'unsafe-hashes'` compatibility quirks. |
| **`packages/applet-host`, `bench/`** | **Leave as-is** (follow Parachute policy in `vite.bench.config.ts`). | Not part of Parachute's shell origin. |

## 6. Ordered Slice Plan

### Slice 1 (smallest standalone slice) — done 2027-01-01

**Goal:** Drop `'unsafe-inline'` from `script-src` in `hostedCsp()` / `hostedManifest()` / `vite.config.ts` **only when `sandbox !== null`** (web builds told of `PARACHUTE_SANDBOX_ORIGIN`).

**As built, and what the plan below had wrong:**
- **The dev server is left out.** It can't draw the app under `script-src 'self'` (§2). `hostedCsp()` in `hostedPolicy.ts` is the built page's policy (`hosted.json`); `server.headers` keeps `framing()`'s. So of `playwright.sandbox.config.ts`'s two servers told of an origin, only the built one (`:30`) is enforced, not the dev server (`:31`).
- **The dev server's header is also the bench's** (`vite.bench.config.ts`), whose page makes srcdoc frames: a second reason not to change it.
- **A preview goes by the build it serves** and never reads the variable: as it starts it reads the build's `hosted.json` once (a regular file and not a link, opened once so the file checked is the file read; its text checked by `readManifest` in `hostedPolicy.ts`) and takes both the policy and the proxy's origin from it (a build with srcdoc frames under a policy without `'unsafe-inline'` draws none). A rebuild under a running preview needs the preview started again. `connect-src` gains this machine, for a local hub. `playwright.sandbox.config.ts` gives each preview something else than its build, one of them no origin at all. `e2e/hostile.spec.ts` enforces `hosted.json` through `e2e/cloudDoor.ts` too, on `dist-proxy`.
- **The policy's form is checked, not repaired** (`policyOf`): a directive's name is `a-z` and `-`, given once; its value is printable ASCII with no `;` or `,`. Anything else in the app's stops every Vite command; in a build's `hosted.json`, its preview. A sandbox origin that `parseSandboxOrigin` refuses never gets into a policy (`framing`).
- **A built page's `script-src` is one of two values** (`forPage`), in any case: `'self'` when told of an origin, `'self' 'unsafe-inline'` when not. A nonce, a hash, `'strict-dynamic'`, a host or any other source stops the build, or its preview.
- **`script-src` must keep `'self'` in every build**, not only be non-empty in one told of an origin: with none, `default-src` would decide instead. `script-src-elem` and `script-src-attr` would decide instead of it too, so a policy that has one stops the build; the app's has neither. A build not told of an origin must have `'unsafe-inline'` (its srcdoc frames need it), and one told of it must name it in `frame-src`.
- **Confirmed by running:** no srcdoc on a build told of an origin (`watchSrcdoc`); an applet and the app's own frame run through the proxy with no `script-src` refusal in the page (an embed was not opened there); an injected `<script>` is refused as `script-src-elem` and an `onerror` attribute as `script-src-attr` (`e2e/inlineScript.ts`), while both run on a build not told of one. Chromium only.
- The e2e runs need `PARACHUTE_CORE` for `hostile.spec.ts` (a real hub).

Why this goes first:
- Zero dependency on `parachute-cloud`, Tauri native platforms, or `style-src`.
- Builds with `PARACHUTE_SANDBOX_ORIGIN` already guarantee zero `srcdoc` frames (`proxyOnly()`).
- Unconfigured web builds and `src-tauri/tauri.conf.json` stay untouched.
- Immediately enforces `script-src 'self'` on `dist-proxy` (`playwright.config.ts:53`) and `dist-sandbox-web` (`playwright.sandbox.config.ts:30`).

Changes:
- `src/shell/hostedPolicy.ts:22-25`: when `sandbox` is non-null, strip `'unsafe-inline'` from `script-src` (fail closed if `script-src` becomes empty).
- `vite.config.ts`: use `hostedCsp`'s directive logic when `SANDBOX` is set (keeping `server.headers` override only if Vite dev HMR breaks — it does, above).
- `src/shell/hostedPolicy.test.ts:18-22,40-47`: keep `'self' 'unsafe-inline'` check for `sandbox === null`; add assertion that `hostedCsp(app, "https://frames.example")` and `hostedCsp(app, "http://127.0.0.1:4174")` emit `script-src 'self'` (no `'unsafe-inline'`).
- `e2e/hostile.spec.ts` (`through the sandbox proxy`) and `e2e/sandbox-probe.spec.ts:562-568`: assert response `content-security-policy` and `hosted.json` have `script-src 'self'`; add negative XSS check injecting a `<script>` element into the shell document and asserting it is blocked with a `script-src-elem` violation.

Verification for Slice 1:
- `npm test -- src/shell/hostedPolicy.test.ts src/shell/pageSeal.test.ts`
- `npx playwright test -c playwright.sandbox.config.ts` (checks `dist-sandbox-web` under `script-src 'self'`, and that the dev server still draws)
- `npx playwright test e2e/hostile.spec.ts` (checks both `srcdoc` and `the sandbox proxy` modes)

### Slice 2 — Loopback OAuth completion page (tiny, independent)

- `src-tauri/src/oauth2.rs:1081,1132`: replace `<body style="...">` with `<style>body{...}</style>` and replace `style-src 'unsafe-inline'` with `style-src 'sha256-<computed-hash>'`.
- Test: assert in `src-tauri/src/oauth2.rs` / `src-tauri/tests/oauth2.rs` that the response header matches the `<style>` hash and contains no `'unsafe-inline'`.

### Slice 3 — Platform verification + Tauri dev proxy

- Run `SandboxServer` and `e2e/sandbox-probe.spec.ts` equivalents on **Android WebView** (`minSdkVersion 26` / WebView 124, including Local Network Access from `https://tauri.localhost` and touch activation), **macOS WKWebView**, **iOS WKWebView** (ATS without `NSAppTransportSecurity` exception + socket across backgrounding), and **Windows WebView2** (LNA + firewall prompt).
- Wire Tauri dev mode (`src-tauri/src/lib.rs:164-167`) to either share Vite's sandbox origin (`PARACHUTE_SANDBOX_ORIGIN`) or inject `server.headers` dynamically with the loopback port, keeping the dev-only `server.headers` exception for `script-src` (§2).
- Test: native smoke tests on each target plus `npm run tauri dev` loading an applet through the proxy.

### Slice 4 — Tauri fail-closed (`proxyOnly` on shell)

- Wait for Slice 3 to pass on all shipped Tauri targets.
- Remove startup and fallback `srcdoc` on Tauri:
  - `src/applet/sandboxTransport.ts`: enable `proxyOnly` semantics in shell too (no `proxyUnreachable()` fallback to `srcdoc`).
  - `src/applet/selftest/run.tsx:183-278,363`: drop the `srcdoc` lane when `proxyOnly`; run the proxy self-test as the single gate (like PR 3 web).
  - `src/applet/frame.tsx:498-588,621`, `src/shell/FrameHost.tsx:215,434`, `src/views/Embeds.tsx:417-427`: timeout/failure shows `FrameOffNote` (or built-in bar on `BarHost`) instead of falling back to `srcdoc`.
- Note: consider gating behind a build/runtime flag during beta so a loopback bind failure or OS policy change does not brick all screens silently.
- Tests: update `src/applet/frame.proxy.test.tsx`, `src/shell/FrameHost.proxy.test.tsx`, `src/views/Embeds.applet.test.tsx:98-122`, `src/views/AppletScreen.stopped.test.tsx:203,299`, and `e2e/sandbox-probe.spec.ts:238-260,393-420,520-544`.

### Slice 5 — Hosted HTTPS sandbox origin (`parachute-cloud`)

- External dependency: deploy a separate HTTPS origin (ideally separate eTLD+1, no cookies, no storage) serving `sandbox/sandbox.html` and `sandbox/sandbox.js` byte-for-byte with `sandboxHeaders` (`docs/HOSTING.md:69-96`).
- Solve offline caching for the sandbox origin (immutable HTTP caching vs a minimal sandbox-origin service worker; `public/sw.js:220` skips cross-origin requests).
- Build hosted web with `PARACHUTE_SANDBOX_ORIGIN=https://<sandbox-origin>`. Because Slice 1 is already merged, `dist/hosted.json` automatically ships `script-src 'self'`.
- Update `e2e/keptframe.spec.ts:14`, `e2e/lookfonts.spec.ts:25`, `e2e/hosted.spec.ts:56-59`, and `e2e/hostile.spec.ts:80-81,146` as hosted defaults switch to the proxy.

### Slice 6 — Drop `script-src 'unsafe-inline'` in `tauri.conf.json` (closes high #2)

- Prerequisite: Slices 1, 3, 4, and 5 complete.
- `src-tauri/tauri.conf.json:31,35-37`: change `"script-src": "'self' 'unsafe-inline'"` to `"script-src": "'self'"` and remove `"dangerousDisableAssetCspModification": ["script-src"]`.
- `src/shell/hostedPolicy.ts`: remove `hostedCsp`'s stripping of `script-src` (now always `'self'`) and `forPage`'s demand for `'unsafe-inline'` in a build not told of an origin. `server.headers` in `vite.config.ts` must then add `'unsafe-inline'` itself, for Vite's page and the bench's (§2).
- Update `src-tauri/src/lib.rs:649,667` (`the_page_may_frame_the_proxy_and_nothing_else_changes` asserts no `'unsafe-inline'`), `src/shell/hostedPolicy.test.ts:18-22`, `src/shell/pageSeal.test.ts:2`, `docs/HOSTING.md:26,49,101`, and `AUDIT-app-trust.md:13-15`.
- Add negative XSS test asserting injected `<script>` on Tauri shell origin is blocked.
- Decide whether to drop `srcdoc` support code from `AppletFrame`/`EmbedIframe`/`FrameHost`/`BarHost`/`run.tsx` (keeping `src/applet/srcdoc.ts` for `sandbox.js`, `packages/applet-host`, and `bench/`).

### Slice 7 — Shell `style-src 'self'` (separate follow-up, optional for high #2)

**Done, except the policy itself** (2027-01-02). The shell runs clean under `style-src 'self'`; `tauri.conf.json` keeps
`'unsafe-inline'` until no frame is srcdoc.

- **Why the policy stays:** a srcdoc frame inherits the page's policy, and both apply. Under `style-src 'self'` on the
  page, every srcdoc frame loses its inline `<style>` (the kit's sheets, the theme, an applet's own), whatever its own
  `<meta>` allows. Srcdoc frames are still what a web build told of no sandbox origin draws, and the fallback on a device.
  `e2e/stylesrc.spec.ts` (last test) draws one under both policies: styled as shipped, unstyled under `'self'`.
- **Next step:** set `"style-src": "'self'"` in `tauri.conf.json` with slice 6's `script-src`, when srcdoc frames are gone. A web
  build told of a sandbox origin could take it sooner, as slice 1 did for `script-src` (`hostedCsp`), since its frames
  inherit `sandbox.html`'s header. Vite's dev server then needs `'unsafe-inline'` for styles in `server.headers`: it
  injects imported CSS as `<style>`.
- `MOTION_CSS` and `FONTS_CSS` are static sheets in the shell (`src/theme/motion.css`, `src/theme/fonts.css`, imported by
  `src/main.tsx`); the exports stay for frames. `src/theme/bundleTheme.test.ts` and `looks.test.ts` hold the copies equal.
- Each Look's faces are a sheet (`src/theme/fonts/<look>.css`) that `src/theme/lookSheets.ts` links. Not
  `import("./fonts/<look>.css")`, as first planned: Vite marks an imported sheet as loaded before it arrives, so one
  failed request left the Look without its faces until a reload.
- The faces are `data:` URLs inside those sheets (`font-src` allows `data:`), not WOFF2 files. Files were tried: a face
  not drawn yet (an italic) was missing offline, and an applet's first paint drew in a fallback and then moved
  (`e2e/feel.spec.ts`, "flowing"). `public/sw.js` needed no change: it keeps the sheet, with the faces in it.
- React `style={...}` props work under `'self'` (they go through CSSOM); the same spec shows one applied, a raw `style=`
  attribute blocked, and no violation across the five Looks.

## 7. Risks

### WebKit, iOS, Android WebView, and WebView2 differences

- **Outer `sandbox="allow-scripts"` loading `./sandbox.js` under `script-src 'self'`:** passed on Chromium 153 and WebKitGTK 2.54.1 (`APPLET-ORIGIN.md:209`). **Unverified** on WKWebView (macOS/iOS) and Android WebView. If opaque origin blocks `./sandbox.js`, do **not** inline `sandbox.js` with a `'sha256-p15j4pE35JOEm02PIV8n5npqPG+E4xKD/dFzoMLcDRg='` hash on `sandbox.html`'s `script-src` header: under CSP2+, any hash causes browsers to ignore `'unsafe-inline'`, breaking the inherited inner `srcdoc` frame (contrary to `APPLET-ORIGIN.md:113,209`). Keep external `./sandbox.js` (or split an outer wrapper document if an engine ever rejects `'self'`).
- **Local Network Access (LNA):** Chromium 153 blocked `127.0.0.1` iframes from unaddressed pages (`APPLET-ORIGIN.md:118`). Whether Android WebView and WebView2 count `https://tauri.localhost` as local is **Unverified**. Without a `srcdoc` fallback (Slice 4), an LNA block disables all applets and frames.
- **iOS ATS and backgrounded loopback sockets:** `src-tauri/gen/apple/parachute_iOS/Info.plist:1-68` has no `NSAppTransportSecurity` exception for `127.0.0.1`. **Unverified** whether WKWebView allows `http://127.0.0.1:<port>` without one or survives app backgrounding cleanly.
- **Touch `userActivation` across cross-origin double iframe:** skipped in CI's phone project (`APPLET-ORIGIN.md:206`); **Unverified** on Android WebView and WKWebView.
- **`securitypolicyviolation` `blockedURI` in WebKit:** WebKit reports only the origin (`src/applet/selftest/probe.ts:131`). Already handled by `isNavProbe`.
- **`element.style.cssText` (`src/applet/kits/frameKit.ts:1361,1368`):** CSSOM in modern engines, **Unverified** on pinned WebKitGTK / WKWebView / older WebViews under strict `style-src` (relevant only if `style-src` ever tightened inside frames, which Option C does not do).
- **WebKit / Tauri `style-src` nonce injection:** `dangerousDisableAssetCspModification` (`tauri.conf.json:35-37`) covers only `"script-src"`. Any inline `<style>` added to `index.html` triggers Tauri's `__TAURI_STYLE_NONCE__` rewrite, making CSP2+ ignore `'unsafe-inline'` in `style-src`.

### The applet contract (inline scripts)

- Existing applets rely on inline `<script>` (`modulePage()` and raw HTML applets), inline `<style>`, `data:` fonts, and potentially inline `on*=` handlers or `style="..."` attributes in user-authored vault HTML.
- Under Option C, `sandbox/sandbox.html`, `FRAME_CSP`, and `FRAME_DOC_CSP` **keep** `script-src 'unsafe-inline'` and `style-src 'unsafe-inline'`.
- Do **not** add a hash or nonce to `sandbox.html`'s `script-src` or `style-src` header: under CSP2+, adding any hash or nonce causes browsers to ignore `'unsafe-inline'`, breaking the inner `srcdoc` frame immediately.

### What breaks for existing user applets and users

- **Existing applet code, hashes (`codeHash`), and grants:** **zero breakage** from Option C PR 4 (`script-src 'self'` on the shell).
- **Users on Tauri devices where loopback fails or is blocked (after Slice 4):** silent fallback to `srcdoc` disappears; applets, embeds, `FrameHost`, and `BarHost` fail closed (`FrameOffNote` / built-in bar) until the proxy works.
- **Users on hosted web (after Slice 5):** ~1.4 s startup wait on local loopback (~2.3 s with +300 ms latency, `APPLET-ORIGIN.md:11`) before the first frame renders on every page load, and no frames offline until the sandbox origin is cached.
- **Users on unconfigured web builds:** stay on `srcdoc` and keep `'unsafe-inline'` until Slice 5 deploys a hosted sandbox origin and Slice 6 drops the legacy path.
- **Shell appearance (only if Slice 7 ships without moving `src/theme/store.ts:582-604`):** bundled fonts and motion tokens break on the shell.
