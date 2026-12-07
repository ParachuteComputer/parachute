# T-593: Capture as a configurable mode-based entry space (one note per entry, before/during/after routing)

## Goal
Upgrade Parachute's official **Capture** applet (`applets/capture.tsx`) so a person can capture text or voice into configurable **modes** (e.g. `Inbox`, `Journal`, `Work log`, `Brainstorming`, plus custom modes they add) — picking or changing the mode **before**, **while** typing/recording, or **after** saving (by moving the single note cleanly to its new path and updating its type/tags).

## Context
- Aaron locked the exact, simple mental model on 2026-12-07:
  - **Always one note per entry** (including Journal — NO appending into a daily note, NO `Filed/` shadow copy, NO note deletion!).
  - *"my vision is just that we make a note and if we haven't selected anything its path is at `Inbox/{paths/name}` or whatever, and then we might move it so its at `Journal/{paths/name}`."*
  - *"I think the Capture app should just be able to choose between modes. So for example it should be easy to say 'this is going to Journal' vs 'this is going to my work log' vs 'this is a brainstorming piece'. Once it's captured, any other AI or applet could know how to work with these captures right."*
- Client code calls `/api/records` (core 0.9's record door), never `/api/notes` (fall back to `/api/notes` only if a 0.8 hub answers 404).
- `origin/next` now has the new Paper/Ink OKLCH design system (`c86aff8f`, PR #344), the `vh`-before-`dvh` CSS lint (`71bcc17b`, PR #345), and the vocabulary lint (`src/` and `applets/` must never expose `hub`/`scope`/`sandbox` in UI strings).
- Existing `applets/capture.tsx` already keeps Capture's settings in the vault via the kit's `settings` helper (`Settings/Capture`), supports moving notes and setting types/tags via `vaults`, and handles offline queuing and voice recordings (`applets/capture/recordings.tsx`).

## Do
1. **Mode model stored in `Settings/Capture` (backwards-compatible & AI-legible):**
   - Extend Capture's `Settings/Capture` schema cleanly with a `modes` list while keeping full backwards compatibility with existing `Settings/Capture` notes (`folder`, `type`, `tag`, `chips`):
     - Each mode has: `id` (slug), `name` (short label), `folder` (path template, e.g. `"Inbox/"`, `"Journal/{year}/{month}-{day}/"`, `"Work/"`, `"Brainstorming/"`), optional `type` (string, e.g. `""` or `"journal"`), optional `tags` (string[], e.g. `["journal"]`, `["work-log"]`, `["brainstorm"]`).
     - Support safe path template tokens `{year}` (YYYY), `{month}` (MM), `{day}` (DD), `{date}` (YYYY-MM-DD), resolved in local time at capture/move time; sanitize any user/AI-edited folder template safely (no `..`, no leading `/`, always trailing `/`, fallback to `Inbox/` if invalid).
     - Default starter modes when `modes` is not yet configured in `Settings/Capture`:
       1. **Inbox** (`id: "inbox"`, `folder: "Inbox/"`, default — matches existing default behavior!)
       2. **Journal** (`id: "journal"`, `folder: "Journal/{year}/{month}-{day}/"`, `tags: ["journal"]`)
       3. **Work log** (`id: "work-log"`, `folder: "Work/"`, `tags: ["work-log"]`)
       4. **Brainstorming** (`id: "brainstorming"`, `folder: "Brainstorming/"`, `tags: ["brainstorm"]`)
     - If an existing user already customized `Settings/Capture` with a custom `folder`/`type`/`tag`, preserve that as their default mode seamlessly (zero regressions for existing users!).
     - Any AI or applet reading `Settings/Capture` (or querying captured notes by folder/type/tags) immediately understands the modes and the captures.
2. **One calm Mode Pill — before, during, and after:**
   - **Before or while writing / recording voice:**
     - Show one clean mode pill (e.g. `→ Inbox`, or `→ Journal` when picked) right in Capture's compose area, usable BOTH before typing/recording AND **while** a voice note is actively recording or text is half-typed!
     - Tapping the pill opens a clean sheet/popover listing the configured modes (showing each mode's name + subtle folder/tag hint) plus **`+ Add mode`** / **`Manage modes`** (where the user can add, edit, reorder, or remove modes, and pick which one is the default).
     - **Sitting persistence:** picking a mode keeps the pill on that mode for the current sitting (so 3 brainstorming notes in a row take one tap), and resets to the default mode (`Inbox`) next time Capture is opened fresh.
     - **Saving:** text captures save directly to the active mode's resolved folder path with its `type` and `tags`. Voice captures attach the recording and save/move directly to the active mode's resolved folder path with its `type` and `tags` (fixing any `path_taken` collision cleanly with timestamp/counter suffix).
   - **After saving (re-routing an existing capture):**
     - On the "Saved to <Mode>" confirmation line right under the box AND on every item in the recent captures list, offer a 1-tap mode switcher (`→ Mode` / `Move to mode`) that **moves the exact note** from its current path (e.g. `Inbox/My idea`) to the target mode's resolved folder (e.g. `Journal/2026/12-07/My idea`) and swaps the previous mode's tag/type for the new mode's tag/type cleanly (preserving any unrelated user tags, body, and voice attachments!).
     - No `Filed/` copy, no duplicate note: moving moves the single record cleanly.
   - Keep the UI crisp at both phone (`390px`) and desktop (`1280px`) viewports using the new Paper/Ink OKLCH kit parts (no hand-rolled CSS tokens, respect the `vh`-before-`dvh` lint and vocabulary lint).
3. **Tests & Walkthrough (prove red-first):**
   - Unit tests (`vitest`) covering:
     - Path template resolution (`{year}`, `{month}`, `{day}`, `{date}`), invalid folder sanitization, and backwards-compatible migration of legacy `Settings/Capture` notes.
     - Mode switching before save, during voice recording, and after save (moving a note from `Inbox/...` to `Journal/YYYY/MM-DD/...` while swapping mode tags cleanly and keeping unrelated tags + handling `path_taken` collisions).
     - Sitting persistence vs fresh-open reset to default mode.
     - Prove new unit tests fail red-first against the old code before passing.
   - Playwright E2E test + before/after screenshots (`390px` phone and `1280px` desktop) proving:
     1. Default capture lands in `Inbox/`.
     2. Picking `Journal` before/while typing or recording lands directly in `Journal/YYYY/MM-DD/...` with tag `journal` (one note per entry).
     3. Picking a saved `Inbox` note afterward and routing it to `Brainstorming` moves that single note cleanly to `Brainstorming/...` with tag `brainstorm` (no duplicate left in `Inbox/`).
     4. Adding a custom mode (e.g. `Essays` -> `Essays/`, tag `essay`) persists in `Settings/Capture` and works immediately.
   - Update `applets/capture.json` version + `src/applet/officialFiles.ts` (and `docs/SIMPLE.md` Capture paragraph if needed).
4. **Review, Merge & Publish to Tailnet Feed:**
   - Run `npm run typecheck`, `npx vitest run`, `npm run build`, and Playwright checks.
   - Open a PR targeting `next` (NEVER `main`), get a fresh independent review (`VERDICT: SHIP`), wait for green CI, and squash-merge with `--match-head-commit`.
   - Once CI and Mac are green on `next`, run `systemctl --user start parachute-publish.service` so Aaron gets Capture Modes on his feed immediately.

## Acceptance
- Every capture is one markdown note; default lands in `Inbox/`, and choosing a mode before, during (including while recording), or after (moving the single note in place) routes it to that mode's resolved folder with its type/tags — zero duplicates, zero `Filed/` shadow copies.
- Starter modes (`Inbox`, `Journal` one-note-per-entry, `Work log`, `Brainstorming`) plus `+ Add / Manage modes` persist cleanly in `Settings/Capture`, backwards-compatible with existing Capture settings.
- Unit tests (red-first proven) + Playwright E2E + `npm run typecheck` + `npx vitest run` + `npm run build` + `vh`/`dvh` lint + vocabulary lint all pass.
- Fresh reviewer `VERDICT: SHIP`, green CI, PR squash-merged to `next` with `--match-head-commit`, and `parachute-publish.service` run after green CI/Mac.

## Boundaries
- Target branch: `next` ONLY. Never push or merge to `main`, never tag or publish a GitHub Release.
- Running `systemctl --user start parachute-publish.service` after merging to `next` is explicitly allowed (tailnet feed only).
- Docker is shared production (Buzz relay and mail): never run unfiltered `docker ps`/`kill`/`stop`/`rm`/`prune` or broad `pkill`.
- Never restart Hermes gateway, `parachute-hub`, or Buzz relay.
- Touch only Capture applet files, tests, and Capture docs (`applets/capture*`, `src/applet/officialFiles.ts`, `docs/SIMPLE.md`, tests/walkthrough) — do not touch Settings/key-backup files (`gxwoikr9` is finishing PR #346 there).

## Recovery
- If `origin/next` moves (e.g. PR #346 merges), rebase cleanly onto `origin/next`, re-run all checks, and verify `src/applet/officialFiles.ts` stays in sync.

## Return
End with:
- **status:** completed / blocked / failed
- **summary:** what changed in plain words
- **artifacts:** PR URL, squash commit SHA on `next`, modified files, walkthrough screenshots
- **checks:** exact commands run and pass counts (including red-first proof and Playwright journeys)
- **ripples:** docs/version files updated
- **open:** any remaining risks or follow-ups with owners
