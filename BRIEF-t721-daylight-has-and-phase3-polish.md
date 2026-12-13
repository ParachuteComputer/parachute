# T-721: Daylight DC-1 old-WebView CSS `:has()` fix + Phase 3 follow-ups

## Outcome
Open a clean PR against `next` in `ParachuteComputer/parachute` (do not merge) that closes three concrete defects surfaced by T-721 Phases 1–3:

1. **Daylight DC-1 (Chromium <105 WebView) `:has()` kit CSS defect — clear `KNOWN_HAS` in `src/kit/oldWebviewCss.test.ts` to zero:**
   - The applet bench (`walkthrough/t721-bench/WALKTHROUGH.md` + `src/kit/oldWebviewCss.test.ts`) caught 12 unguarded `:has()` selectors across `src/kit/parts.css` (11) and `src/kit/frameCss.ts` (1) that Chromium <105 (Daylight DC-1, Android WebView 100) drops whole. Today, text-only rows sit 50px in behind an empty mark column (`walkthrough/t721-bench/02-vault-daylight-dc1-old-webview.png`), hairlines run under marks, lists under tabs keep a double top border, `>` chevrons crowd the aside, and `Page` / plain-frame body margins drop.
   - Replace those `:has()` layout dependencies with explicit classes emitted by the React kit (`src/kit/parts.tsx`, `src/kit/screen.tsx`) and a tiny mount/frame hook where needed (following the existing `pa-has-dock` pattern in `src/kit/screen.tsx:141`), while flipping `.pa-row` to default to its 2-column text-only layout (`minmax(0, 1fr) auto`) and expanding to 3 columns on `.pa-has-mark` / `.pa-list.pa-has-marks` so even hand-written HTML rows never get stuck with an empty 50px indent on old WebViews.
   - If you keep any progressive-enhancement `:has()` fallback for raw non-React HTML applets, wrap it inside `@supports selector(:has(a))` so Chromium <105 cleanly skips the block and `unguardedModernCss()` reports zero unguarded uses.
   - Remove every resolved entry from `KNOWN_HAS` in `src/kit/oldWebviewCss.test.ts` (target: empty `KNOWN_HAS`, zero unguarded `:has()` / `color-mix()` / `light-dark()` / `dvh`/`svh`/`lvh` across `head`, `embed`, `note`, `failure`, and all 3 looks).
   - Run the applet bench (`npm run bench` or `npx playwright test -c playwright.bench.config.ts`) and verify visually (with fresh screenshots in `walkthrough/t721-daylight-fix/`) that `webview=old` on `daylight` renders text-only rows flush left with zero 50px indent and matches modern Chromium visually across the 3×3×3 matrix.

2. **Fix external-vault applet pin edge case in `bringThingIn` (`src/shell/frameDeps.ts`):**
   - Flagged during T-721 Phase 3 (`#401`): in `src/shell/frameDeps.ts`, `bringThingIn(vault, noteId)` pins `code: e.keys.html`. If an external vault's applet was discovered while its `from "./..."` imports could not be read (offline / unresolved imports), `e.keys.html` holds the plain code hash rather than the full resolved hash, so once imports resolve later, both its screen and its embed immediately say `changed` until the person allows it again.
   - Inspect how `discovery.ts` / `resolveImports.ts` / `frameDeps.ts` compute `e.keys.html` and track unresolved imports. Fix `bringThingIn` so bringing in an external applet whose imports could not be read either resolves them cleanly first or refuses with a clear, plain-English error instead of writing a broken pin that flips to `changed` on the next online read. Add unit tests covering both resolved and unresolved import cases.

3. **Eliminate superlinear regex paths in App's `src/applet/check.ts`:**
   - Core PR #291 (`ParachuteComputer/parachute-core#291`) found that `/^\s*import\s*([^;]+?)\s*from\s*["'][^"']+["'];?/gm` and related regex scans in applet checking can take quadratic/superlinear time on crafted inputs (e.g., long lines with `import ` and no `;` or `from`).
   - Audit `src/applet/check.ts` (especially line 52 and all regexes in `src/applet/check.ts` and `src/applet/imports.ts`) and rewrite any superlinear regex to linear time (matching Core PR #291's bounded/linear scan — e.g. capping or scanning per statement without catastrophic backtracking across newlines/long lines). Add fast adversarial unit tests proving pathological inputs complete in well under 50ms.

## Context
- Repo: `ParachuteComputer/parachute`, base branch `next` (currently `4f72d9df`, carrying Phase 0a `#397`, Phase 2 Bench `#400`, and Phase 3 Composition `#401`).
- Key files to read first:
  - `src/kit/oldWebviewCss.test.ts` and `src/kit/oldWebviewCss.testlib.ts`
  - `src/kit/parts.css`, `src/kit/parts.tsx`, `src/kit/screen.tsx`, `src/kit/frameCss.ts`, `src/kit/frameCss.test.ts`
  - `walkthrough/t721-bench/WALKTHROUGH.md`
  - `src/shell/frameDeps.ts` (around line 192 `bringThingIn`), `src/applet/discovery.ts`, `src/applet/resolveImports.ts`, `src/applet/embeds.ts`
  - `src/applet/check.ts`, `src/applet/check.test.ts`, `src/applet/imports.ts`
  - `docs/BENCH.md` and `docs/WRITE-AN-APPLET.md` (check if any doc mentions the `KNOWN_HAS` defect or class names)
- Existing visual/design guidance: keep Parachute's calm, high-contrast Daylight aesthetic (`ui-taste`); no unnecessary animations; keep every change minimal, clean, and self-contained.
- Core 0.9 compatibility note: remember `next` also runs `applet-bench` and `shell`/`web` CI jobs; keep `src/kit/parts.css` and `src/kit/frameCss.ts` lean (Phase 3's `src/kit/frameCss.test.ts` checks frame head byte budgets and font/CSS slimness — make sure those budgets stay green!).

## Boundaries
- Base branch is `next`. Open a PR against `next`; **do NOT merge** it, **do NOT push to `main`**, and **do NOT deploy** anything or touch Aaron's devices/vaults.
- Never restart the Hermes gateway, `parachute-core`/`parachute-hub`, or Buzz relay.
- Docker is shared production; do not run Docker commands or unfiltered `pkill`.
- Never print or commit keys, tokens, `.env` contents, or personal hostnames/paths.
- Never weaken or disable `oldWebviewCss.test.ts`, `frameCss.test.ts`, `vocabulary.test.ts`, or `pageSeal.test.ts` to get green — actually fix the selectors and keep every guard intact.
- Run long commands and subagents in the foreground; do not end your turn while work is unfinished.

## Recovery
- If `npx vitest run` full suite hits unrelated load timeouts in `upload.test.ts` or `macVersion.test.ts`, pass `--maxWorkers=3` and re-verify the touched suites individually; report exact counts.
- If Playwright bench fails to find browsers, check `PLAYWRIGHT_BROWSERS_PATH` or existing Chromium caches used by `playwright.bench.config.ts` and report clearly if blocked.
- Leave no background servers or stray processes running on exit.

## Acceptance
1. `KNOWN_HAS` in `src/kit/oldWebviewCss.test.ts` is empty (or if any single selector genuinely cannot be expressed without `@supports selector(:has(a))`, it is wrapped in `@supports selector(:has(a))` with a real fallback that works on Chromium 100 — zero unguarded `:has()`).
2. All 12 old-WebView issues (text-only row 50px indent, row hairlines under marks, action-row hairlines under marks, `Page` body margin/ground, plain-frame column padding/margin, list-under-tabs double border, `>` chevron padding) work cleanly on Chromium <105 (`webview=old`) AND modern Chromium without regressing `frameCss.test.ts` budgets.
3. Fresh bench verification run (`npx playwright test -c playwright.bench.config.ts` and `npm run bench` screenshots in `walkthrough/t721-daylight-fix/WALKTHROUGH.md`) confirming `webview=old` on `daylight` has no 50px indent and passes the full 3×3×3 matrix.
4. `bringThingIn` handles unresolved external applet imports cleanly with unit tests covering both resolved and unresolved cases.
5. `src/applet/check.ts` (and `imports.ts` if affected) runs in linear time on adversarial inputs, proven by unit tests completing in <50ms.
6. `npx tsc -b --noEmit`, `npm run build && scripts/no-test-signer.sh dist`, `npm run catalogue -- --check`, touched Vitest suites (including `oldWebviewCss.test.ts`, `frameCss.test.ts`, `check.test.ts`, `vocabulary.test.ts`, `pageSeal.test.ts`, and `bringThingIn` tests), and full `npx vitest run --maxWorkers=3` pass cleanly.
7. PR opened against `ParachuteComputer/parachute` `next` with a clear description, and a complete **ripples** table (place, what it said, what now) covering docs, bench walkthroughs, tests, and any CSS consumers.

## Return
End with the standard report:
- **status:** completed / blocked / failed
- **summary:** what changed, in plain words
- **artifacts:** PR URL, branch, head commit SHA, walkthrough screenshots path
- **checks:** every command run and exact pass/fail counts
- **open:** any risks, unverified items, or follow-ups with owner
- **ripples:** table of every other place touched or checked (docs, tests, CSS sheets, bench)
