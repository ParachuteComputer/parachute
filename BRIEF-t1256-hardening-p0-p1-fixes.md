# T-1256 Security Hardening Pass: Fix P0-1, P1-1..P1-4, P2-2 & Doc Paper Cuts on `mts/t-1256-ppaqywom` (`ParachuteComputer/parachute`, Prepare-Only Branch)

## Context
Two independent Gemini adversarial audits of our integrated `T-1256` branch (`mts/t-1256-ppaqywom`, HEAD `4c9b8228`) just verified existing-user compatibility as 100% clean AND uncovered **1 P0 + 4 P1 cross-slice security seams** (`git show mts/run-wkz9gpx9:docs/audits/2026-12-19-t1256-combined-security-and-compat-audit.md`) plus **3 P1 doc paper cuts** (`git show mts/run-blgrgc0f:docs/audits/2026-12-19-t1256-slice1c-craft-rescore-and-frame-sim.md`).
All of these are unambiguous correctness/security fixes orthogonal to Aaron's 4 product decisions — let's land every single one cleanly on top of `4c9b8228` before PRs are cut!

## Goal
On this prepare-only branch of `ParachuteComputer/parachute`:

1. **Start cleanly from `mts/t-1256-ppaqywom`:**
   - Run `git merge --ff-only mts/t-1256-ppaqywom` (confirm HEAD is `4c9b8228`).
   - Read the full P0/P1 findings from `git show mts/run-wkz9gpx9:docs/audits/2026-12-19-t1256-combined-security-and-compat-audit.md` and the top-3 doc paper cuts from `git show mts/run-blgrgc0f:docs/audits/2026-12-19-t1256-slice1c-craft-rescore-and-frame-sim.md`.

2. **Fix all 6 verified security/correctness findings (with regression tests for every single one!):**
   - **`P0-1` — Sealed frame preview banner collapses to `0px` (`src/shell/FrameArea.tsx`, `src/styles.css`):**
     - Toggle a dedicated root class `frame-preview-showing` on `document.documentElement` in `useLayoutEffect` inside `FrameArea.tsx` while `previewing` is true (with cleanup on unmount/exit, never sharing `update-showing` with `FootLine.tsx`!).
     - Add `:root.frame-preview-showing` to `src/styles.css` where `--update-h: 44px` is set, AND add `:root.keyboard-up .update-line.frame-preview-line { display: flex; }` so the untrusted-preview warning and **Back to its card** button stay visible even with the soft keyboard up!
     - Add a unit test verifying `document.documentElement.classList.contains("frame-preview-showing")` toggles cleanly on enter/exit/unmount, AND verify in real CSS/Chromium (e.g. a bench/Playwright or CSS test) that `.frame-preview-line` is non-zero height and clickable!
   - **`P1-1` — Hostile `Bar` watchdog evasion (`src/shell/FrameHost.tsx`, `src/shell/frameDoc.ts`):**
     - In `FrameHost.tsx`, ignore duplicate `{ pf: 1, hello: 1 }` messages once `heard.current` is already true (`if (heard.current) return;`) so a hostile `Bar` cannot spam `hello` to re-arm `WATCHDOG_MS` or trigger repeated `tell()`/`sendLook()` dispatches.
     - In `frameDoc.ts` `BAR_SLOT`, capture `parent.postMessage` before frame code executes and gate the heartbeat on `#root` having rendered child nodes (`document.getElementById("root")?.childNodes.length > 0`).
     - Add unit tests proving duplicate `hello` is ignored and doesn't re-arm the watchdog or re-send `tell()`/`sendLook()`.
   - **`P1-2` — `sheetFrameShown()` watchdog parity (`src/shell/FrameHost.tsx`):**
     - Call `useLayoutEffect(() => sheetFrameShown(), [])` inside `BarHost` (which embeds `sheetCssNow()`).
     - In `FrameHost`, guard `sheetFrameShown()` on `visible && !preview` (`[visible, preview]`) so a hung previewed frame never wrongly blames the user's kept stylesheet!
     - Add unit tests covering both cases.
   - **`P1-3` — Harden `stillSvg()` & `isStillDataImage()` (`src/theme/sheet.ts`, `src/theme/sheet.test.ts`, `src/theme/sheet.cases.ts`):**
     - In `isStillDataImage()`, bind declared MIME type to its own magic bytes (`image/png` -> PNG magic only, `image/jpeg` -> JPEG magic only, `image/webp` -> WebP magic only; NEVER allow `image/svg+xml` to pass via PNG/JPEG/WebP branches!).
     - In `stillSvg()`, reject ALL 7 verified bypasses + `<filter>`/`<fe*>` paint bombs:
       1. `<\?xml-stylesheet` (and any `<?xml` declaration not at the start after optional BOM/whitespace)
       2. `(?:[\s/])style\s*=`
       3. `(?:[\s/])(?:xlink:)?href\s*=`
       4. `url\s*\(`
       5. `&#` (numeric/hex entity encoding tricks)
       6. `[\s/]on[a-z]+\s*=` (slash separator bypass like `<svg/onload=...>`)
       7. `data:` header `;charset=` parameter if present and not `utf-8` / `us-ascii`
       8. `<filter` / `<fe[a-z]` elements (SVG blur paint bombs, P2-1)
     - Also count bare `@layer` statements toward `SHEET_MAX_RULES` (or cap total statements cleanly, P2-1).
     - Add regression tests in `src/theme/sheet.test.ts` / `sheet.cases.ts` for EVERY SINGLE ONE of the 7 verified probes + `<filter>` + bare `@layer` flood, confirming `checkSheet()` cuts/rejects all of them!
   - **`P1-4` — `asksFirst(from)` on `home.start` (`src/shell/frameDeps.ts` + tests):**
     - Wrap `home.start` in `confirmed(from, ...)` when `asksFirst(from)` is true, and change `from === "built-in"` on `chooseStart` to `!asksFirst(from)` so a stylesheet dressing the built-in frame cannot lure a tap into changing the start applet without shell confirmation!
     - Add a unit test verifying `home.start` requires confirmation when `sheetRunsNow()` is true (and works normally when `sheetRunsNow()` is false on the built-in frame).
   - **`P2-2` — Clear `here.kept` when switching to a sheet-less bundled Look (`src/theme/store.ts` + tests):**
     - In `keepOnce()`, when switching to a look with no stylesheet (`vault && !next.sheet && next.source !== "note"`), clear `here.kept` for `vault` after `keepLookOnClient` succeeds so a stale hash can't silently re-activate later!
     - Add a unit test verifying switching from a kept stylesheet to a bundled Look clears `here.kept`.

3. **Fix the 3 P1 doc paper cuts (`docs/LOOK.md`, `docs/WRITE-AN-APPLET.md`, `docs/CHANGE-YOUR-FRAME.md`):**
   - `docs/LOOK.md`: state explicitly that theme fields live in the vault record's `fields`/`metadata` (NOT YAML frontmatter, which is ignored), and list the stable kit CSS selectors beyond the 3 examples.
   - `docs/WRITE-AN-APPLET.md`: update the date-rule warning to mention `.getFullYear()`, `.getMonth()`, `.getDate()`, `.getMinutes()`, `.getSeconds()`, and `.toISOString().slice(...)` (recommending `when.ymd(t).slice(0, 7)`).
   - `docs/CHANGE-YOUR-FRAME.md`: note the `import { Bar as ScreenBar } from "@parachute/frame"` alias when also exporting `export function Bar()`, note that `useTheme()` is not exported from `@parachute/frame`, and clarify `Bar`'s allowed navigation (`<Link to={p.href}>` / `nav.go`).

## Scope & Hard Boundaries
- **Prepare-only on your branch of `ParachuteComputer/parachute` (FF from `mts/t-1256-ppaqywom`).** Do NOT push, do NOT open a PR, do NOT deploy.
- **No network calls.** Use local offline npm cache (`npm ci --offline --ignore-scripts`) if needed; leave `package-lock.json` untouched.
- **Secrets & machine safety:** Never read/print secrets or `.env`. Never restart Hermes gateway, `parachute-core`, or Buzz relay. No Docker commands or unfiltered `pkill`.

## Acceptance
Before finishing, ALL of the following must exit `0`:
1. `npm run catalogue -- --check` (all generated files fresh)
2. `npm run typecheck`
3. `npx vitest run` (all 311+ files / 3,940+ tests green; rerun any unrelated load flake alone to verify)
4. `npm run build`
5. `npx playwright test -c playwright.bench.config.ts --workers 2` (all 158+ bench & Chromium stylesheet tests green!)
6. `git merge-tree --write-tree HEAD <branch>` against `mts/t-1137-s1pfnda2`, `mts/t-679-lx1qlri7`, `mts/t-1117-hdosyva7`, and `mts/t-601-2w6o6r0t` -> ALL exit `0` (CLEAN)!
7. Fresh `/code-review` pass on `4c9b8228..HEAD` with every finding resolved, and clean `git status`.

## Recovery
- Commit after each logical unit (P0-1 + P1-1 + P1-2, P1-3 + P2-1 sheet hardening, P1-4 + P2-2 + docs, review fixes). Do not weaken any existing test or `compat.fixture.json`.

## Return
End with the standard structured report:
- **status:** completed / blocked / failed
- **summary:** all 6 security/correctness fixes + 3 doc fixes landed and verified
- **artifacts:** branch/commit SHA and `git diff --stat 4c9b8228..HEAD`
- **checks:** `catalogue --check`, `typecheck`, `vitest`, `build`, Playwright bench, 4-way `merge-tree`, `/code-review`
- **open:** any remaining notes
- **ripples:** exact files touched
