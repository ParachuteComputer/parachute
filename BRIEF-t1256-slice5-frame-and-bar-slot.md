# T-1256 Slice 5: `Parachute/Frame` Full AI Surface (Guide, Types, Diff+Preview, `/f/<slug>`, Component Imports & Bar Slot) (`ParachuteComputer/parachute`, Prepare-Only Branch)

## Context
This builds **Slice 5: The frame as a full surface** from Fable's architecture spec (`git show mts/run-f3mmdrk4:docs/design/2026-12-19-deep-customization-and-applet-craft.md`, Sections 5, 9, 10 Slice 5, and 11) directly on top of **Slice 4** (`mts/t-1256-fw7gjp28`, which stacks Slices 2 + 3 + 4).
This unlocks Layer 3 of Aaron's deep customization vision: letting a person and their AI reshape Parachute's layout, launcher, custom `/f/<slug>` pages, shared `component:<id>` imports, and even a custom navigation `Bar` slot — while keeping keys, approvals, Applets, Inbox, and Settings strictly inside the shell's `data-safe` boundary!

## Goal
On this prepare-only branch of `ParachuteComputer/parachute`:

1. **Start cleanly from Slice 4 (`mts/t-1256-fw7gjp28`):**
   - Run `git merge --ff-only mts/t-1256-fw7gjp28`.
   - Read Fable's spec (`git show mts/run-f3mmdrk4:docs/design/2026-12-19-deep-customization-and-applet-craft.md` §§5, 9, 10 Slice 5, 11) in full.

2. **Step 5a — Guide, Types, Checker & Approval Card Diff:**
   - Create **`src/frame/parachute-frame.d.ts`** matching `src/frame/lib.ts` (held in sync by a unit test just as `applets/parachute.d.ts` is).
   - Rewrite **`docs/CHANGE-YOUR-FRAME.md`** (keeping the filename so links never break!) into a real AI-ready guide: every export's props, a "for your AI" recipe, three complete worked frames (home dashboard, grouped launcher, reading-first note screen), what the approval card says, and how to go back.
   - Add `--frame` mode to **`scripts/check-applet.ts`** (keeping existing `--strict` / `--craft` intact).
   - Upgrade **`src/shell/FrameCard.tsx`** so changing a frame shows the AI's `change_note` and **See code diff** (`ChangeReview`), plus the line *Draws your navigation.* when the frame exports `Bar`.

3. **Step 5b — `/f/<slug>` Routes, Component/File Imports Inside Hash, & Sealed Preview:**
   - Allow frame-owned routes under `/f/<slug>` in `src/bridge/protocol.ts` (`allowedDestination`), strictly refusing any collision with shell addresses (`/settings`, `/applets`, `/inbox`, etc.).
   - Support `import X from "component:<id>"` from the home vault and sibling files under `Parachute/Frame/<name>` in `src/shell/frameDoc.ts` / `src/shell/frameSource.ts`, resolved and hashed into the approved frame hash so ANY change to an imported component or sibling file forces a fresh approval card!
   - **Backward compatibility (CRITICAL):** an already-approved frame that imports nothing new and exports no `Bar` MUST keep the exact same hash so existing approved frames keep running with ZERO new approval card!
   - Add **Sealed Preview** on `FrameCard.tsx` where frames run sealed (`Preview · not approved` `data-safe` line): every call in `MOVES` is strictly refused during preview; NO preview is offered when the device is in approved-code-only mode!

4. **Step 5c — The Navigation `Bar` Slot:**
   - When a frame exports `Bar`, run it in a second sealed frame inside the bar's slot (`src/shell/BottomBar.tsx`, `src/shell/FrameHost.tsx`, `src/shell/frameBridge.ts`, `docs/NAVIGATION.md`): strip at foot on phone, side column from 960px, bounded by the shell so it can NEVER cover, resize, or remove the shell's own three `data-safe` places (**Applets**, **Inbox**, **Settings**).
   - Pass pins, counts, and current address; allow `nav.go`; if the slot's frame fails or goes silent past `WATCHDOG_MS`, automatically fall back to the built-in bar!
   - Frames with no `Bar` export keep the built-in shell bar identically to today.

5. **Step 5d — Fix Core 0.9.1 `reserved_namespace` bug on Saved Looks (`Parachute/Looks/`):**
   - **Critical cross-repo catch from Core docs sync (`d3d08a6e`):** Core 0.9.x rejects creating any note with `tags: ["parachute-look"]` with HTTP 422 `reserved_namespace` (because `parachute-*` is reserved for registered built-in types!).
   - Fix `src/theme/lookStore.ts`, `src/theme/lookRecords.ts`, `src/theme/store.ts`, `docs/LOOK.md`, and `docs/THEME.md` (and tests) so Saved Looks live simply as ordinary notes under folder `Parachute/Looks/` — queried and subscribed by `pathPrefix: "Parachute/Looks/"` instead of `tag: "parachute-look"`, and written (`Parachute/Looks/Previous`, etc.) with NO `parachute-look` tag! (Keep `savedLookFromNote` / `pickThemeNote` tolerant of any legacy `parachute-look` tag on read, and make sure `onFresh` matches `path_prefix=Parachute%2FLooks%2F` / `Parachute/Looks/`!) This makes Saved Looks work end-to-end against Core 0.9.1 immediately with zero Core changes.

6. **Security & Regression Tests (HARD REQUIREMENT):**
   - Extend `src/shell/FrameCard.test.tsx` and `src/shell/frameChoice.test.ts` (never weaken existing tests!).
   - Verify: (a) every `MOVES` call from a preview frame is refused; (b) no preview in approved-code-only mode; (c) changing an imported component or sibling file changes the hash and triggers a fresh approval card; (d) an existing frame with no imports and no `Bar` produces the exact same hash as before; (e) `/f/<slug>` refuses shell addresses; (f) a hostile `Bar` cannot cover/remove Applets, Inbox, or Settings, and killing/stalling the slot restores the built-in bar within the watchdog.
   - Mutation proofs: break each security guard once, confirm red, restore, confirm green.

## Scope & Hard Boundaries
- **Prepare-only on your branch of `ParachuteComputer/parachute` (FF from `mts/t-1256-fw7gjp28`).** Do NOT push, do NOT open a PR, do NOT deploy.
- **No network calls.** Use local offline npm cache (`npm ci --offline --ignore-scripts`) if needed; leave `package-lock.json` untouched.
- **Do NOT touch:** `applets/vault/*`, `README.md`, `CONTRIBUTING.md`, `RELEASE-NOTES.md`, `package.json`, `package-lock.json`, `src-tauri/`.
- **Secrets & machine safety:** Never read/print secrets or `.env`. Never restart Hermes gateway, `parachute-core`, or Buzz relay. No Docker commands or unfiltered `pkill`.

## Verification
Before finishing:
1. Run `npm run typecheck` -> exit `0`.
2. Run `npx vitest run` -> ALL pass, exit `0` (rerun any unrelated timing flake alone to verify).
3. Run `git merge-tree --write-tree HEAD <branch>` against `mts/run-n7hlb2fx`, `mts/t-1137-s1pfnda2`, `mts/t-679-lx1qlri7`, `mts/t-1117-hdosyva7`, and `mts/t-601-2w6o6r0t` -> report exact results (note any expected `scripts/check-applet.ts` overlap with Slice 1b cleanly).
4. Run a fresh `/code-review` pass on your diff and fix every finding.
5. Verify `git status` is clean.

## Recovery
- If `scripts/check-applet.ts` would conflict with Slice 1a/1b (`mts/t-1256-1p0pg5xq` / `mts/t-1256-8z2ny1g8`), check `git diff --name-only 701935c0..mts/t-1256-1p0pg5xq` first — keep `--frame` checks in a dedicated helper module `src/frame/checkFrame.ts` imported cleanly so integration with Slice 1b is a 3-line hook!

## Return
End with the standard structured report:
- **status:** completed / blocked / failed
- **summary:** what Slice 5 built (5a guide/types/diff, 5b `/f/<slug>` + component/file hash imports + sealed preview, 5c `Bar` slot + watchdog fallback)
- **artifacts:** branch/commit SHA and `git diff --stat`
- **checks:** `typecheck`, `vitest`, security/mutation test results, `/code-review`, and `merge-tree`
- **open:** anything left for the final Slice 1b + Slice 5 integration pass and narrated walkthrough video (and Aaron's Decision #3 on the bar slot)
- **ripples:** exact files touched
