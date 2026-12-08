# T-625: Pre-beta architecture foundation (tiers.ts security fixes, Parachute/ namespace, Bundle theme seam, Approvals cleanup)

## Goal
Implement the unanimous pre-beta architecture foundation for `ParachuteComputer/parachute` (off `origin/next` at `dbd85e1c`) so the vault layout is clean, two real applet read-access holes are closed, Bundles can optionally carry a `theme` (preparing for customizable "worlds" post-beta without blocking beta), and Approvals/Settings drop over-engineered plumbing — with zero breakage to existing `0.9.0` vaults or existing signed approvals.

## Context & Exact Scope
Three independent architecture studies (Claude Fable 5.2, Gemini 4 Neon, GPT-6.2 Astra) audited `ParachuteComputer/parachute` and converged on these pre-beta fixes:

### 1. One shared 4-tier access policy (`src/applet/tiers.ts`) — closes 2 live security holes
Today the `Parachute/` access rule is duplicated across 5 files (`src/applet/manifest.ts`, `src/applet/modules/vault.ts`, `src/applet/modules/vaults.ts`, `src/vault/notes.ts`, `src/applet/contract.ts`) and they disagree:
- **Hole 1:** `src/applet/manifest.ts` only blocks `.parachute/` in `allow` rules — it does NOT block `Parachute/` or `Applets/`. Meanwhile `src/applet/modules/vault.ts` blocks writes to `Parachute/` but not reads (`vault.test.ts` even expects 200 on reading `Parachute/`!).
- **Hole 2:** Any applet can request the entire `Settings/` folder instead of only its own settings record.

**Build:**
- Create `src/applet/tiers.ts` defining one canonical path classifier for 4 tiers:
  - **Tier 0 (Vault Engine):** `.parachute/**` — hard refused everywhere (read & write, manifest & runtime).
  - **Tier 1 (Sealed Trust):** `Parachute/Approvals/**`, `Parachute/Allowed/**`, `Parachute/Keys`, `Parachute/Approved/**` — shell-only; never readable or writable by any applet (including Vault).
  - **Tier 2 (Shell Config & Code):** `Parachute/Settings`, `Parachute/Theme`, `Parachute/Bundles/**`, `Parachute/Apps/**`, `Parachute/Frame`, `Parachute/Applets/**`, `Parachute/Components/**`, `Parachute/From/**`, `Parachute/Receipts/**` (plus legacy top-level `Applets/**` and `Components/**` for applet writes/code) — shell-managed; ordinary sealed applets cannot request or read/write these via `manifest.ts` / `vault.ts`. Keep the official Vault applet's documented read/browse exceptions where explicitly required (e.g. `Parachute/Views/**`, `Parachute/From/**` pointers if Vault displays them, never Tier 0 or Tier 1).
  - **Tier 3 (Applet Data & Views):** `Parachute/Settings/<Name>` (and legacy alias `Settings/<Name>`) scoped strictly to **that** exact named settings record (never folder-wide `Settings/` or `Parachute/Settings/`), plus `Parachute/Views/<type>/**` as saved view data.
- Wire `manifest.ts`, `contract.ts`, `modules/vault.ts`, `modules/vaults.ts`, and `vault/notes.ts` to call `tiers.ts` so every gate agrees.
- Write red-first security tests proving a sealed applet CANNOT request or read `Parachute/Approvals/*`, `Parachute/Settings`, `Parachute/Bundles/*`, `Parachute/Theme`, or another applet's `Parachute/Settings/Other`, and CANNOT request folder-wide `Settings/` or `Parachute/Settings/`. Update any old test that mistakenly asserted a sealed applet could read `Parachute/` (note this explicitly in Ripples).

### 2. Unified `Parachute/` namespace for NEW writes (zero breakage for existing `0.9.0` vaults)
- Write new user/AI applets to `Parachute/Applets/` (`src/shell/makeMine.ts`, docs), new components to `Parachute/Components/`, and new applet settings to `Parachute/Settings/<Name>` (`src/kit/settings.ts`, `src/applet/contract.ts`).
- **CRITICAL MIGRATION INVARIANT:** Do **NOT** auto-move existing `Applets/*` records! `approvals.ts` (`asksHash`) and `grant.ts` (`grantKey`) hash `stripExt(notePath)`, so moving existing applets would silently invalidate every existing signed approval. Keep legacy top-level `Applets/*` working via tag discovery, and keep `Settings/<Name>` readable as a fallback/alias for existing vaults (`src/kit/settings.ts` reads `Parachute/Settings/<Name>` first, falls back to legacy `Settings/<Name>` if it already exists, and writes to whichever exists or `Parachute/Settings/<Name>` for new vaults).
- Keep all config records as `.md` + typed `fields` (do NOT migrate config format to `.yaml`/`.json` in this PR).

### 3. Preserve `extension` metadata for non-Markdown Vault viewers (plumbing for next slice)
- In `src/applet/modules/vaults.ts` (around line 694 where `extension` is stripped), preserve `extension` (default `"md"`, normalized lowercase without leading dot) on `Rec` returned by list/get/create.
- Allow safe non-code extensions (`md`, `yaml`, `yml`, `json`, `csv`, `txt`) on `vaults.create` (still hard-refusing code extensions `tsx`, `jsx`, `js`, `ts`, `html`, `css` from generic applet creation).
- Extend `stripExt()` in `src/applet/contract.ts` and `src/vault/notes.ts` to recognize `yaml|yml|json|csv|txt` in addition to `md|html|tsx|jsx`.

### 4. Bundle-as-World seam: optional `theme` inside `Parachute/Bundles/<id>`
- Extend `Parachute/Bundles/<id>` (`src/shell/bundles.ts`, `src/shell/homeSettings.ts`, `src/theme/store.ts`) to support an optional `theme` object (validated through the exact same safe parser/sanitizer in `src/theme/theme.ts` as `Parachute/Theme`).
- Resolution order: shipped default → personal `Parachute/Theme` fallback → active bundle's `theme` (if present) → device-local screen/accessibility overrides (Daylight e-paper `SCREEN_KEY`, OS `prefers-reduced-motion`).
- Ensure the shell's inviolable safety surfaces (permission/grant cards and Settings escape hatch) always preserve legibility/contrast even if a bundle specifies a custom theme.
- Keep `Parachute/Theme` working seamlessly for all existing users and vaults whose active bundle has no `theme` block.

### 5. Signing & Approvals cleanup (keep kind `30479` signing core intact)
- **Move `hiddenVaults` out of signed `Parachute/Approvals/`:** Update `src/applet/vaultHidden.ts` so hiding a vault from Vault's list writes to normal `Parachute/Settings` (`fields.parachute.hiddenVaults`) rather than prompting biometric unlock and writing a signed kind `30479` approval! Keep reading legacy signed hidden-vault records as fallback so existing hidden vaults stay hidden.
- **Stop spamming `MAIN_SUBJECT` into shared vaults:** Update `src/applet/approvalStore.ts` so writing the main-vault choice does not write a signed approval record into shared vaults (keep it in the home vault / own unshared vaults only).
- **Hide premature Root key UI:** In `src/key/ApprovalSettings.tsx`, hide the Root key `npub1...` input form unless an anchor is already set on this device (if already set, keep the Remove button). Keep `checkKeyList` dormant in `src/applet/approvals.ts`, and fix the dormant bug in `approvals.ts` where the root key itself was trusted to approve code before a key list checked (it should sign only the key list, not approve code directly).

### 6. Docs & Ripples
- Update `docs/WRITE-AN-APPLET.md`, `docs/NAVIGATION.md`, and `docs/THEME.md` to reflect `Parachute/Applets/`, `Parachute/Settings/<Name>`, the 4-tier model, and optional `bundle.theme`.

## Sibling Slices (DO NOT TOUCH these files)
- **Slice 2 (`T-625` Graceful Applet Updates + top bar):** `src/applet/approvedStore.ts`, `src/views/AppletScreen.tsx`, `src/applet/carried.ts`, `src/shell/BottomBar.tsx`.
- **Slice 3 (`T-615` Pair another device):** `src-tauri/src/pairing.rs`, `src-tauri/src/lib.rs`, `src-tauri/capabilities/*`, `src/key/KeySettings.tsx`, `src/key/PairOut.tsx`.
- **Slice 4 (`T-617` Auto-pick home vault + `T-616` private network toggle):** `src/views/PickVaults.tsx`, `src/views/AddParachute.tsx`, `src/views/OAuthCallback.tsx`, `src/key/SecuritySettings.tsx`.
- **Running PR #348 (`80lxygnl`):** `applets/capture*`.

## Verification
- Run `bun run typecheck` and full `bun test` / `vitest` suite (and any affected e2e tests).
- Verify red-first tests for both security holes (Tier 1/2 reads blocked, folder-wide `Settings/` blocked), bundle `theme` precedence + Daylight override, `hiddenVaults` without biometric/approval write, and legacy `Applets/*` / `Settings/*` backwards compatibility.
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
