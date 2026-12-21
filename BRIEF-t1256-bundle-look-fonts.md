# Brief: T-1256 — Bundle Verified SIL OFL 1.1 Fonts for the 5 Built-in Looks

Task: T-1256
Room: #parachute
Kind: build
Repo: /home/agi/Code/wt/t1256-pr (branch `uni/t1256-app-customization-kit-v25`, based on `mts/t-1256-w2wg9sg0` @ `beada4b3`)

## Context

On 2026-12-20, Aaron approved all four open recommendations on T-1256 (`ask 7ccb89ce20d5`: **"Go with all four recommendations"**), including Decision #2 (Fable Decision #5):

> 2. Bundled fonts for the five Looks
> Should the five built-in Looks ship with their own open-licensed fonts (about 1 MB added to the app)?
> Recommendation: Yes — once we verify licenses online, bundle them so each Look feels distinct offline too.

The app already carries three core SIL OFL 1.1 faces in `src/theme/fonts/` (`fraunces.woff2`, `instrument-sans.woff2`, `literata-opsz.woff2`, `literata-italic.woff2`, ~227 KB raw) with matching licences in `public/licenses/`, and already has lazy per-Look chunk stubs in `src/theme/fonts/{paper,ink,studio,gallery,broadsheet}.ts` loaded on demand via `loadLookFonts(look)` in `src/theme/fonts.ts`.

All 9 new font families are already named as `"system-slot"` placeholders in those chunks and protected in `CARRIED_FAMILIES` (`src/theme/materials.ts`):
- **Broadsheet (`broadsheet.ts`):** `Instrument Serif` (display), `Newsreader` (serif) — `Instrument Sans` already bundled
- **Gallery (`gallery.ts`):** `Bricolage Grotesque` (display), `Figtree` (sans), `Source Serif 4` (serif)
- **Ink (`ink.ts`):** `Inter` (display/sans), `Source Serif 4` (serif, shared with Gallery), `IBM Plex Mono` (mono)
- **Studio (`studio.ts`):** `Space Grotesk` (display), `IBM Plex Sans` (sans), `IBM Plex Mono` (mono, shared with Ink)
- **Paper (`paper.ts`):** `Fraunces`, `Literata`, `Instrument Sans` (already bundled; leave as-is)

## Goal

Verify each of the 9 new font families' SIL OFL 1.1 licences from official upstream sources (`github.com/google/fonts`, upstream font project repos, or Fontsource/Google Fonts official metadata), bundle compact Latin-subset `.woff2` files into `src/theme/fonts/`, wire lazy per-Look `@font-face` chunks + `src/theme/looks.ts` font stacks + `public/licenses/*-OFL.txt`, verify bundle size / tests / browser bench / visual offline rendering of all 5 Looks, and commit cleanly on `uni/t1256-app-customization-kit-v25` ready for the T-1256 PR to `next`.

## Do

1. **Verify upstream licences first (online):**
   - For each of the 9 families (`Instrument Serif`, `Newsreader`, `Bricolage Grotesque`, `Figtree`, `Source Serif 4`, `Inter`, `IBM Plex Mono`, `Space Grotesk`, `IBM Plex Sans`), fetch the official `OFL.txt` from `raw.githubusercontent.com/google/fonts/main/ofl/<slug>/OFL.txt` (or the font's canonical upstream GitHub repo if absent or newer).
   - Confirm each file explicitly states `SIL Open Font License, Version 1.1` and keep the real copyright header verbatim.
   - Save each into `public/licenses/` following the existing naming style (`Fraunces-OFL.txt`, `InstrumentSans-OFL.txt`, `Literata-OFL.txt`):
     - `InstrumentSerif-OFL.txt`
     - `Newsreader-OFL.txt`
     - `BricolageGrotesque-OFL.txt`
     - `Figtree-OFL.txt`
     - `SourceSerif4-OFL.txt`
     - `Inter-OFL.txt`
     - `IBMPlexMono-OFL.txt`
     - `SpaceGrotesk-OFL.txt`
     - `IBMPlexSans-OFL.txt`
   - If outbound HTTPS is unavailable in this environment, stop immediately and report `status: blocked` with the exact error (never fabricate binaries or licences).

2. **Fetch compact Latin-subset `.woff2` binaries (~1 MB budget total for all 9 new faces):**
   - Prefer **variable** Latin-subset `.woff2` where available (matching `src/theme/fonts.ts`'s `LATIN` unicode-range: `U+0000-00FF, U+0131, U+0152-0153, ...`) from Google Fonts CSS2 API (with a modern desktop User-Agent so it serves `woff2` latin subset) or `@fontsource-variable/*` / `@fontsource/*` tarballs — matching how the existing `fraunces.woff2`, `instrument-sans.woff2`, `literata-*.woff2` are subsetted.
   - Note for static-only families (`Instrument Serif` is 400 regular; `IBM Plex Sans` / `IBM Plex Mono` regular + medium/semibold/bold as needed — keep lean so all 9 families together stay **around or under ~1 MB raw**, ideally ~400–750 KB raw total; check exact byte sizes and base64 chunk sizes).
   - Verify every `.woff2` starts with `wOF2` magic bytes (`0x77 0x4f 0x46 0x32`) and passes `isValidWoff2`.
   - Record the exact source URL, version/commit, weights covered, and SHA-256 of each `.woff2` and `OFL.txt` in a compact table in your report (and optionally a concise `public/licenses/README.md` or comment block matching repo conventions).

3. **Wire lazy per-Look chunks cleanly (avoiding bloat):**
   - Place `.woff2` files in `src/theme/fonts/`.
   - Share base64-inlined font modules for reused families (`Source Serif 4` shared by `gallery.ts` and `ink.ts`; `IBM Plex Mono` shared by `ink.ts` and `studio.ts`) so Vite/Rollup emits the data once instead of duplicating it in two `?inline` chunks.
   - In `broadsheet.ts`, `gallery.ts`, `ink.ts`, and `studio.ts`:
     - Flip every slot's `status` from `"system-slot"` to `"bundled"`.
     - Populate `css` with proper `@font-face` rules using `LATIN` unicode-range, real `font-weight` range/values, `font-style`, `font-display: swap`, and a concise OFL copyright notice pointing to `licenses/`.
     - Keep `paper.ts` untouched (its faces remain in `FONTS_CSS`).
     - Reuse the shared `LATIN` constant and `face()` helper exported from `src/theme/fonts.ts` (avoid circular imports with a tiny `src/theme/fonts/common.ts` if needed).
   - Update `src/theme/looks.ts` font stacks so each Look actually names its newly bundled family first (keeping the existing fallback stacks behind it, e.g. `"Instrument Serif", Georgia, ...`).
   - Check `src/theme/store.ts`, `src/theme/fonts.ts` (`fontsFor`), and `src/shell/FrameHost.tsx` (lines ~59, ~135) so:
     - Switching or previewing a Look loads only its chunk and updates the shell + sealed applet frames + custom frame (`FrameHost`) cleanly without missing fonts.
     - Safety surfaces (`[data-safe]`) continue using the carried Paper faces from `FONTS_CSS` and remain unaffected by Look font swaps.
     - **Client code uses `/api/records` (Aaron, 11-16):** do not touch API paths in this task.

4. **Update stale comments, docs, and tests:**
   - Remove `"awaiting Fable Decision #5"` / `"system-slot"` phrasing in `src/theme/looks.ts`, `src/theme/fonts/*.ts`, `docs/LOOK.md`, `docs/THEME.md` (only where it refers to the 5 built-in Looks' fonts).
   - Update/add tests in `src/theme/looks.test.ts` (and `src/theme/fonts.test.ts` if helpful):
     - All 5 Look chunks resolve cleanly and every slot has `status === "bundled"`.
     - Each non-Paper Look chunk emits non-empty `@font-face` CSS containing valid `data:font/woff2;base64,...` URLs whose decoded bytes start with `wOF2` and stay under `FACE_MAX_BYTES`.
     - Every font family named in the 5 Looks' `slots` has a matching `public/licenses/*-OFL.txt` file containing `SIL Open Font License, Version 1.1`.
     - Total raw size of the new `.woff2` files stays under a clear budget check (e.g. `<= 1.2 MB` raw, reporting exact size).
     - `fontsFor()` includes loaded Look chunk CSS when tokens name that family and omits it for unrelated Looks / `files: false`.
     - Existing safety-shield and backwards-compat tests stay 100% green.

5. **Run verification gates & capture proof:**
   - Link `node_modules` only if absent (clean up any temp symlink if you don't install fresh — prefer reusing `/home/agi/Code/wt/wknd/capabilities/app/node_modules` symlink temporarily and removing it before committing, never committing `node_modules`).
   - Run: `npm run typecheck`, `npx vitest run`, `npm run catalogue -- --check` (or script name from `package.json`), `npm run build`, and Playwright bench (`playwright.bench.config.ts`) if available locally.
   - Check `dist/` chunk sizes (before/after delta for main bundle vs each lazy Look font chunk). Main bundle size should NOT jump by ~1 MB — the new fonts must stay inside lazy per-Look chunks!
   - Spot-check offline rendering of all 5 Looks in Chromium (`document.fonts` reports the expected families loaded with zero network requests). Save compact proof screenshots under `$TMPDIR` (no need to clutter the repo unless updating an existing walkthrough image makes sense).
   - Run `git status` and ensure no untracked temp files, no `node_modules`, and commit cleanly on `uni/t1256-app-customization-kit-v25`.

## Boundaries

- **Do NOT push to origin, open PRs, merge to `next`/`main`, or deploy.** (Coordinator opens the PR after checking this commit.)
- **Do NOT restart the Hermes gateway, `parachute-core`, or Buzz relay.**
- **Docker is shared production:** use unique container names/labels if ever used, never run unfiltered `docker ps -q | xargs docker kill/stop/rm`, global `docker prune`, or broad `pkill`.
- **No secrets, `.env` contents, or private journal text in output or commits.**
- **Do NOT alter `package-lock.json`, `src/theme/sheet.ts`, `src/shell/BarSlot.tsx`, or any security-hardening code from `w2wg9sg0`** unless strictly required for font loading (`FrameHost.tsx` / `store.ts` / `fonts.ts` only).
- **Do NOT run destructive git operations on `mts/t-1256-w2wg9sg0`.** Work exclusively inside `/home/agi/Code/wt/t1256-pr`.
- **Use `/api/records` if touching any record code** (not expected here).
- **If any font's licence is not SIL OFL 1.1 or download fails,** stop and report clearly instead of substituting an unverified file.

## Acceptance

- All 9 SIL OFL 1.1 licences verified from official upstream sources and saved in `public/licenses/`.
- Compact Latin-subset `.woff2` files bundled in `src/theme/fonts/` (total new raw bytes reported, ~1 MB budget respected; main entry bundle unchanged aside from tiny loader/stack strings).
- Lazy chunks (`broadsheet.ts`, `gallery.ts`, `ink.ts`, `studio.ts`) + `src/theme/looks.ts` + `fontsFor` + `FrameHost` wired and verified offline with zero network fetches.
- Tests, typecheck, catalogue check, build, and Playwright bench green.
- Clean commit on `uni/t1256-app-customization-kit-v25` in `/home/agi/Code/wt/t1256-pr`.

## Recovery

- If outbound HTTPS is blocked in this sandbox or any upstream licence is missing / not SIL OFL 1.1, stop immediately, leave no fabricated or half-wired files committed, and return `status: blocked` naming the exact host/error and which fonts remain.
- If a test/build fails due to Vite asset inlining or circular imports, fix it cleanly inside `src/theme/fonts/` or `vite.config.ts` without touching `package-lock.json` or `src/theme/sheet.ts`.
- If `node_modules` is temporarily symlinked for checks, remove the symlink before finishing (`rm -f node_modules`) and never commit it.

## Return

Report in the standard schema: `status` (completed / blocked / failed), `summary`, `artifacts` (commit SHA, files added/changed, exact font byte + chunk size table, source URLs and SHA-256s), `checks` (exact command outputs for typecheck, vitest, catalogue check, build, Playwright bench, and offline `document.fonts` probe), `open`, and `ripples`.
