# T-1256 Kit v2.5 Live 5-Applet Craft Re-Benchmark & Rubric Proof (`ParachuteComputer/parachute`, Prepare-Only Branch)

## Context
Earlier today (`mts/run-9v2gvvkj`), 5 applets (Morning Dashboard, Reading Shelf, Habit & Energy Rhythm, Budget Pulse, Project Board) were built against Kit v2.3 (`701935c0`) and audited (`git show mts/run-9v2gvvkj:docs/audits/2026-12-19-vault-capture-and-applet-craft-audit.md`). They reached ~80% of the Claude Artifacts bar, blocked mainly by missing chart/layout parts (`Trend`, `Bars`, `Spark`, `Ring`, `Board`, `Timeline`, `Month`, `Section`, `Lead`, `Callout`, `Facts`), missing `fakeV34` bench save/sort/search support, and an overly uniform recipe.

Now **Slice 1a + 1b (`mts/t-1256-8z2ny1g8`, commit `04cad19d`)** has landed **FULL Kit v2.5 (Level 25)** + fixed `fakeV34` bench + composition-first recipe + `docs/SCREENS.md` + `check-applet --craft` + contrast/44px/stillness bench gates!

We want real proof (code, bench screenshots, save verification, and an honest 30-point rubric score) showing how good Kit v2.5 applets actually look and whether any remaining rough edges show up when building all 5 real applets strictly from the new recipe!

## Goal
On this prepare-only branch of `ParachuteComputer/parachute`:

1. **Start cleanly from Slice 1b (`mts/t-1256-8z2ny1g8`):**
   - Run `git merge --ff-only mts/t-1256-8z2ny1g8` (confirm HEAD is `04cad19d`).
   - Read the baseline audit (`git show mts/run-9v2gvvkj:docs/audits/2026-12-19-vault-capture-and-applet-craft-audit.md`) and Fable's 10-question / 30-point rubric (`git show mts/run-f3mmdrk4:docs/design/2026-12-19-deep-customization-and-applet-craft.md` §7.3).

2. **Build all 5 benchmark applets strictly from the Kit v2.5 recipe (`bench/craft/`):**
   - Create `bench/craft/applets/` containing the 5 real applets built ONLY using the published Kit v2.5 recipe (`docs/WRITE-AN-APPLET.md`, `docs/PARTS.md`, `docs/SCREENS.md`, `docs/DESIGN-RULES.md`, `applets/parachute.d.ts`):
     1. `morning-dashboard.tsx` (uses `Lead`, `StatGrid`, `Timeline` / `Section`, quick add)
     2. `reading-shelf.tsx` (uses `Search`, `ChipGroup`, `Card` with cover/media, `Bars` or `Ring` reading goal, interactive save)
     3. `habit-rhythm.tsx` (uses `Ring`, `Month` / `Days`, `List` with `done` check-offs, interactive toggle save)
     4. `budget-pulse.tsx` (uses `Lead`, `Trend` pace line + target, `Bars` category breakdown with over-limit hatching, `Meter`, interactive expense add)
     5. `project-board.tsx` (uses `Board` with `onMove` saving status changes, `Tabs`/`ChipGroup`, `Drawer` detail view)
   - Every applet MUST pass:
     - `npx tsx scripts/check-applet.ts --strict <file>` (0 errors!)
     - `npx tsx scripts/check-applet.ts --craft <file>` (clean craft report!)
     - `npm run bench -- <file>` across Light, Dark, and Daylight on phone, tablet, and desktop (including the new 4.5:1 contrast, 44px touch target, and stillness checks!)
     - Real **save/update test** against the fixed `fakeV34` bench (proving `updateRecord({ if_updated_at })` and `createRecord` actually succeed on the bench, unlike Kit v2.3!).

3. **Capture & Inspect Real Bench Screenshots INSIDE the Worktree (NEVER `/tmp`!):**
   - Render desktop Light, desktop Dark, and phone Daylight screenshots of all 5 applets using the real bench into **`walkthrough/t1256-craft-v25/`** (e.g. `01-morning-dashboard-light.png`, `01-morning-dashboard-daylight.png`, etc. — keep total PNG size reasonable, e.g. 10–15 sharp PNGs across all 5 applets).
   - Visually inspect the rendered screenshots (or check layout/contrast/overflow metrics) and iterate if any applet has visual roughness!

4. **Write the Honest Before-vs-After Craft Benchmark Audit (`docs/audits/2026-12-19-t1256-kit-v25-craft-benchmark.md`):**
   - Score all 5 applets honestly against Fable's 10-question / 30-point rubric (§7.3).
   - Compare directly against the Kit v2.3 baseline (`9v2gvvkj`): lines of hand-rolled SVG eliminated, bench saves working vs. broken, variety of openings (no longer 5 identical StatGrid rows!), Daylight legibility, and any remaining Kit v2.5 or recipe friction discovered!
   - If you find any genuine Kit v2.5 bug while building the 5 applets, **document it cleanly in the audit** — do NOT modify `src/kit/*` on this benchmark branch unless it's strictly a tiny bug fix (keep this branch purely additive under `bench/craft/`, `walkthrough/t1256-craft-v25/`, and `docs/audits/` so it merges cleanly with everything!).

## Scope & Hard Boundaries
- **Prepare-only on your branch of `ParachuteComputer/parachute` (FF from `mts/t-1256-8z2ny1g8`).** Do NOT push, do NOT open a PR, do NOT deploy.
- **Additive only:** write only under `bench/craft/`, `walkthrough/t1256-craft-v25/`, and `docs/audits/2026-12-19-t1256-kit-v25-craft-benchmark.md` (do NOT touch `src/theme/*`, `src/styles.css`, `src/views/*`, `applets/vault/*`, `package.json`, `package-lock.json`, `src-tauri/`).
- **No network calls.** Use local offline npm cache (`npm ci --offline --ignore-scripts`) if needed; leave `package-lock.json` untouched.
- **Secrets & machine safety:** Never read/print secrets, tokens, or `.env`. Never restart Hermes gateway, `parachute-core`, or Buzz relay. No Docker commands or unfiltered `pkill`.

## Verification
Before finishing:
1. Run `npm run typecheck` -> exit `0`.
2. Run `check-applet --strict` and `check-applet --craft` on all 5 applets -> 0 strict errors.
3. Run the bench (`npm run bench -- <file>`) on all 5 applets -> ALL cells pass, exit `0`!
4. Verify all PNGs exist in `walkthrough/t1256-craft-v25/` and are committed.
5. Run `git merge-tree --write-tree HEAD mts/t-1256-ib65lgmd` and `git merge-tree --write-tree HEAD mts/run-n7hlb2fx` -> BOTH exit `0`.
6. Verify `git status` is clean.

## Recovery
- If any Playwright browser run hits high CPU load, pass `--workers 2` to Playwright and avoid running all 5 bench invocations simultaneously.

## Return
End with the standard structured report:
- **status:** completed / blocked / failed
- **summary:** 5-applet Kit v2.5 craft benchmark results, 30-point rubric scores, before-vs-after SVG/save comparison, and any Kit v2.5 friction found
- **artifacts:** branch/commit SHA, audit doc path, 5 applet paths, screenshot count in `walkthrough/t1256-craft-v25/`
- **checks:** `typecheck`, `check-applet --strict/--craft`, bench pass counts per applet, and `merge-tree`
- **open:** any small Kit v2.5 or recipe tweaks surfaced by building the 5 applets
- **ripples:** additive files only under `bench/craft/`, `walkthrough/t1256-craft-v25/`, and `docs/audits/`
