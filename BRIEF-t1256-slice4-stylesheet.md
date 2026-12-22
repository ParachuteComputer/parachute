# T-1256 Slice 4: Real Fenced CSS Stylesheet Layer in Sealed Frames (`ParachuteComputer/parachute`, Prepare-Only Branch)

## Context
This builds **Slice 4: The stylesheet** from Fable's architecture spec (`git show mts/run-f3mmdrk4:docs/design/2026-12-19-deep-customization-and-applet-craft.md`, Sections 3.1, 3.3, 9, 10 Slice 4, and 11) directly on top of **Slice 3** (`mts/t-1256-ib65lgmd`, which itself sits on Slice 2 `mts/t-1256-iaswwtto`).
This is the core feature Aaron asked for (2026-12-19): allowing a person and their AI to write **real CSS** in the body of `Parachute/Theme` (fenced `css` blocks) that genuinely transforms the look and feel of the launcher, frames, and applets — while **NEVER** reaching the shell's trust surfaces (Settings, approval cards, PIN sheet, idle lock, update line, `data-safe` preview bar) and **NEVER** allowing data exfiltration (`url()`, `@import`, etc.).

## Goal
On this prepare-only branch of `ParachuteComputer/parachute`:

1. **Start cleanly from Slice 3 (`mts/t-1256-ib65lgmd`):**
   - Run `git merge --ff-only mts/t-1256-ib65lgmd`.
   - Read Fable's spec (`git show mts/run-f3mmdrk4:docs/design/2026-12-19-deep-customization-and-applet-craft.md` §§3.1, 3.3, 9, 10 Slice 4, 11) in full.

2. **Implement the Stylesheet Sanitizer & Choice Gate (`src/theme/sheet.ts`, `src/theme/sheetChoice.ts`):**
   - Extract fenced `css` blocks from the body of `Parachute/Theme` (or a `Parachute/Looks/<Name>` record). Plain prose (like today's one-sentence theme note body) yields NO stylesheet.
   - Sanitize strictly per Fable §3.1 & §3.3:
     - Strip/refuse ALL network/external URL forms (`url(...)`, `image-set(...)`, `@import`, `@font-face` remote `src`, CSS hex/unicode escapes like `\75rl(`, comments inside `url`, unbalanced braces/comments, oversized sheets e.g. >64 KB or 1 MB).
     - Wrap surviving rules safely inside `@layer parachute.theme { ... }` (never letting user CSS escape its layer or override `@layer parachute.guard`).
   - Implement per-device Keep gate (`src/theme/sheetChoice.ts`):
     - A stylesheet NEVER runs automatically just because a record changed in the vault; it runs ONLY while explicitly in **Preview** or after the person taps **Keep** on this device (keyed by content hash; survives offline and restart; a second device keeps its own previously kept look until Keep there).
     - Absent automatically in **Daylight** and under **Built-in look here**!

3. **Wire `@layer` Ordering & Sealed-Frame Delivery:**
   - Wire the `@layer parachute.base, parachute.parts, parachute.theme, parachute.guard;` order in `src/kit/base.css`, `src/kit/frameCss.ts`, `src/styles.css` (and `packages/surface-render/*.css` if present — check carefully!), while keeping the shell's own document completely free of user stylesheet rules!
   - Deliver the active/previewed sanitized stylesheet ONLY into sealed frames and applets (`src/shell/frameDoc.ts`, `src/shell/FrameHost.tsx`, `src/shell/frameDeps.ts`, `src/frame/entry.tsx`, `src/applet/frame.tsx`, `src/applet/kits/frameKit.ts`, `src/bridge/protocol.ts`, `src/theme/store.ts` with `includeContent`).
   - Wire the **Stylesheet** status/controls row in `src/views/ThemeSettings.tsx` and update `docs/THEME.md` ("For your AI" section — keeping `src/theme/docs.test.ts` green!).

4. **Hostile-CSS Security Corpus & Mutation Proofs (HARD REQUIREMENT):**
   - Build a **60+ case hostile stylesheet test corpus** in `src/theme/sheet.test.ts` covering every exfiltration vector (`url(https://...)`, `\75rl(...)`, `u/**/rl(...)`, `@import`, `image-set`, `src:`, `@layer` breakout, `}}` unbalanced block breakout, `</style>` injection, 1 MB sheet, null bytes, etc.) — assert ZERO network URLs, ZERO `@import`, ZERO layer breakouts, ZERO `</style>` breakouts!
   - Assert: (a) a stylesheet neither kept nor previewed does NOT run; (b) Daylight and `Built-in look here` suppress the stylesheet completely; (c) shell surfaces (`.grant-card`, `.sheet`, `main.settings`, `.idle-lock`, `[data-safe]`) never receive the stylesheet; (d) kept look survives restart/offline; (e) second device keeps its own kept hash until Keep there.
   - Mutation proofs: break the Keep gate, break Daylight suppression, break URL/escape stripping — confirm tests go red, restore, confirm green.

## Scope & Hard Boundaries
- **Prepare-only on your branch of `ParachuteComputer/parachute` (FF from `mts/t-1256-ib65lgmd`).** Do NOT push, do NOT open a PR, do NOT deploy.
- **No network calls.** Work strictly offline using local npm cache. Do NOT touch `package.json`, `package-lock.json`, `src-tauri/`, `README.md`, `CONTRIBUTING.md`, `RELEASE-NOTES.md`, or `applets/vault/*`.
- **Keep `src/kit/parts.css` edits minimal (or only the 1-line `@layer` header if needed)** and note any Slice 1b overlap clearly.
- **Secrets & machine safety:** Never read/print secrets or `.env`. Never restart Hermes gateway, `parachute-core`, or Buzz relay. No Docker commands or unfiltered `pkill`.

## Verification
Before finishing:
1. Run `npm run typecheck` -> exit `0`.
2. Run `npx vitest run` -> ALL pass, exit `0` (rerun any unrelated timing flake alone to verify).
3. Run `git merge-tree --write-tree HEAD <branch>` against `mts/run-9v2gvvkj`, `mts/t-1137-s1pfnda2`, `mts/t-679-lx1qlri7`, `mts/t-1117-hdosyva7`, `mts/t-601-2w6o6r0t` -> ALL exit `0` (and report status vs `mts/t-1256-8z2ny1g8` / `mts/t-1256-1p0pg5xq`).
4. Run a fresh `/code-review` pass on your diff and fix every finding.
5. Verify `git status` is clean.

## Recovery
- If `src/kit/parts.css` would conflict with Slice 1a/1b (`mts/t-1256-1p0pg5xq` / `mts/t-1256-8z2ny1g8`), wrap `partsCss` inside `@layer parachute.parts { ... }` dynamically inside `src/kit/frameCss.ts` instead of editing `src/kit/parts.css` — that keeps Slice 4 **100% merge-clean** with Slice 1a AND Slice 1b!

## Return
End with the standard structured report:
- **status:** completed / blocked / failed
- **summary:** what Slice 4 built (`sheet.ts` sanitizer, `sheetChoice.ts` per-device Keep gate, `@layer` sealed-frame delivery, 60+ hostile CSS security corpus)
- **artifacts:** branch/commit SHA and `git diff --stat`
- **checks:** `typecheck`, `vitest`, hostile-CSS corpus size & results, mutation proofs, `/code-review`, and `merge-tree`
- **open:** anything awaiting Slice 5 (Frame AI workflow + bar slot) or Aaron's Decisions #1/#7/#10
- **ripples:** exact files touched
