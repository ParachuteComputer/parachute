# T-1256 Slice 1b: Kit v2.5 Level 25 (`Trend`, `Board`, `Timeline`, `Month`, +80 Domain Icons & 3 Remaining Archetypes) (`ParachuteComputer/parachute`, Prepare-Only Branch)

## Context
Slice 1a (`mts/t-1256-1p0pg5xq`, commit `1839b6bf`) landed Kit level 24 (`Section`, `Lead`, `Callout`, `Facts`, `Spark`, `Bars`, `Ring`, layout & type classes, 5 archetype skeletons, bench fakeV34 vault fix, composition-first AI recipe, `check-applet --craft`, tablet + contrast/44px/stillness bench gates, 153/153 Playwright bench pass).

This worker builds **Slice 1b (Kit level 25)** directly on top of **`mts/t-1256-1p0pg5xq`**, following Fable's spec (`git show mts/run-f3mmdrk4:docs/design/2026-12-19-deep-customization-and-applet-craft.md`, Sections 7.1b, 7.2, 9, and 10 Slice 1b) and staying **100% file-disjoint** from Slice 2/3 (`mts/t-1256-iaswwtto`: `src/theme/*`, `src/styles.css`, `src/kit/base.css`, `src/views/ThemeSettings.tsx`, `src/shell/FootLine.tsx`, `docs/THEME.md`, `docs/LOOK.md`), Vault polish (`mts/run-9v2gvvkj`), `T-1137` (`mts/t-1137-s1pfnda2`), `T-679` (`mts/t-679-lx1qlri7`), `T-1117` (`mts/t-1117-hdosyva7`), and `T-601` (`mts/t-601-2w6o6r0t`).

## Goal
On this prepare-only branch of `ParachuteComputer/parachute`:

1. **Start cleanly from Slice 1a (`mts/t-1256-1p0pg5xq`):**
   - Run `git merge --ff-only mts/t-1256-1p0pg5xq` (confirm HEAD is `1839b6bf`).
   - Read Fable's spec (`git show mts/run-f3mmdrk4:docs/design/2026-12-19-deep-customization-and-applet-craft.md` §§7.1b, 7.2, 9, 10 Slice 1b) and inspect how Slice 1a wired level 24 (`src/kit/parts-compose.tsx`, `src/kit/parts-charts.tsx`, `src/kit/catalogue.ts`, `src/applet/kits/partLevel.ts`, `src/applet/level.ts`, `docs/design/VERSIONS.md`, `scripts/walkthrough-t1256/screens.ts`).

2. **Build the four Kit level 25 structural & chart parts:**
   - **`Trend` (`src/kit/parts-charts.tsx`):** multi-series line/area chart (up to 4 series, optional `area`, `format`, `label`, optional screen-reader `table`, optional reference/target line; first/last x labels, min/max y labels, direct end-of-line series labels + distinct stroke dash patterns so Daylight greyscale reads every series with zero color dependence!).
   - **`Board` (`src/kit/parts-compose.tsx`):** columns of cards (`columns`, `onMove`); side-by-side columns from 960px, snap-scrolling 86%-width columns on phone; moving via a card's accessible "Move to…" menu/drawer AND full keyboard support (no brittle pointer drag required); crisp 2px rules between columns in Daylight.
   - **`Timeline` (`src/kit/parts-compose.tsx`):** chronological feed grouped under `when.day`, vertical line + per-item mark/icon/tone/meta/body/`onPress`, clean Daylight outline marks.
   - **`Month` (`src/kit/parts-compose.tsx`):** interactive month calendar grid (`month: "YYYY-MM"`, `counts`, `marks`, `selected`, `onSelect`, `onMonth`, `label`), week start matching `Days`, today outlined, day count as dot + number, full arrow-key keyboard navigation (`ArrowLeft/Right/Up/Down`, `Home/End`, `Enter/Space`), 44px touch targets on phone.

3. **Add ~80 domain icons in the exact same stroke/viewBox hand (`src/kit/icons.tsx`):**
   - Cover the domains identified by Fable §7.1b & `9v2gvvkj`: money/budget, health/habits (footprints, droplet, moon, flame, heart, sleep, activity), food/recipes, travel, weather, media/books/reading, people/relationships, work/projects/board, home, plus optional filled star/rating support if cleanly compatible with existing `Icon`.
   - Keep every existing icon name & SVG output 100% unchanged!

4. **Wire Kit level 25 everywhere & add the 3 remaining archetype skeletons:**
   - Bump kit level to **25** across `src/applet/level.ts`, `src/applet/kits/partLevel.ts`, `src/applet/kits/reactEntry.ts`, `src/applet/kits/reactNoteEntry.ts`, `src/applet/kits/websiteEntry.ts` (match Slice 1a's website kit wiring!), `src/frame/lib.ts`, `applets/parachute.d.ts`, and `docs/design/VERSIONS.md`.
   - Add the 3 remaining archetype skeletons to `ARCHETYPES` in `src/kit/catalogue.ts`: **Board**, **Record**, and **Planner** (so all 8 archetypes from Fable §7.2 are live, type-checked, rendered in `applets/parts.tsx`, and written to `docs/SCREENS.md` & `docs/PARTS.md` via `npm run catalogue`).
   - Run `npm run catalogue` and verify `npm run catalogue -- --check` passes cleanly.

5. **Thorough tests, accessibility, Daylight & Playwright bench verification:**
   - Unit tests for `Trend` (`label`, screen-reader `table`, multi-series stroke differentiation, empty/single-point safety), `Board` (keyboard move + "Move to…" flow + empty column), `Timeline` (day grouping + `onPress`), `Month` (arrow-key navigation + month switching + selection), and `icons.tsx` (all new icon names render valid SVG, existing icons unchanged).
   - `src/kit/catalogue.test.tsx` & `src/kit/olderApp.test.ts` green (apps using level-25 parts declare `needs: 25` or fall back cleanly on older apps).
   - Mutation proofs: break a key guard/interaction once (e.g. `Month` arrow key, `Board` keyboard move, `Trend` screen-reader table, `olderApp` level-25 check), see red, restore, see green.
   - Extend `scripts/walkthrough-t1256/screens.ts` + `walkthrough/T-1256.md` with real bench PNGs for the 3 new archetypes (`Board`, `Record`, `Planner` in Light/Dark/Daylight) and run the Playwright bench (`npx playwright test -c playwright.bench.config.ts`).

## Scope & Hard Boundaries
- **Prepare-only on your branch of `ParachuteComputer/parachute` (FF from `mts/t-1256-1p0pg5xq`).** Do NOT push, do NOT open a PR, do NOT deploy.
- **100% File-Disjointness (STRICT):** Do NOT modify:
  - Slice 2/3 files: `src/theme/*`, `src/styles.css`, `src/kit/base.css`, `src/views/ThemeSettings.tsx`, `src/shell/FootLine.tsx`, `src/applet/embeds.ts`, `src/applet/selftest/run.tsx`, `docs/THEME.md`, `docs/LOOK.md`, `e2e/theme.spec.ts`
  - Vault polish (`9v2gvvkj`): `applets/vault/*`, `src/applet/vaultNotes.test.ts`
  - Other staged branches: `RELEASE-NOTES.md`, `README.md`, `CONTRIBUTING.md`, `package.json`, `package-lock.json`, `src-tauri/`, `src/services/*`
- **No network calls.** Use local offline npm cache (`npm ci --offline --ignore-scripts`) if needed; leave `package-lock.json` untouched.
- **Secrets & machine safety:** Never read/print secrets, tokens, or `.env`. Never restart Hermes gateway, `parachute-core`, or Buzz relay. No Docker commands or unfiltered `pkill`.

## Verification
Before finishing:
1. Run `npm run catalogue -- --check` -> exit `0`.
2. Run `npm run typecheck` -> exit `0`.
3. Run `npx vitest run` -> ALL pass, exit `0` (rerun any unrelated timing flake alone to verify).
4. Run `npx playwright test -c playwright.bench.config.ts` -> ALL pass, exit `0`.
5. Run 6-way `git merge-tree --write-tree HEAD <branch>` against `mts/t-1256-iaswwtto`, `mts/run-9v2gvvkj`, `mts/t-1137-s1pfnda2`, `mts/t-679-lx1qlri7`, `mts/t-1117-hdosyva7`, and `mts/t-601-2w6o6r0t` -> ALL exit `0`!
6. Run a fresh `/code-review` pass on `1839b6bf..HEAD` and fix every finding.
7. Verify `git status` is clean.

## Recovery
- If a Playwright bench cell fails on a new part (contrast >= 4.5:1, phone touch >= 44px, or stillness), fix the part's CSS/markup directly rather than adding to `KNOWN`!
- Keep `walkthrough/T-1256.md` and `walkthrough/t1256/*.png` cleanly inside the worktree (never rely on `/tmp` for deliverables).

## Return
End with the standard structured report:
- **status:** completed / blocked / failed
- **summary:** what Slice 1b built (level 25: `Trend`, `Board`, `Timeline`, `Month`, icon count added, 3 remaining archetype skeletons, walkthrough screens)
- **artifacts:** branch/commit SHA and `git diff --stat 1839b6bf..HEAD`
- **checks:** `catalogue --check`, `typecheck`, `vitest`, Playwright bench count, mutation proofs, `/code-review`, and 6-way `merge-tree`
- **open:** anything left for the craft-bar re-run or integration with Slice 2/3
- **ripples:** exact files touched (confirming 100% disjoint from Slice 2/3 and all other staged branches)
