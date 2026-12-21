# Brief: T-1256 — Fix 3 deterministic Playwright CI failures on App PR #439

Task: T-1256
Room: #parachute
Kind: build
Repo: /home/agi/Code/wt/t1256-pr (branch `uni/t1256-app-customization-kit-v25`, HEAD `15cb9c1f`)

## Context

App PR #439 (`https://github.com/ParachuteComputer/parachute/pull/439`, targeting `next`) finished CI with 10/15 green (`linux`, `services`, `push`, `applet-host`, `applet bench`, etc.) and **all four web e2e jobs failing on the exact same 3 Playwright tests** (GitHub Actions run `50706965915`, commit `15cb9c1f`):

1. **`e2e/frame.spec.ts:294`** — `sealed frame preview banner keeps full height and stays visible with the keyboard up`
   - Failure: `expect(page.getByRole("region", { name: /frame asks to run/ })).toBeVisible()` passed at line 297, then `page.getByRole("button", { name: "Preview it first" }).click()` timed out after 30s at line 299 (`waiting for getByRole('button', { name: 'Preview it first' })`).
2. **`e2e/look.spec.ts:81`** — `the base leaves the kit's parts alone: a pressable row wraps and stays square, a tab and a field keep their size`
   - Failure at line 89: `.pa-finput` height was **`44`** (`Expected: < 34`, `Received: 44`).
3. **`e2e/parts.spec.ts:13`** — `Applets leads to the parts, drawn live by the kit in the applet frame, and to your own components; Back returns to Applets`
   - Failure at line 24: `expect(frame.locator("section.parts-part")).toHaveCount(CATALOGUE.length + LAYOUT.length + 1)` — `Expected: 71`, `Received: 79`.

(Also seen as flaky on 2 of 4 jobs: `e2e/flightmode.spec.ts:91` textbox didn't clear within 5s after Save, and `e2e/vaultpage.spec.ts:139` on 1 of 4 jobs. Do not widen scope for flakes unless you spot an obvious regression caused by `T-1256`.)

Note: `frame.spec:294` and `look.spec:81` also reproduced on the pre-font base `beada4b3`, so all three originate in the `T-1256` customization/Kit v2.5 changes, not the font-bundling commit `517f3c6d..15cb9c1f`.

## Goal

Find the true root cause of each of the 3 failing Playwright tests, fix the code or test properly (root cause, never blind test weakening — preserve existing users' expectations and security/UX invariants), verify all 3 specs pass locally against a real local hub plus `typecheck`, `vitest`, and `catalogue --check`, and commit cleanly on `uni/t1256-app-customization-kit-v25`.

## Do

1. **Diagnose each failure from source + git history against `origin/next` (`701935c0`):**
   - `e2e/frame.spec.ts:294`: check what changed in the `"frame asks to run"` card / preview button label or conditional rendering in `FrameHost` / frame preview flow. Fix the regression if the button disappeared unintentionally, or update the test/label only if Aaron's approved T-1256 copy intentionally renamed/changed it (and document why).
   - `e2e/look.spec.ts:89`: check why `.pa-finput` went from `< 34px` to `44px` (CSS diff vs `origin/next` — e.g. did a base rule or global `min-height: 44px` leak into `.pa-finput`, or did Kit v2.5 intentionally raise `.pa-finput` to a 44px touch target?). If the base leaked into kit parts, fix the CSS scoping/layer so the base leaves kit parts alone! If Kit v2.5 intentionally made `.pa-finput` 44px, verify all looks/densities and update the assertion cleanly with rationale.
   - `e2e/parts.spec.ts:24`: inspect the 8 extra `section.parts-part` elements (`79` vs `71`). Compare `src/kit/catalogue.ts` (`CATALOGUE` / `LAYOUT`), `applets/parts.tsx`, and `scripts/sync-applet-parts.ts` / `npm run catalogue -- --check` (and note paired Core PR #327 if anything affects the catalogue!). Fix the mismatch cleanly at the source (either include the 8 entries in `CATALOGUE`/`LAYOUT` if missing, or fix duplicate/extra rendering in `parts.tsx`, or fix the count formula if a new section group was intentionally added).

2. **Check ripples before finalizing:**
   - Remember Core PR #327 (`ParachuteComputer/parachute-core#327`) is paired with App PR #439 and already 6/6 green. Avoid any change that desyncs the generated catalogue/contract files unless truly required — if a Core change is strictly needed, stop and report it clearly under `open`!
   - Keep `src/theme/fonts/*.woff2`, `public/licenses/`, and `package-lock.json` untouched.

3. **Verify:**
   - Reuse `/home/agi/Code/wt/wknd/capabilities/app/node_modules` temporarily if `node_modules` is absent, and **remove any temp symlink before committing** (never commit `node_modules`).
   - Run `npm run typecheck`, `npx vitest run`, `npm run catalogue -- --check`, and `npm run build` (if CSS/UI code changed).
   - Run Playwright against a local real hub (`parachute-core` from bun cache, unused port e.g. `E2E_PORT=4297`, `phone` project) for `e2e/frame.spec.ts`, `e2e/look.spec.ts`, `e2e/parts.spec.ts` (plus `e2e/lookfonts.spec.ts` if any shared theme/frame CSS changed).
   - Verify `git status` is clean, no untracked temp files, no `node_modules`, and commit on `uni/t1256-app-customization-kit-v25`.

## Boundaries

- **Do NOT push to origin, merge, promote to `next`/`main`, or deploy.** (Coordinator reviews the commit and pushes to PR #439.)
- **Do NOT restart the Hermes gateway, `parachute-core`, or Buzz relay.**
- **Docker is shared production:** unique container names/labels if ever used; never run unfiltered `docker kill/stop/rm`, global `docker prune`, or broad `pkill`.
- **No secrets, `.env` contents, or private journal text in output or commits.**
- **Client code uses `/api/records`:** do not introduce `/api/notes` calls.
- Work exclusively inside `/home/agi/Code/wt/t1256-pr`.

## Acceptance

- All three specs (`e2e/frame.spec.ts:294`, `e2e/look.spec.ts:81`, `e2e/parts.spec.ts:13` — in fact the full three spec files) pass locally against a real hub (`phone` project).
- `npm run typecheck`, `npx vitest run`, and `npm run catalogue -- --check` pass cleanly (and `npm run build` if app code changed).
- Root cause of each of the 3 failures is explained plainly (code bug vs intentional Kit v2.5 change) and matches the diff.
- Single clean commit (or small reviewable commits) on `uni/t1256-app-customization-kit-v25` with clean `git status` and no leftover `node_modules` symlink.
- No desync introduced with paired Core PR #327.

## Recovery

- If a local real hub binary cannot run on a free port, run the affected unit tests + static diagnosis, save exact stderr, and report `status: blocked` with the root cause and proposed fix.
- If fixing `e2e/parts.spec.ts` or `.pa-finput` reveals a breaking contract change requiring Core PR #327 edits, do NOT edit Core; commit only the safe independent fixes (or stop cleanly) and report what Core change is needed.

## Return

Return structured JSON with:
- `status`: `completed` / `blocked` / `failed`
- `summary`: plain-language root cause and fix for each of the 3 failures
- `artifacts`: commit SHA(s), changed files
- `checks`: exact commands run and pass/fail counts (especially the 3 Playwright spec files)
- `open`: anything left (e.g., whether Core PR #327 needs any touch, or notes on `flightmode.spec.ts:91`)
- `ripples`: what else the fix touches (docs, Core PR #327 compatibility, other tests)
