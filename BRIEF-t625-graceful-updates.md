# T-625: Graceful applet updates (stale-while-unapproved pinned releases) & calm top applet header (T-616)

## Goal
Implement graceful applet updates in `ParachuteComputer/parachute` (off `origin/next` at `dbd85e1c`) so an edited applet keeps running its last hash-verified approved release under a calm shell banner instead of ripping the running screen away with a blocking GrantCard mid-session — AND declutter the top applet bar by moving **Pin** into the `⋯` menu (`T-616`).

## Context & Exact Scope
Three independent architecture studies (Fable 5.2, Neon, GPT-6.2) converged unanimously on **"Stale-While-Unapproved" pinned releases**:
Today, `src/views/AppletScreen.tsx` watches the open applet's record via WebSocket; the instant an AI or editor updates the code (or writes 1 of 4 files of a folder applet), the app only holds hashes (not bytes), so it unmounts the running applet and throws a blocking `<GrantCard>` over the user's screen.

### 1. Local Approved Snapshot Store (`src/applet/approvedStore.ts`, NEW)
- Store complete approved release snapshots in IndexedDB (keyed by hub origin + vault + record id + `codeHash` / `asksHash`, with clean eviction/size cap, never `localStorage`).
- **CRITICAL SECURITY INVARIANT:** A snapshot MUST capture **everything both signed hashes cover**:
  - main module `body` + `extension` + `path`
  - all imported sibling/component module bodies (`imports`)
  - the **manifest fields** (`applet`, `opens`, `app`, `services`, `embeds`, `signals`, `techne`, `pick`, etc.)
- **Never run old code under newly edited manifest fields!** When booting from a snapshot, recompute **both** `codeHash` and `asksHash` from the snapshot and verify they strictly match the active signed approval (or device grant / carried Allow) AND that the approval has NOT been revoked or expired. A revoke (`+0.5` floor) or expiry immediately stops the pinned release — cached bytes never outlive their approval!
- When the user taps **Allow** on a `<GrantCard>`, sign and store the **exact bytes & fields shown in memory** (never re-fetch from the hub at tap time, preventing TOCTOU mid-edit swaps).

### 2. Stale-While-Unapproved Flow in `src/views/AppletScreen.tsx` & `src/shell/BottomBar.tsx`
- When an approved applet loads (or receives a WebSocket change while running) and the live vault record's hashes differ from the active approval:
  - If a hash-verified local snapshot exists for the active approval: **keep running the pinned approved release under its old manifest fields**.
  - Debounce multi-file folder applet writes (wait ~2-3s of quiet before surfacing the banner so an AI writing 4 files doesn't flash 4 times).
  - Show one calm, non-blocking shell banner above the frame: **`A new version of <Name> is ready · Review`** (never drawn by the frame/applet itself).
  - Also show a quiet dot indicator on that applet's pinned entry in `src/shell/BottomBar.tsx` while an unreviewed update is waiting.
  - Tapping **Review** opens the existing `<GrantCard>` for the live record (showing what changed, any **New** permission marks, or *"asks for no new permissions"* if `asksHash` is unchanged).
  - Tapping **Allow** signs/stores the new snapshot from memory and smoothly swaps the running frame (still respecting the existing *"Updates when you're done typing"* guard if the user has unsaved input).
  - Tapping **Dismiss / Keep current** closes the card and returns cleanly to the pinned running version (keeping the quiet banner/dot).
  - If NO verified snapshot exists (e.g., brand-new device or evicted cache, or cold-start multi-file applet), fail closed to `<GrantCard>` as today.

### 3. Retire Cloud's `carried.ts` `quietChange` silent auto-execution
- Once stale-while-unapproved handles updates cleanly across both Cloud web and native devices, remove the special-case `quietChange` silent auto-execution path in `src/applet/carried.ts` so Cloud web and native devices share one predictable, calm update model (user always sees the quiet banner and taps Review → Allow; no silent background code swaps). Update any `carried` tests accordingly.

### 4. Calm Top Applet Bar Declutter (`T-616`, inside `src/views/AppletScreen.tsx`)
- Aaron's Daylight DC-1 field test noted the top applet bar showing the applet name + a permanent **Pin** button felt awkward and stacked over the applet's own header.
- Move the **Pin / Unpin** action out of the top bar into the applet's **`⋯` overflow menu** (keeping the exact same bundle pin/unpin write behavior and `pinBusy`/`pinError` handling, while keeping the "New" applet prompt clear if an unpinned newly-created applet is opened).
- Keep the top shell header slim, calm, and consistent with the new Paper/Ink design system.

## Sibling Slices (DO NOT TOUCH these files)
- **Slice 1 (`T-625` Architecture Foundation):** `src/applet/tiers.ts`, `src/applet/manifest.ts`, `src/applet/contract.ts`, `src/applet/modules/vault.ts`, `src/applet/modules/vaults.ts`, `src/vault/notes.ts`, `src/kit/settings.ts`, `src/shell/makeMine.ts`, `src/shell/bundles.ts`, `src/shell/homeSettings.ts`, `src/theme/store.ts`, `src/applet/vaultHidden.ts`, `src/applet/approvalStore.ts`, `src/key/ApprovalSettings.tsx`.
- **Slice 3 (`T-615` Pair another device):** `src-tauri/*`, `src/key/KeySettings.tsx`, `src/key/PairOut.tsx`.
- **Slice 4 (`T-617` Auto-pick home vault):** `src/views/PickVaults.tsx`, `src/views/AddParachute.tsx`, `src/views/OAuthCallback.tsx`, `src/key/SecuritySettings.tsx`.
- **Running PR #348 (`80lxygnl`):** `applets/capture*`.

## Verification
- Write red-first tests covering:
  1. Approved applet continues running its pinned snapshot when live vault code changes, showing the quiet banner instead of unmounting to `<GrantCard>`.
  2. Snapshot manifest isolation: if live vault adds a new permission in `fields`, the pinned release runs with its **old** manifest fields and refuses the new capability until Review → Allow.
  3. Revoke / expiry immediately invalidates and stops the pinned snapshot (cached bytes never run after revoke).
  4. Multi-file folder edit debounce + signing exact in-memory bytes at Allow.
  5. Pin/Unpin works cleanly from the `⋯` menu and is no longer permanently cluttering the top bar.
- Run `bun run typecheck`, unit/vitest tests, and relevant Playwright e2e specs.
- Open PR to `next`, get fresh Claude review (`VERDICT: SHIP`), wait for green CI, and squash-merge to `next`.

## Boundaries
- **Target branch & deploys:** Open a PR targeting `next` in `ParachuteComputer/parachute`. Nothing deploys or goes live: never push to or merge into `main`, never publish a release, and never install onto Aaron's physical devices.
- **Shared Docker & host services:** Docker is shared production (Buzz relay and mail). Never run unfiltered Docker stop/remove/prune commands or broad process kills. Never restart the Hermes gateway, `parachute-hub`, or the Buzz relay.
- **Secrets & privacy:** Never print, copy, or commit keys, tokens, passwords, `.env` contents, or private journal text.
- **Git & test hygiene:** Never delete or skip existing tests to pass CI, never force-push shared branches, and never delete files outside your own worktree.
- **Sibling slice discipline:** Stay strictly within your owned files above.

## Recovery
- If a test fails for an unrelated reason or a sibling PR merged to `next` while you worked, fetch `origin/next`, rebase cleanly onto `origin/next`, re-run the full verification suite, and fix any additive merge conflict without reverting sibling changes. If blocked by an ambiguity or missing permission, commit progress cleanly to your branch and report `status: blocked` with the exact blocker.

## Return
End with the structured report (`status`, `summary`, `artifacts`, `checks`, `open`, `ripples`), naming exact PR URL, merge commit SHA on `next`, exact test commands and counts you actually ran, and every ripple updated or left open with its owner.
