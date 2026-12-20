# T-1256 Slice 1c: Close the Final Kit v2.5 Craft-Bar Gaps Found by the 5-Applet Re-Benchmark (`ParachuteComputer/parachute`, Prepare-Only Branch)

## Context
The Kit v2.5 live 5-applet re-benchmark (`mts/t-1256-rb6n39x9`, commit `0ba1856d`, `docs/audits/2026-12-19-t1256-kit-v25-craft-benchmark.md`) proved Kit v2.5 eliminated 600–1,000 lines of hand-rolled SVG and passed 180/180 bench cells + real saves across all 5 applets — scoring **23.2 / 30** (Morning Dashboard 25, Budget Pulse 25, Project Board 23, Reading Shelf 22, Habit Rhythm 21).

It also identified the exact 6 small Kit / recipe / bench refinements that will push ALL FIVE applets cleanly past the 24+/30 Claude Artifacts craft bar without breaking backwards compatibility.

## Goal
On this prepare-only branch of `ParachuteComputer/parachute`:

1. **Start cleanly from `mts/t-1256-rb6n39x9`:**
   - Run `git merge --ff-only mts/t-1256-rb6n39x9` (confirm HEAD is `0ba1856d`).
   - Read `docs/audits/2026-12-19-t1256-kit-v25-craft-benchmark.md` in full (especially "Where Kit v2.5 held them back", "The bench", and "What would close the gap next").

2. **Close all 6 surgical Kit v2.5, Recipe & Bench gaps (strictly additive & backwards-compatible!):**
   - **1. `Lead` polish & second opening (`src/kit/parts-compose.tsx`, `src/kit/parts.css`, `src/kit/catalogue.ts`):**
     - Add an opt-in `plain` / surface-less mode on `Lead` (so applets aren't forced into a tinted hero box every time) and place `Lead`'s `media` cleanly beside the figure on phone width instead of stacking wastefully.
     - Ensure `SCREENS.md` shows at least one opening that isn't a tinted card!
   - **2. `Bars` & `Trend` chart clarity (`src/kit/parts-charts.tsx`, `src/kit/parts.css`):**
     - Show formatted values cleanly on/beside `Bars` bars (and honour `tone: "neutral"` cleanly wherever `Tone` is accepted!).
     - Add `formatX` / clean tick thinning on `Trend` so dense x-axis labels never crowd, and make series end labels crisp without overlapping.
   - **3. `Days`, `Month` & `Board` visual refinement (`src/kit/parts-compose.tsx`, `src/kit/parts.tsx`, `src/kit/parts.css`):**
     - Honour `tone` cleanly on `Days`, `Month`, and `Bars` (including `neutral` without silently dropping it).
     - Style `Month`'s selected day as a crisp outline (so it never clashes with today/marks in Daylight or Light/Dark).
     - Lighten `Board` containment (avoid heavy nested card-in-panel boxes, support optional card `tone`, slightly clearer card title legibility, and a subtle horizontal-scroll edge cue on phone width).
   - **4. Daylight outline restraint (`src/kit/parts.css`):**
     - Trim redundant Daylight borders where a wrapper surface isn't content of its own, and unify `List` rule weights so Daylight reads calm and editorial rather than boxy (keeping >=4.5:1 contrast and 153/153 bench cells green!).
   - **5. Recipe, `parachute.d.ts`, `when` & `--craft` polish (`src/kit/when.ts` or wherever `when` lives, `src/kit/craft.ts`, `applets/parachute.d.ts`, `docs/WRITE-AN-APPLET.md`, `docs/PARTS.md`):**
     - Document `useTheme()` keys accurately in `applets/parachute.d.ts` and `docs/WRITE-AN-APPLET.md` / `docs/PARTS.md`.
     - Add `when.monthShort` and `when.weekday` (and make `when.stamp()` without args safe or clearly typed!).
     - Fix `Record.updatedAt` / `if_updated_at` typing friction in `applets/parachute.d.ts` cleanly if appropriate (or document the exact null-safe pattern).
     - Fix `check-applet --craft` (`src/kit/craft.ts`) so a primary button inside a `Drawer` is NOT falsely flagged as a second page-level primary button, and `SCREENS.md`'s Board screen passes `--craft` cleanly!
   - **6. Fix the 2 genuine `fakeV34` bench vault bugs (`src/vault/fakeV34.testlib.ts` + tests):**
     - Fix the 61st-write clock overflow (`10:00:60.000Z` -> `NaN`!) by using proper `Date` arithmetic (`new Date(baseMs + seq * 1000).toISOString()`).
     - Implement basic `fields` filtering (`exists`, `eq`, `gte`, `lte`) on `fakeV34`'s list/query handler so applets using server-side field filters work accurately on the bench! (Add unit tests for >65 writes + field filters!)

3. **Regenerate catalogue & re-verify ALL tests + bench + 5 craft applets:**
   - Run `npm run catalogue` and verify `npm run catalogue -- --check` exits `0`.
   - Re-run `bench/craft/run.ts` on all 5 benchmark applets (regenerating updated PNGs in `walkthrough/t1256-craft-v25/`) and verify all 5 pass `--strict`, `--craft` (now 0 false Drawer warnings!), and 36/36 bench cells + real saves!

## Scope & Hard Boundaries
- **Prepare-only on your branch of `ParachuteComputer/parachute` (FF from `mts/t-1256-rb6n39x9`).** Do NOT push, do NOT open a PR, do NOT deploy.
- **100% File-Disjointness (STRICT):** Do NOT modify:
  - Slice 2/3/4 files: `src/theme/*`, `src/styles.css`, `src/kit/base.css`, `src/kit/frameCss.ts`, `src/views/ThemeSettings.tsx`, `src/views/Settings.tsx`, `src/views/AppletScreen.tsx`, `src/shell/*`, `src/frame/entry.tsx`, `src/applet/frame.tsx`, `src/applet/kits/frameKit.ts`, `src/bridge/protocol.ts`, `docs/THEME.md`, `docs/LOOK.md`, `docs/NAVIGATION.md`
  - Vault / Beta P0 polish (`n7hlb2fx`): `applets/vault/*`, `src/key/*`, `src/views/*`, `src/applet/GrantCard.tsx`
  - Other branches: `README.md`, `CONTRIBUTING.md`, `RELEASE-NOTES.md`, `package.json`, `package-lock.json`, `src-tauri/`, `src/services/*`
- **No network calls.** Use local offline npm cache (`npm ci --offline --ignore-scripts`) if needed; leave `package-lock.json` untouched.
- **Secrets & machine safety:** Never read/print secrets or `.env`. Never restart Hermes gateway, `parachute-core`, or Buzz relay. No Docker commands or unfiltered `pkill`.

## Verification
Before finishing:
1. Run `npm run catalogue -- --check` -> exit `0`.
2. Run `npm run typecheck` -> exit `0`.
3. Run `npx vitest run` -> ALL pass, exit `0` (rerun any unrelated timing flake alone to verify).
4. Run `npx playwright test -c playwright.bench.config.ts --workers 2` -> ALL pass, exit `0`.
5. Run `check-applet --strict` and `check-applet --craft` on all 5 `bench/craft/applets/*.tsx` -> 0 errors!
6. Run `git merge-tree --write-tree HEAD mts/t-1256-ib65lgmd`, `git merge-tree --write-tree HEAD mts/run-n7hlb2fx`, `git merge-tree --write-tree HEAD mts/t-1137-s1pfnda2`, `git merge-tree --write-tree HEAD mts/t-679-lx1qlri7`, `git merge-tree --write-tree HEAD mts/t-1117-hdosyva7`, and `git merge-tree --write-tree HEAD mts/t-601-2w6o6r0t` -> ALL exit `0`!
7. Run a fresh `/code-review` pass on `0ba1856d..HEAD` and fix every finding.
8. Verify `git status` is clean.

## Recovery
- Keep `docs/PARTS.md` under its size test limit (note `8z2ny1g8` reported `36,797 / 37,200` bytes — keep prose crisp or adjust the limit intentionally ONLY if `src/kit/catalogue.test.tsx` / doc test allows it cleanly).

## Return
End with the standard structured report:
- **status:** completed / blocked / failed
- **summary:** all 6 craft-bar refinements landed + fakeV34 fixes + updated 5-applet craft check
- **artifacts:** branch/commit SHA and `git diff --stat 0ba1856d..HEAD`
- **checks:** `catalogue --check`, `typecheck`, `vitest`, Playwright bench, 5-applet strict/craft/save results, `/code-review`, and 6-way `merge-tree`
- **open:** any remaining notes for final Slice 1c + Slice 4/5 integration and Core docs re-sync
- **ripples:** exact files touched (confirming 100% merge-clean with Slice 3/4 and all staged branches)
