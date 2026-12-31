# Parachute App Trust Audit

Read-only audit of credential and content trust across the Parachute App (web app, Tauri shell, Android shell, and applet host). No code was changed. Branch `uni/audit-app-trust` was not created and nothing was committed per run instructions.

Findings are ranked highest to lowest severity (`high`, `medium`, `low`).

## Findings

1. **`src/vault/store.ts:54,132,148,151,208` — `high` — Partially fixed (desktop/mobile fixed; browser open)** — Browser vault `accessToken`/`refreshToken` values live in plaintext `localStorage` (`parachute.vaults.v1`), and on desktop/mobile a single `vault_tokens_put` failure or 5s timeout (`WRITE_MS`) flips `refusing = true` and leaves tokens in plaintext `localStorage` for the run.
   - Fix: Keep web vault tokens in memory or behind an HttpOnly cookie session, and on native shells fail closed (retain tokens in memory only and retry later) instead of falling back to plaintext `localStorage` when the key store refuses or times out.
   - Status: Desktop/mobile fixed in `src/vault/store.ts`, `src-tauri/src/vault_tokens.rs`, `src/vault/signInFlow.ts`, `src/vault/hubPage.ts`, and `src/shell/updates.ts` (`stored()` never writes new or renewed tokens to `localStorage` on device; every token write stamps `issuedAt` and `openTokens()` reconciles disk vs key store with one rule—newest `issuedAt` wins, unstamped legacy `8dd69be9` records favor disk over the key store—stripping a disk copy only after the key store reads back that exact pair or a strictly newer stamped one; `tokensToRead()` waits on disk records too so startup does not use stale tokens while reading; `saveVaultKept()` writes to the key store before saving and fails sign-in visibly while revoking immediately only on a definite refusal; on a timeout, revocation is deferred and a late success restores the previous tokens—or drops the orphan slot for a new vault—before revoking the unused token; failed renewals stay in memory only and remain queued for retry, and `goTo`/`nativeInstall` retry first and refuse to unload or restart while renewed tokens remain only in memory). Browser-build token storage is left unchanged pending a design decision: memory-only drops sign-ins on reload and OAuth redirects, `sessionStorage` remains XSS-readable while breaking multi-tab/PWA use, and an HttpOnly cookie session requires changes in `parachute-core`/`parachute-cloud`.

2. **`src-tauri/tauri.conf.json:31,35-37` (also `src/shell/hostedPolicy.ts:4-5`) — `high` — Open (needs isolated-origin architecture decision and multi-platform webview verification)** — The shell CSP permits `'unsafe-inline'` in `script-src` and disables Tauri's asset `script-src` hardening, so any XSS in the shell window can read all vault tokens, temporary admin tokens, and OAuth PKCE secrets from Web Storage.
   - Fix: Host applet `srcdoc` documents under an isolated origin or non-inheriting context so the shell document can enforce a nonce- or hash-based `script-src` without `'unsafe-inline'`.
   - Status: Not changed here. `index.html` has no inline scripts, so dropping `'unsafe-inline'` or letting Tauri inject hashes/nonces into `script-src` (which makes CSP2+ ignore `'unsafe-inline'`) immediately breaks every `<iframe sandbox="allow-scripts" srcdoc>` (`FrameHost`, `BarHost`, `AppletFrame`, `Embeds`, `ProbeFrame`) because `srcdoc` inherits the parent's `script-src` (`src/shell/hostedPolicy.test.ts`, `docs/HOSTING.md`). Fixing this requires migrating applet/frame documents onto an isolated non-inheriting origin on both Tauri (custom URI scheme + `hubwindow.rs` + `capabilities/app.json` + desktop/Android/iOS webview checks) and web (separate origin host).

3. **`src/vault/manage.ts:23,29,32,64` — `high` — Fixed** — Temporary vault-admin (`vault:<v>:admin`) access and refresh tokens are persisted in plaintext `sessionStorage` (`parachute.manage`), exposing vault administration to any script executing in the shell origin.
   - Fix: Keep temporary managing tokens solely in module memory (cleared on `pagehide` and expiry) rather than storing them in `sessionStorage`.
   - Status: Fixed in `src/vault/manage.ts` (held strictly in module memory, legacy `sessionStorage` key removed inside `try` on module load so denied storage cannot break startup, cleared and revoked on `pagehide`/expiry/`endManage*`).

4. **`src-tauri/src/services.rs:1723-1729,1748` (contrast `:1583,1709,1732,1775,1844,1850`, `src-tauri/src/oauth2.rs:957,979`) — `high` — Fixed (`Broker::http`; `token_set` note open)** — In `Broker::http`, the `Auth::Token` arm skips the anti-hub `self.guard(&call.hubs, &url)` check, does not strip the `range` header, and calls `Self::answer(res)` instead of `Self::answer_without(res, &[token.as_str()])`, allowing tokens to be aimed at hub paths or echoed back verbatim/in byte ranges to the applet iframe (`token_set` at `services.rs:2055-2077` also does not run `guard`).
   - Fix: In `Broker::http`'s `Auth::Token` arm, call `self.guard(&call.hubs, &url).await?`, remove the `range` header, and return `Self::answer_without(res, &[token.as_str()]).await`.
   - Status: Fixed in `Broker::http`'s `Auth::Token` arm (`src-tauri/src/services.rs`): runs `self.guard(&call.hubs, &url).await?`, strips `range`, and returns `Self::answer_without(res, &[token.as_str()]).await`. Tested in `src-tauri/tests/services_http.rs`. (`token_set` is sync and takes no `hubs` list, so it was not changed.)

5. **`packages/applet-kit/src/web.ts:586` — `medium`** — Standalone website applets pass caller-supplied strings directly to `window.open(url, "_blank", "noopener")` without validating the URL scheme against `javascript:`, `data:`, or `file:`.
   - Fix: Parse the URL and reject any scheme other than `https:`, `http:`, or `mailto:` before calling `window.open`.

6. **`packages/applet-kit/src/LinkParachute.tsx:28,81` — `medium`** — `hubOf()` accepts plaintext `http://` for non-loopback hub hosts, and `<a href={waiting}>` renders `PendingApprovalError.approveUrl` without checking its scheme or origin (and `@openparachute/surface-client` internals are unavailable here to verify).
   - Fix: Restrict `hubOf()` to `https:` (or `http:` on loopback only) and validate `waiting` against `link.hub`'s origin and scheme before rendering it as a link.

7. **`src/vault/oauth.ts:311,391,417`, `src/vault/manage.ts:43,146,284`, `src/services/webPush.ts:82,323,485`, `packages/surface-render/src/embed/fetch-blob.ts:76` (also `src/vault/client.ts:20`) — `medium`** — Authenticated and token-endpoint browser `fetch()` calls omit `redirect: "error"`/`"manual"` (following same-origin redirects with bearer/admin headers or form-encoded refresh/revoke tokens, unlike `src/shell/device.ts:39` and Rust `door.rs:294`), and `refresh()` (`oauth.ts:391`) does not re-verify `onOrigin(tokenEndpoint, issuer)` before posting `refresh_token`.
   - Fix: Pass `redirect: "error"` (or `"manual"` where explicitly handled) on authenticated and token-endpoint `fetch` calls, and check `onOrigin(tokenEndpoint, issuer)` inside `refresh()` before sending the refresh token.

8. **`src/vault/oauth.ts:48,254,308,342,362` — `medium`** — PKCE `codeVerifier` and `state` live in `localStorage` for 30 minutes (shared across tabs and persisted on disk), RFC 9207 `iss` is required only when the hub advertised support (leaving non-`iss` hubs on the shared loopback `SHELL_RETURN` open to mix-up), and `audienceVault(token.access_token) ?? token.vault ?? vault` silently accepts tokens without a `vault.*` audience claim.
   - Fix: Store pending OAuth state in `sessionStorage` or memory, require `iss` on the shared `SHELL_RETURN` callback (or isolate callbacks per hub), and reject tokens lacking a matching vault audience from multi-vault issuers.

9. **`src/vault/hubPage.ts:13,16,20` and `src-tauri/src/hubwindow.rs:36,104` — `medium`** — `from_elsewhere` and `elsewhere()` accept plaintext `http://` to remote hosts, and if `hub_window_open` fails or returns `false` (or on mobile), `goTo()` navigates the main app webview to the external URL (relying solely on Tauri ACL `local: true`).
   - Fix: Restrict `from_elsewhere` and `elsewhere()` to `https:` or loopback `http:`, and on desktop report an error or open the system browser instead of navigating the main window when `hub_window_open` fails.

10. **`src-tauri/src/oauth2.rs:463-469` — `medium`** — `read_tokens()` still accepts `token_type: "Bearer"` even when `dpop == true`, permitting silent downgrade from DPoP-bound tokens to replayable bearer tokens.
    - Fix: Require `dpop_bound == true` whenever `dpop == true` so `Bearer` is accepted only if the server did not advertise DPoP.

11. **`src-tauri/src/vault_tokens.rs:36` and `src-tauri/src/services.rs:1260,2070` — `medium`** — Both `vault_tokens::read` and `services::read_json` swallow JSON parse failures via `unwrap_or_default()`, causing the next `vault_tokens_put` or `token_set` write to overwrite all stored entries with an empty map.
    - Fix: Return an error and preserve the existing file untouched whenever a non-empty token file fails JSON deserialization.

12. **`src/vault/parachute.ts:87,91` — `medium`** — `mayHold()` accepts any `*.parachute.computer` subdomain for `CLOUD`, rather than pinning Cloud bearer tokens to `bound_origins` or an explicit allowlist of vault hosts.
    - Fix: Restrict `mayHold()` for `CLOUD` to origins listed in `bound_origins` or an explicit allowlist of vault hostnames.

13. **`src-tauri/src/services.rs:1790` — `low`** — `Broker::program_http` returns `Self::answer(res).await` without redacting the active access token (lower impact than `Auth::Token` because the token is DPoP-bound to a native key).
    - Fix: Strip `range` and pass the active program access token to `Broker::answer_without` in `program_http`.

14. **`src-tauri/src/door.rs:694,696,721` — `low`** — After `host_only()` unsets `Domain`, non-Android `plant_cookie()` calls `c.set_domain(origin.host_str()...)`; the comment relies on libsoup keeping it host-only, which can widen cookies to subdomains on WKWebView or WebView2.
    - Fix: Verify host-only cookie semantics on WKWebView and WebView2 and avoid setting `Domain` where platform cookie APIs accept a target URL directly.

15. **`src-tauri/src/updates.rs:274-276` — `low`** — Android's `pick()` accepts a missing or `null` `sha256` field, skipping feed checksum verification before handing the APK to Android's installer (relying on TLS and APK signing).
    - Fix: Require a valid 64-character hex `sha256` in `pick()` for release/non-debug update feeds.

16. **`src-tauri/src/oauth2.rs:770-771` and `src-tauri/src/techne_oauth.rs:1047` — `low`** — `oauth_prepare` accepts any non-empty PAR `request_uri` up to 512 chars without enforcing the `urn:ietf:params:oauth:request_uri:` prefix, and `techne_oauth::is_return` allows `#` fragments (unlike `oauth2::read_return`).
    - Fix: Require PAR `request_uri` values to start with `urn:ietf:params:oauth:request_uri:` and reject `#` fragments in `techne_oauth::is_return`.

17. **`src/views/OAuthCallback.tsx:89,94` — `low`** — Current callers pass app-relative paths, but `OAuthCallback` does not verify that `next.back` is a single-slash same-origin path before calling `markTap()` and `nav()`.
    - Fix: Validate that `next.back` starts with `/` (not `//`) and contains no backslashes before calling `markTap()` or `nav()`.

18. **`src-tauri/gen/android/app/src/main/java/computer/parachute/app/RustWebView.kt:31,34` and `src-tauri/gen/android/app/src/main/java/computer/parachute/app/ShellOnlyMedia.kt:69-70` — `low`** — Android enables geolocation and delegates `onGeolocationPermissionsShowPrompt` straight to wry's client without the app-origin check applied to microphone access, and leaves `javaScriptCanOpenWindowsAutomatically = true`.
    - Fix: Deny geolocation prompts outside `MainFrameOnly.ORIGINS` (or disable geolocation if unused) and set `javaScriptCanOpenWindowsAutomatically = false`.

19. **`src-tauri/gen/android/app/src/main/java/computer/parachute/app/MainFrameOnly.kt:18` (vs `src-tauri/tauri.conf.json:21`) — `low`** — `MainFrameOnly.ORIGINS` keeps `http://tauri.localhost` enabled even though the window config sets `"useHttpsScheme": true`.
    - Fix: Restrict `MainFrameOnly.ORIGINS` to `https://tauri.localhost` when `useHttpsScheme` is true.

20. **`src-tauri/gen/android/app/src/main/java/computer/parachute/app/PushV2.kt:191-192` and `src-tauri/gen/android/app/src/main/java/computer/parachute/app/NotifyService.kt:512-540` — `low`** — `PushV2.signalShown` skips `clean()` on `name`/`label` when `detail != Detail.NONE`, and `NotifyService` accepts incoming relay `EVENT` payloads without verifying the Nostr Schnorr `sig`.
    - Fix: Pass `name` and `label` through `clean()` in `signalShown`, and verify relay event signatures in Rust before displaying notifications in `NotifyService`.

21. **`src-tauri/src/lib.rs:424-426,462` and `src/applet/srcdoc.ts:3,12` — `low`** — `NO_RTC` does not neutralize WebRTC inside child `srcdoc` frames, and on iOS WebRTC stays enabled when the private WKPreferences selector is absent (the self-test downgrades the device to `approved-code` only).
    - Fix: Keep the `approved-code` gate enforced whenever the child-frame WebRTC check fails, and avoid running untrusted applets on iOS until WebKit provides a public WebRTC disable API.

22. **`packages/surface-render/src/formats/CodeRenderer.tsx:37` and `packages/surface-render/src/markdown/MarkdownView.tsx:493` — `low`** — Both components pass the `highlight` hook's return string to `dangerouslySetInnerHTML`; defaults escape safely and no current caller passes a highlighter, but any future caller returning unsanitized HTML introduces XSS.
    - Fix: Return structured token spans rendered as React nodes from `highlight` (or sanitize HTML output with a strict allowlist inside both components).

## Verified Strengths (No Finding)

- Applet frames (`src/views/Embeds.tsx`, `src/applet/selftest/ProbeFrame.tsx`, `packages/applet-host/src/main.ts`) use `sandbox="allow-scripts"` (no `allow-same-origin`, `allow-forms`, `allow-popups`, or `allow-top-navigation`), strict `FRAME_CSP` (`connect-src 'none'; frame-src 'none'`), `NO_DEVICES`, `referrerPolicy="no-referrer"`, and `e.source` checks.
- `packages/surface-render/src/rich/kit/dom.js` and `mount.js` avoid `innerHTML` and restrict links to `https:`, `mailto:`, and `geo:`; `RichNoteView.tsx:185-196` checks `u.origin === window.location.origin` before navigating.
- `src/services/notifyLink.ts` validates `parachute://notify` applet paths with strict regexes and checks `launchWord` for control/bidi characters.
- `src/services/programSignIn.ts` binds tokens to a non-exportable WebCrypto ES256 DPoP key and verifies `there.origin === new URL(o.pds).origin` on the challenge `htu`.
- `src-tauri/src/door.rs:294` and `src-tauri/src/techne_oauth.rs:518` disable automatic redirects (`reqwest::redirect::Policy::none()`); `src-tauri/src/oauth2.rs:429-448` rejects `#` fragments, duplicate query params, and unexpected redirect bases.
- `src/vault/sharing.ts:359,390,404` uses `credentials: "omit"` for invite look/join and `credentials: "include"` only when `at === window.location.origin` for accept.
- `src/shell/device.ts:27` and `src/shell/frameDeps.ts:306` pass `noopener,noreferrer`; `src/shell/device.ts:39` uses `redirect: "error"`.
- `src/views/OAuthCallback.tsx` clears spent callback URLs from history on error (`replaceState`), and `PendingApprovalError.approveUrl` is checked with `onOrigin` in `src/vault/oauth.ts:318`.
- `src/services/e2eNative.ts` is imported only from `src/services/native.ts` for e2e test builds (plus `src/links/LinksIn.tsx` comment reference).

## Skipped or Partially Audited

- **`@openparachute/surface-client` internals**: `node_modules/@openparachute/surface-client` is not installed in this worktree, so its OAuth helpers, token storage, `PendingApprovalError.approveUrl` validation, and internal `fetch` redirect behavior were not verified.
- **`src/applet/modules/vault.ts` (lines 801–2836) and `src/applet/modules/vaults.ts` (lines 801–1943)**: only searched for risky keywords rather than read in full.
- **`src/applet/kits/frameKit.ts` (tail ~lines 1420–1460)**: read stopped at the 46 KB byte limit.
- **`src-tauri/src/services.rs` (lines 2371–3480)**: unit tests skipped; `token_set` and core `Broker` paths were verified.
- **`src-tauri/src/notify.rs`**, **`src-tauri/src/pairing.rs`**, **`src-tauri/src/media.rs`**, **`src-tauri/src/recorder.rs`**, **`src-tauri/src/pin.rs`**, **`src-tauri/src/keyring.rs`**, **`src-tauri/src/approve.rs`**, **`src-tauri/src/approvals/`**: not read in full (or skipped).
- **`src-tauri/src/files.rs`** (`UIFileSharingEnabled=true` in `src-tauri/gen/apple/parachute_iOS/Info.plist` exposes `document_dir` via Files; only confirmed `save()` writes user-initiated exports there, not token stores).
- **`services/carddav/`**, **`services/push-gateway/`**, **`tools/`**, **`scripts/`**, and `applets/` (beyond grep hits): out of scope or skipped.
- **Prior-session reads not re-opened after context compaction**: `src-tauri/src/saved.rs`, `src-tauri/src/outbox.rs`, `src-tauri/src/forget.rs`, `src-tauri/src/pictures.rs`, `src-tauri/src/key.rs`, `src-tauri/capabilities/*.json`, `src-tauri/gen/android/app/src/main/AndroidManifest.xml`, `network_security_config.xml`, `data_extraction_rules.xml`, `KeptSecrets.kt`, `Ipc.kt`, `FilesPlugin.kt`, `UpdatePlugin.kt`, `UnlockPlugin.kt`, `NotifyPlugin.kt`, `PushPlugin.kt`, `MessageNotices.kt`, `public/sw.js`, `src/applet/frame.tsx`, `src/applet/session.ts`, `src/applet/modules/app.ts`, `src/shell/frameBridge.ts`, `src/shell/FrameHost.tsx`, `src/shell/frameDoc.ts`, `src/links/*` were reviewed earlier in the session; no findings from those un-reopened files are cited above.
