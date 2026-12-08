# T-625: Fix `web (core c84)` `signed.spec.ts` CI regression from PR #350 + move Capture settings to `Parachute/Settings/Capture`

## Goal
Get `next` 100% green on `web (core c84)` CI by fixing the `signed.spec.ts` regression introduced by PR #350 (graceful applet updates), and finish the one remaining `Parachute/` namespace migration left out of PR #353: moving Capture's settings path from `Settings/Capture` to `Parachute/Settings/Capture` with backwards-compatible fallback for existing users.

## Context & Exact Work

### 1. Fix `e2e/signed.spec.ts` failure & cascade on `core c84` (PR #350 regression)
- **Observed failure:** On `origin/next` (`a8aef41a` and `d4fd3131`), CI job `web (core c84c16b04a56e2e669460af088980b327f745aff)` fails at `e2e/signed.spec.ts:34` (and locally on `core c84` around `signed.spec.ts:97`), cascading into ~77 specs until the 55-minute job timeout. See PR #353 comment `https://github.com/ParachuteComputer/parachute/pull/353#issuecomment-7507818342` and CI run `47990909851`.
- **Investigate root cause first** (do NOT patch symptoms or weaken `signed.spec.ts`):
  - Reproduce `e2e/signed.spec.ts` locally against `parachute-core` at CI's pinned `c84c16b04a56e2e669460af088980b327f745aff` first (red-first!).
  - Inspect `src/views/AppletScreen.tsx`, `src/applet/approvedStore.ts`, `src/applet/approvalStore.ts`, and `e2e/signed.spec.ts` to find why PR #350's graceful-update / approved-release caching breaks signed approval verification on `core c84` and causes subsequent specs to cascade.
  - Fix the real root cause cleanly (and add a unit test in `src/applet/` covering the exact regression so it can never recur!).

### 2. Migrate Capture settings from `Settings/Capture` to `Parachute/Settings/Capture`
- **Context:** PR #353 (`d4fd3131`) established `Parachute/Settings/<Name>` as the canonical tier-2 settings path (`src/applet/tiers.ts`, `src/kit/settings.ts`), leaving `applets/capture*` untouched because it was outside PR #353's file boundary.
- **Change:**
  - Update `applets/capture.json` manifest `access` entry from `Settings/Capture` to `Parachute/Settings/Capture` (check whether `Settings/Capture` read-only fallback is needed in `access` so existing users' legacy `Settings/Capture` notes can still be read on upgrade — if Capture reads legacy `Settings/Capture` directly via the vault module, keep read-only access to `Settings/Capture` OR check how `src/kit/settings.ts` handles legacy `Settings/<Name>` fallback under `tiers.ts` and follow the exact same pattern!). Bump `applets/capture.json` version cleanly (`4` → `5`).
  - Update `applets/capture.tsx`, `applets/capture/modes.tsx`, `src/applet/captureModes.test.tsx`, `src/applet/captureApplet.test.tsx`, and any affected e2e specs (`e2e/capture.spec.ts`, etc.) so Capture writes its settings to `Parachute/Settings/Capture` while seamlessly migrating any existing legacy `Settings/Capture` note without losing user modes/folders/tags.
  - Ensure `src/applet/tiers.security.test.ts` and all `src/applet/` tests stay green.

## Sibling Slice Boundary (Do NOT Overlap)
- **Active sibling worker `fgvpofpf` (`T-629`)** is editing: `src/frame/views/NotesHome.tsx`, `src/views/Settings.tsx`, `src/views/OfficialRoute.tsx`, `src/shell/vaultList.ts`, `src/vault/signInFlow.ts`, `src/views/OAuthCallback.tsx`, `src/views/AcceptInvite.tsx`, `src/views/NewVault.tsx`, `applets/vault/sharing.tsx`, `applets/vault/helpers.tsx`, `src/vault/sharing.ts`, `src/shell/vaultsDeps.ts`, `src/shell/hostedPolicy.ts`.
- Do NOT modify any of those files. If `origin/next` moves while you work, rebase cleanly onto `origin/next`.

## Verification
- Reproduce `e2e/signed.spec.ts` failing red on `core c84` before fixing, and prove it passes green after (plus run affected specs like `graceful.spec.ts`, `capture.spec.ts`, `openchange.spec.ts`, `continuity.spec.ts` against `core c84`).
- Run `bun run typecheck`, `npx vitest run` (full unit suite), and `npm run build`.
- Open a PR targeting `next` in `ParachuteComputer/parachute`, get a fresh Claude review (`VERDICT: SHIP`), wait for **ALL CI checks (including `web (core c84)` and `web (core 0.8.0)` and `Mac`) to be 100% GREEN**, and squash-merge to `next`.

## Boundaries
- **Target branch & deploys:** Open a PR targeting `next` in `ParachuteComputer/parachute`. Nothing deploys or goes live: never push to or merge into `main`, never publish a release, and never install onto Aaron's physical devices.
- **Shared Docker & host services:** Docker is shared production (Buzz relay and mail). Never run unfiltered Docker stop/remove/prune commands or broad process kills. Never restart the Hermes gateway, `parachute-hub`, or the Buzz relay.
- **Secrets & privacy:** Never print, copy, or commit keys, tokens, passwords, `.env` contents, or private journal text.
- **Git & test hygiene:** Never weaken or skip `signed.spec.ts` or any security test to make CI pass, never force-push shared branches, and never delete files outside your own worktree.

## Recovery
- If `origin/next` moves (e.g. `fgvpofpf` merges), fetch `origin/next`, rebase cleanly, re-run typecheck + tests + fresh review check, and wait for green CI before merging. If blocked, commit cleanly and report `status: blocked`.

## Return
End with the structured report (`status`, `summary`, `artifacts`, `checks`, `open`, `ripples`), naming exact PR URL, merge commit SHA on `next`, exact root cause of `signed.spec.ts`, exact test commands and counts, and every ripple.
