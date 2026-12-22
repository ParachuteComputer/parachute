# T-1256 Slice 3: Five Bundled Looks, Saved `Parachute/Looks/`, Preview·Keep Bar & Type Dial (`ParachuteComputer/parachute`, Prepare-Only Branch)

## Context
Slice 2 (`mts/t-1256-iaswwtto`, commit `42132499`) landed `src/theme/materials.ts`, the unified safety-surface shield (`:is(.grant-card, .sheet, .home-bar-settings, main.settings, .idle-lock, .update-line, .selftest, [data-safe])`), `Built-in look here`, and the Depth & Texture dials (295 files, 3,506 tests pass).

This worker builds **Slice 3 (Five Bundled Looks, saved looks, non-destructive Preview·Keep bar, Type dial)** directly on top of **`mts/t-1256-iaswwtto`**, following Fable's spec (`git show mts/run-f3mmdrk4:docs/design/2026-12-19-deep-customization-and-applet-craft.md`, Sections 4, 8, 9, 10 Slice 3, and 11) while staying **100% file-disjoint** from Slice 1a (`mts/t-1256-1p0pg5xq`) and Slice 1b (`src/kit/parts*.tsx`, `src/kit/parts.css`, `src/kit/icons.tsx`, `src/kit/catalogue*`, `docs/PARTS.md`, `docs/WRITE-AN-APPLET.md`, `docs/DESIGN-RULES.md`, `docs/SCREENS.md`, `bench/matrix.spec.ts`).

**IMPORTANT OFFLINE / FONT RULE:** Do NOT download any external font binaries from the internet (Aaron must approve adding ~1 MB of extra `.woff2` files first, Fable Decision #5). Instead:
- Build the full per-Look font-loading architecture (`src/theme/looks.ts`, `src/theme/fonts.ts`) using the 3 already-bundled faces (`fraunces.woff2`, `instrument-sans.woff2`, `literata-opsz.woff2` / `literata-italic.woff2`) paired with clean curated system stacks (`ui-sans-serif`, `ui-serif`, `ui-monospace`, `ui-rounded`) and documented plug-in slots so extra `.woff2` bundles can be dropped in cleanly once approved!

## Goal
On this prepare-only branch of `ParachuteComputer/parachute`:

1. **Start cleanly from Slice 2 (`mts/t-1256-iaswwtto`):**
   - Run `git merge --ff-only mts/t-1256-iaswwtto` (confirm HEAD is `421324995b94341cde489e1386f8a8111d5db997`).
   - Read Fable's spec (`git show mts/run-f3mmdrk4:docs/design/2026-12-19-deep-customization-and-applet-craft.md` §§3.2, 4, 8, 9, 10 Slice 3, 11) and inspect Slice 2's implementation (`src/theme/materials.ts`, `src/theme/theme.ts`, `src/theme/derive.ts`, `src/theme/store.ts`, `src/views/ThemeSettings.tsx`, `src/styles.css`, `src/kit/base.css`).

2. **Implement the Five Bundled Looks (`src/theme/looks.ts` + `src/theme/derive.ts` + `src/theme/theme.ts`):**
   - Define the 5 Looks from Fable §4 (Paper, Ink, plus the 3 new palette/material families in `LOOK_SEEDS`, e.g. Studio, Field, Terminal/Almanac — match Fable §4's exact names and palette/material personalities!).
   - Add the `palette` key (Fable §4.1) and `faces` / typography material tokens (`titleTracking`, `labelStyle`, etc.) while keeping **Paper and Ink byte-for-byte identical** to today's tokens (verified by `compat.fixture.json` / `tokensOf` unit tests!).
   - Put any look-level heading/label CSS custom property hook in **`src/kit/base.css`** (which Slice 2 already owns) — do NOT touch `src/kit/parts.css` so Slice 1a/1b remain 100% merge-clean!
   - Verify **every one of the 5 Looks passes `auditContrast` in BOTH Light and Dark** (and stays crisp in Daylight)!
   - Older-app compatibility (Fable §4.1 & §11): a Studio/new-Look record read by an older app falls back cleanly to its nearer base family (`paper` or `ink`) with `palette` preserved via `withTodays`; if an older app changes `look`, that wins over `palette`.

3. **Implement Saved Looks (`Parachute/Looks/<Name>`) & Non-Destructive Preview·Keep (`src/theme/lookStore.ts`, `src/theme/store.ts`, `src/shell/FootLine.tsx`):**
   - Read and follow saved looks under `Parachute/Looks/<Name>` (tagged `parachute-look`), never mistaking a look note for the active `Parachute/Theme` (`pick` test!).
   - Confirm `classifyPath` keeps `Parachute/Looks/` in Tier 2 (add explicit test in `src/applet/tiers.security.test.ts`).
   - Add **preview state** in `src/theme/store.ts`: previewing a Look applies it visually across the app WITHOUT writing anything to the vault (asserted on fake vault!), ends automatically on restart, and shows a **`data-safe` preview bar** (`Mine | Preview · Keep` in `FootLine.tsx` or shell bar — always pinned to built-in `--safe-*` tokens!).
   - Pressing **Keep** writes the active `Parachute/Theme` AND saves the prior theme into `Parachute/Looks/Previous` so one tap on **Previous** restores the exact previous record!

4. **Upgrade Settings → Look (`src/views/ThemeSettings.tsx`):**
   - Show the **5 bundled Look tiles** + **Yours** section (saved looks from `Parachute/Looks/` including `Previous`), with instant tap-to-Preview and Keep.
   - Add the **Type** dial alongside Depth and Texture.
   - Keep Settings itself strictly in Parachute's built-in safe tokens (Slice 2's unified safety rule), with the live preview pane showing the selected/previewed look.

5. **Docs & Security/Compat Tests:**
   - Update `docs/THEME.md` (keeping `src/theme/docs.test.ts` green!) and create/update `docs/LOOK.md` explaining Looks, `Parachute/Looks/`, Preview·Keep, and `Previous`.
   - Security & regression tests:
     - Every Look passes `auditContrast` in Light and Dark.
     - Paper & Ink records produce identical tokens byte-for-byte vs. baseline fixtures.
     - Preview writes ZERO records to the vault; preview resets on reload; Keep writes `Previous` and restoring `Previous` yields the exact prior record.
     - `Parachute/Looks/<Name>` is never mistaken for `Parachute/Theme` by `pick()`.
     - `Parachute/Looks/` is Tier 2 in `tiers.security.test.ts`.
     - Hostile `faces` / carried-family spoofing refused, and safety surfaces stay pinned to built-in tokens.
     - Mutation proofs: break a key guard (e.g. `pick` ignoring `Parachute/Looks/`, preview writing to vault, `auditContrast` check), confirm red, restore, confirm green.

## Scope & Hard Boundaries
- **Prepare-only on your branch of `ParachuteComputer/parachute` (FF from `mts/t-1256-iaswwtto`).** Do NOT push, do NOT open a PR, do NOT deploy.
- **100% File-Disjointness (STRICT):** Do NOT modify:
  - Slice 1a/1b files: `src/kit/parts.tsx`, `src/kit/parts.css`, `src/kit/parts-compose.tsx`, `src/kit/parts-charts.tsx`, `src/kit/icons.tsx`, `src/kit/catalogue*`, `src/applet/kits/*`, `src/applet/level.ts`, `src/applet/report.ts`, `src/vault/fakeV34.testlib.ts`, `docs/PARTS.md`, `docs/WRITE-AN-APPLET.md`, `docs/DESIGN-RULES.md`, `docs/SCREENS.md`, `bench/matrix.spec.ts`, `applets/parts.tsx`, `applets/parachute.d.ts`
  - Vault polish (`9v2gvvkj`): `applets/vault/*`, `src/applet/vaultNotes.test.ts`
  - Other staged branches: `RELEASE-NOTES.md`, `README.md`, `CONTRIBUTING.md`, `package.json`, `package-lock.json`, `src-tauri/`, `src/services/*`
- **No network calls, no external font downloads.** Use local offline npm cache (`npm ci --offline --ignore-scripts`) if needed; leave `package-lock.json` untouched.
- **Secrets & machine safety:** Never read/print secrets, tokens, or `.env`. Never restart Hermes gateway, `parachute-core`, or Buzz relay. No Docker commands or unfiltered `pkill`.

## Verification
Before finishing:
1. Run `npm run typecheck` -> exit `0`.
2. Run `npx vitest run` -> ALL pass, exit `0` (rerun any unrelated timing flake alone to verify).
3. Run 6-way `git merge-tree --write-tree HEAD <branch>` against `mts/t-1256-1p0pg5xq`, `mts/run-9v2gvvkj`, `mts/t-1137-s1pfnda2`, `mts/t-679-lx1qlri7`, `mts/t-1117-hdosyva7`, and `mts/t-601-2w6o6r0t` -> ALL exit `0`!
4. Run a fresh `/code-review` pass on `42132499..HEAD` and fix every finding.
5. Verify `git status` is clean.

## Recovery
- If any bench file (`bench/cells.ts` or `scripts/applet-bench.ts`) was modified by Slice 1a (`mts/t-1256-1p0pg5xq`), check `git diff --name-only 701935c0..mts/t-1256-1p0pg5xq` first and leave overlapping bench files untouched for the integration step — document the 5-line bench hook in `open` so `merge-tree` stays 100% CLEAN!

## Return
End with the standard structured report:
- **status:** completed / blocked / failed
- **summary:** what Slice 3 built (5 Looks, `palette`/`faces`, `Parachute/Looks/` + `Previous`, `Mine | Preview · Keep` `data-safe` bar, Type dial, contrast & security tests)
- **artifacts:** branch/commit SHA and `git diff --stat 42132499..HEAD`
- **checks:** `typecheck`, `vitest`, `auditContrast` across all 5 Looks, mutation proofs, `/code-review`, and 6-way `merge-tree`
- **open:** font `.woff2` plug-in slots awaiting Aaron's Decision #5, and any Slice 4 stylesheet hooks
- **ripples:** exact files touched (confirming 100% disjoint from Slice 1a/1b and all other staged branches)
