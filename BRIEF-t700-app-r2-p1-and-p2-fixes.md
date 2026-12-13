# T-700: App Pre-Beta R2 P1 + P2 Fixes (Plain-Note Wikilinks, Offline Edits, Offline Applet Attach, Transcription "Off", Original Filenames & Polish)

## Goal

Fix all **three Round 2 P1 bugs** and **five quick P2 bugs** caught by the App Pre-Beta Real-Use Simulation Round 2 (`AUDIT-APP-PREBETA-SIMULATION-R2.md` @ `9e26fd0`, tested against App `77aa36c4` + Core `ec67e6b3`) on `ParachuteComputer/parachute` (`next`), with red-then-green unit + Playwright tests for each.

### P1 fixes (required, every one a day-1 beta bug)

1. **`R2-P1-1` — `[[wikilink]]` to a plain (untyped) note says "No note named … yet":**
   - **Root cause:** Core omits `types` on compact link items when the target note has no types (`core/packages/vault/core/src/link-reads.ts:220`). The App's `src/vault/links.ts:127` treats a link item as described only when it has a `types` array, so `src/applet/modules/vaults.ts:442` drops the entire link! Every untyped note — which is most notes — renders as `wikilink-unresolved` and toasts `"No note named … yet"` on tap!
   - **Fix:** In `src/vault/links.ts` (and check `src/applet/modules/vaults.ts:442`), treat a compact link item with `id` and `path` (even when `types` is omitted/undefined) as a valid untyped note (`types: []`). Keep scope checks working on its `path`.
   - **Test:** Unit test covering compact `links_shape: "v35"` items without `types`, PLUS Playwright e2e test verifying tapping `[[Plain note]]` in Vault actually opens that untyped note!

2. **`R2-P1-2` — Vault refuses offline edits to notes already read online (bypasses outbox):**
   - **Root cause:** Opening a note online caches `getRec(vault, id, true, true)` (`&include_body=true`, `src/applet/modules/vaults.ts:925`). Saving an edit offline checks `getRec(vault, id, false, true)` (`&include_body=false`, `src/applet/modules/vaults.ts:1399`). Because `src/vault/readCache.ts:181` keys strictly by path + query string, the offline lookup misses, `now` is `null`, and `:1408` refuses with `"it can be changed offline only once it has been read on this device"` — bypassing the outbox completely!
   - **Fix:** Allow the offline edit check (or `readCache.ts` / `getRec`) to satisfy a body-less read (`include_body=false`) from an already-cached full read (`include_body=true`) for the same record (checking both `include_metadata` / `include_fields` combinations cleanly so it never misses when a superset read is cached!). Confirm an offline edit to a previously opened note now queues cleanly into `parachute-outbox/items`, increments the waiting count, flushes automatically on reconnect, and surfaces conflict comparison cleanly if the note changed remotely!
   - **Test:** Red-then-green unit test in `vaults` / `readCache` + Playwright offline-edit test confirming the edit lands in the outbox and flushes on reconnect!

3. **`R2-P1-3` — Applet Attach offline fails with wrong permission error ("only to notes it may change"):**
   - **Root cause:** In `src/applet/modules/vault.ts:1129` (and check the same pattern at `:1087`), the shell's attach handler reads the note first, and turns ANY failure to read it (including offline / network error!) into `out_of_scope` (`"it may attach files only to notes it may change"`), dropping the file with an untrue permission error!
   - **Fix:** Distinguish offline / unreachable (`!navigator.onLine`, network/fetch errors, 503) from genuine `out_of_scope` / `403` / `404`! When offline: if the note is already known in the read cache (and within the applet's declared scope!), either queue the attachment via the outbox cleanly OR (if outbox queuing for arbitrary applet files isn't wired yet) fail honestly with a clear offline message (e.g. `"Can't attach while offline. Try again once you're back online."`) — NEVER claim `"out_of_scope"` / permission error! Prefer queuing via the outbox if clean and safe; if honest offline refusal is cleaner and avoids partial-upload hazards, use the honest offline refusal and note why in `open:`.
   - **Test:** Red-then-green unit test covering offline failure at `vault.ts:1129` (and `:1087`) proving it never reports `out_of_scope` when offline!

### P2 fixes (quick, high-impact polish bundled cleanly)

4. **`P2-1` — Transcription `"Off"` wording:**
   - Core `#285` and Cloud `#536` now return `{ enabled: false, state: "off" }` on `GET /api/vault`.
   - In `src/vault/transcription.ts:103, 126-136`, when `state === "off"` (even without a `reason` or `provider === "off"`), report `"Off"` in Settings (`Transcription: Off`) and honest off-wording in Capture/recorder instead of `"can't transcribe right now"` / `"Not available"`.
   - Test both `state: "off"` and `state: "unavailable"`.

5. **`P2-7` — Pass `original_name` on the App's own file picks:**
   - Core `#285` and Cloud `#536` now store and return cleaned `original_name` on `POST /api/storage/upload` and `POST /api/notes/:id/attachments`.
   - Trace the App's file-picker upload → attach flow (check `src/shell/upload.ts`, `src/applet/modules/vault.ts`, `src/vault/attachments*`) and pass the picked file's `original_name` (from the File object / upload response) through to the attach call so attached files display `firmware.bin` instead of `5f3c….bin`!
   - Unit test verifying `original_name` is sent and displayed.

6. **`R2-P2-1` — Outbox sheet header on 403 / write-refused items (`src/shell/Outbox.tsx:67`):**
   - Don't display the fixed promise `"It goes to your vault when it can be reached"` when the waiting items include a permission/auth refusal (401/403) that requires signing in again with write access — show an honest header matching the item's actual state!

7. **`R2-P2-4` — Clear `out_of_scope` error on applet read outside its card:**
   - Trace why an applet reading a folder outside its card (e.g. `queryRecords({ pathPrefix: "Private/" })`) saw `"Vault rejected the token (403)"` instead of a clear scope message (`frameKit.ts:955-964, 992`). Ensure the shell's out-of-scope 403 carries `{ error: "out_of_scope", message: "..." }` so the applet (and any AI reading the error) sees why it was refused instead of blaming the token!

8. **`R2-P2-5` — Strip markdown in Capture's second line (`applets/capture.tsx:63`):**
   - `firstOf` (`capture.tsx:56`) strips markdown; `metaOf` (`capture.tsx:63`) does not, so Meeting rows show raw `**Speaker 1:**`. Strip markdown formatting cleanly in `metaOf` too (matching `firstOf`).

## Context & References

- Repo: `/home/agi/Code/wt/wknd/capabilities/app` (`ParachuteComputer/parachute`, base `next`).
- Audit & evidence (read-only): `/home/agi/Code/wt/wknd/deep-design/t700-app-real-use-audit/AUDIT-APP-PREBETA-SIMULATION-R2.md`.
- Keep changes tightly scoped to these 8 items and their tests/docs. Include a brief `WALKTHROUGH.md` (with screenshots if UI copy/links/Capture list changed visibly).

## Acceptance Criteria

1. Tapping a `[[wikilink]]` to an untyped note opens the target note cleanly (never `"No note named … yet"`).
2. Editing a previously opened note while offline queues cleanly into the outbox and flushes on reconnect (never refused with `"only once it has been read on this device"`).
3. Calling Attach offline in an applet never fails with `out_of_scope` / permission error.
4. `transcription.state === "off"` renders as `"Off"` in Settings and Capture.
5. Files picked in the App preserve and display their `original_name`.
6. Outbox sheet header doesn't falsely promise automatic delivery when items are blocked on 401/403.
7. Out-of-scope applet reads return a clear `out_of_scope` message (not `"Vault rejected the token"`).
8. Capture's second line strips markdown cleanly (`**Speaker 1:**` → `Speaker 1:`).
9. All checks pass on the final commit:
   - `npx tsc -b --noEmit`
   - `npx vitest run`
   - `npm run build` and `scripts/no-test-signer.sh dist`
   - `npm run catalogue -- --check`
   - `check-applet --strict` on `starter`, `capture`, `vault`, `parts`
   - Relevant Playwright e2e specs (`capture`, `attachments`, `vault`, `outbox`/offline) against a throwaway core hub.
10. Open a PR targeting `next` on `ParachuteComputer/parachute`. Do **not** merge (Uni merges after CI).

## Boundaries

- **Base branch:** target `next` on `ParachuteComputer/parachute` (NOT `main`).
- **No changes outside this repo:** do not modify `parachute-core`, `parachute-cloud`, or `t700-app-real-use-audit`.
- **No deploys or releases:** do not trigger TestFlight, Play, npm publish, or any device install.
- **Docker is shared production** (the Buzz relay and mail): never run unfiltered `docker kill/stop/rm`, global `docker prune`, or broad `pkill`. Never restart the Hermes gateway, `parachute-hub`, or Buzz relay.
- **No personal config or secrets:** never include personal hostnames, tailnet URLs, tokens, or `.env` values in any file, commit, or PR.

## Recovery

- All work runs on a fresh branch off `origin/next` in an isolated worktree. If any existing unit/e2e test expects the old wording (`"Not available"` for `state: "off"`, or `"Vault rejected the token"` for out-of-scope reads), update it consciously and list it under `ripples:`.

## Return

- Open a PR targeting `next` on `ParachuteComputer/parachute` (do not merge).
- Return the standard report (`status`, `summary`, `artifacts`, `checks`, `open`, `ripples`) with PR URL, head SHA, exact test counts, and whether offline applet attach queues or refuses honestly.
