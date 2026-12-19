# T-1256 Slice 2: Theme Materials & Unified Safety Surface Shield (`ParachuteComputer/parachute`, Prepare-Only Prototype Branch)

## Context
Aaron asked (2026-12-19) to move Parachute's theming far beyond 6 JSON dials so AI can deeply customize look & feel safely, and told us to proceed with building out the pathways on prepare-only branches using Claude B.
Fable 5.2 produced the full architecture and 5-slice build plan on branch `mts/run-f3mmdrk4` (`02881195`, already in THIS repo's git store: `docs/design/2026-12-19-deep-customization-and-applet-craft.md`).

This worker builds **Slice 2: Materials, and the safety surfaces made one rule** (Pillar 1 foundation — completely disjoint from Slice 1 Kit/Recipe files and from `T-1137`, `T-679`, `T-1117`, and `T-601`!).

## Goal
On this prepare-only branch of `ParachuteComputer/parachute` from `next` (`701935c0`):
1. **Read Fable's design spec in full for Slice 2:** run `git show mts/run-f3mmdrk4:docs/design/2026-12-19-deep-customization-and-applet-craft.md` and read Sections 1, 2, 3.2, 3.3, 9, 10 (Slice 2), 11, and 12 carefully.
2. **Implement Slice 2 cleanly and completely:**
   - Create **`src/theme/materials.ts`** implementing the grammar-checked, range-clamped `materials` schema (shadows/depth, borders, ground gradient/texture, type scale, motion times — every row of Section 3.2 except the two `parts.css` rows explicitly deferred to Slice 3 so Slice 1 & Slice 2 stay 100% file-disjoint!).
   - Wire `materials` cleanly through `src/theme/theme.ts` (`fromV1`, `bundleThemeOf`, `resolveTheme`, `recordOf`, `withTodays`), `src/theme/derive.ts`, `src/theme/store.ts`, `src/styles.css`, `src/kit/base.css`, `src/applet/embeds.ts`, and `src/applet/selftest/run.tsx`.
   - Implement the **unified safety surface rule** in `src/styles.css`: one selector list covering `:is(.grant-card, .sheet, .home-bar-settings, main.settings, .idle-lock, .update-line, .selftest, [data-safe])` pinning every token (colours, fonts, radii, borders, shadows, type, motion) to built-in `--safe-*` tokens for any non-built-in theme (closing the font/material leak gap!).
   - Update **`src/views/ThemeSettings.tsx`**:
     - The Look preview pane in Settings renders the personal theme's tokens on itself (the one safe live preview inside built-in-styled Settings),
     - Add **Built-in look here** per-device escape hatch toggle,
     - Add the two Adjust dials (**Depth** and **Texture**).
   - Update **`docs/THEME.md`** (keeping `src/theme/docs.test.ts` green!) to document `materials`, the unified safety shield, and reword lines 89–96 (applet's own CSS) per Fable Section 10 Slice 2.
3. **Thorough security, backwards-compatibility & mutation tests:**
   - **Grammar fuzz / abuse corpus tests:** test every material grammar against `url(`, `var(`, `attr(`, `env(`, `image-set(`, `;`, `}`, `/*`, `\`, 10,000-char strings, out-of-range numbers — ALL rejected / fall back cleanly to built-in defaults!
   - **Lock-out / safety-surface tests:** verify that under hostile symbol fonts + extreme materials, `.grant-card`, `.sheet`, `.home-bar-settings`, `main.settings`, `.idle-lock`, `.update-line`, `.selftest`, and `[data-safe]` keep built-in `--safe-*` tokens and `--sans` stack (updating `src/theme/bundleTheme.test.ts` and `e2e/theme.spec.ts` to the new Settings rule per Slice 2 spec).
   - **Backwards compatibility (hard rule):** verify an existing `Parachute/Theme` record with zero `materials` produces the exact same tokens as today (zero drift for existing users!).
   - **Mutation proof:** break each guard/safety rule once, verify the new test goes red, restore, verify green.
4. **Stay 100% file-disjoint** from Slice 1 (`src/kit/parts*.tsx`, `src/kit/parts.css`, `docs/PARTS.md`, `docs/WRITE-AN-APPLET.md`), `T-1137` (`mts/t-1137-s1pfnda2`), `T-679` (`mts/t-679-lx1qlri7`), `T-1117` (`mts/t-1117-s0s2zug9`), and `T-601` (`mts/t-601-2w6o6r0t`).

## Scope & Hard Boundaries
- **Prepare-only on your branch of `ParachuteComputer/parachute`.** Do NOT push, do NOT open a PR, do NOT touch `src/kit/parts.css`, `src/kit/parts*.tsx`, `docs/PARTS.md`, `docs/WRITE-AN-APPLET.md`, `applets/`, `RELEASE-NOTES.md`, `README.md`, `CONTRIBUTING.md`, `package.json`, `src-tauri/`, or lockfiles.
- **Nothing goes live.** Zero deploys, zero network calls.
- **Secrets:** Never read, print, copy, or reference any secrets, tokens, `.env` files, or private paths.
- **Machine safety:** Never restart the Hermes gateway, `parachute-core`, or Buzz relay. No Docker commands or unfiltered `pkill`.

## Verification
Before finishing:
1. Run `npm run typecheck` (or `npx tsc -b --noEmit`) -> exit `0`.
2. Run `npx vitest run` (full unit test suite, including `src/theme/*.test.ts`, `src/kit/layers.test.ts`, `src/views/ThemeSettings*`) -> ALL pass, exit `0`! (Install offline from local cache with `npm ci --offline --ignore-scripts` if needed; leave `package-lock.json` untouched.)
3. Run `git merge-tree --write-tree HEAD mts/t-1137-s1pfnda2`, `git merge-tree --write-tree HEAD mts/t-679-lx1qlri7`, `git merge-tree --write-tree HEAD mts/t-1117-s0s2zug9`, and `git merge-tree --write-tree HEAD mts/t-601-2w6o6r0t` -> ALL exit `0`!
4. Run a fresh `/code-review` pass on your diff and fix every finding.
5. Verify `git status` is clean (zero untracked screenshots or stray files).

## Recovery
- If `e2e/theme.spec.ts` can't run headless Playwright inside the sandbox, still update its assertions cleanly to match the new rule, verify TypeScript compiles it cleanly, and report honestly which unit tests ran vs. Playwright e2e.

## Return
End with the standard structured report:
- **status:** completed / blocked / failed
- **summary:** what Slice 2 built (`materials.ts`, unified safety shield, Settings preview + Built-in look here + Depth/Texture dials, security & mutation tests)
- **artifacts:** branch/commit SHA and `git diff --stat`
- **checks:** `typecheck`, `vitest`, security/mutation test results, `/code-review`, and 4-way `merge-tree` results
- **open:** any Slice 3 dependencies or design details flagged for Aaron (note Slice 2 puts Settings in built-in look per Fable Decision 4)
- **ripples:** exact files touched (confirming 100% disjoint from Slice 1 Kit/Recipe files)
