# T-625: Native `.csv`, `.yaml`, and `.json` viewer & parse-gated editor in Vault

## Goal
Make non-markdown structured records (`.csv`, `.yaml`/`.yml`, `.json`) first-class citizens in Parachute's **Vault** applet and editor (`ParachuteComputer/parachute`, targeting `next`). Parachute Core already stores, queries, and exports `.csv`, `.yaml`, and `.json` records natively with `.parachute/notes-meta/<id>.yaml` sidecars — give users a calm, readable native view and safe parse-gated editing so structured data in a vault feels intentional instead of falling back to broken markdown rendering.

## Context & Exact Scope

Read `applets/vault.tsx`, `applets/vault/helpers.tsx`, `applets/vault/styles.css`, `src/views/NoteEdit.tsx`, `src/vault/notes.ts`, `src/applet/tiers.ts`, and `src/applet/officialFiles.ts` first.

### 1. Clean extension detection & honest badges (`src/vault/notes.ts`, `applets/vault.tsx`, `applets/vault/structured.tsx`)
- Identify structured data extensions cleanly: `csv`, `yaml` / `yml`, `json` (case-insensitive, using `record.extension`).
- Keep `.md` / `.mdx` completely unchanged and unmarked (no noise on normal notes!).
- On `.csv`, `.yaml`/`yml`, and `.json` records, show a quiet, subtle format badge (`CSV`, `YAML`, `JSON`) in Vault's record header (and list row if unobtrusive, matching the 10px OKLCH Paper/Ink/Daylight token styling).
- **Security boundary (`tiers.ts`, `isCodeNote`, `isAppOwn`):**
  - Never allow editing code files (`.tsx`, `.jsx`, `.html`, `.css`, `.js`, `.ts`, applets) or app-owned/tier-0/tier-1 records (`isCodeNote(n) || isAppOwn(n)` stays strictly enforced!).
  - Regular user `.csv`, `.yaml`, `.json` records (not under protected app-owned paths, not code notes) ARE editable via Edit when the vault is writable.

### 2. Native structured viewers in Vault (`applets/vault/structured.tsx` + `applets/vault.tsx`)
- Create a clean, well-tested helper module `applets/vault/structured.tsx` (and wire it into `src/applet/officialFiles.ts` so the bundled Vault applet includes it!) with:
  - **CSV view (`.csv`):**
    - Lightweight, spec-accurate RFC 4180 CSV parser (handles quoted fields, embedded commas, `""` escaped quotes, CRLF/LF, and newlines inside quoted cells — zero heavy table dependency).
    - Renders a calm, readable scrollable table with sticky header row, click-to-sort columns (ascending / descending / original, numeric-aware when column values are numbers), subtle row/column count (`14 rows · 4 columns`), and graceful empty/single-row handling.
    - If a CSV has a parse error (e.g. unclosed quote), show a clear, calm notice explaining the line/issue and fall back cleanly to the raw source view.
    - Include a quiet **Table / Source** toggle in the record view (and Copy raw button) so users can inspect raw CSV any time.
  - **YAML view (`.yaml`, `.yml`):**
    - Use a real, spec-compliant lightweight YAML parser (e.g. `yaml` package in `package.json`, or check if one is already in the workspace/lockfile — avoid hand-rolling YAML parsing!).
    - Render a clean, readable structured view (nested key-value sections/lists with clear hierarchy, types/scalars styled calmly using Paper/Ink/Daylight tokens) + a **Formatted / Source** toggle and Copy button.
    - On invalid YAML, show a calm inline parse error (with line number if available) and show the raw source.
  - **JSON view (`.json`):**
    - Parse with native `JSON.parse`.
    - Render a clean, readable structured view (nested key-value / collapsible large arrays or objects, or cleanly indented syntax-highlighted JSON) + **Formatted / Source** toggle and Copy button.
    - On invalid JSON, show a calm inline parse error and show the raw source.
- Ensure Vault's `applets/vault.json` version is bumped cleanly if required by official applet bundling tests (`src/applet/officialFiles.ts` / `vault.json`).

### 3. Parse-gated editing (`src/views/NoteEdit.tsx` + shared validator in `src/vault/structured.ts` or similar)
- When opening a `.csv`, `.yaml`/`.yml`, or `.json` record in `NoteEdit.tsx`:
  - Use a clean monospace editor surface (matching the design system's mono font token) instead of prose styling.
  - **Parse gate before Save:**
    - **JSON:** validate with `JSON.parse`. If invalid, block save with a plain, helpful inline error naming the syntax problem (keep their text intact so they can fix it!). Also offer a quiet **Format** button that pretty-prints valid JSON (`JSON.stringify(parsed, null, 2)`).
    - **YAML:** validate with the YAML parser. If invalid, block save with a plain inline error naming the line/problem.
    - **CSV:** validate with the RFC 4180 CSV parser. If invalid (e.g., unclosed quote), block save with a plain inline error naming the line/problem.
  - Never alter `.md` editing behavior!

## Sibling Slice Boundary (Do NOT Overlap)
- **Active sibling worker `l6pgu36o` (PR #355, `T-625`)** is editing: `e2e/signed.spec.ts`, `applets/capture*`, `src/kit/settings.ts`, `src/vault/signInFlow.ts`.
- Do NOT touch any of those files. If `origin/next` moves while you work, rebase cleanly onto `origin/next`.

## Verification
- Write red-first unit tests covering:
  - RFC 4180 CSV parsing (quotes, embedded commas, escaped `""`, newlines inside quotes, numeric vs alpha sorting, malformed unclosed quote error).
  - YAML and JSON parsing, structured rendering, and invalid-syntax error reporting.
  - `NoteEdit` parse-gate blocking invalid `.json`/`.yaml`/`.csv` saves while allowing valid saves, JSON Format button, and `isCodeNote`/`isAppOwn` still blocking edits on code/app-owned files.
  - Vault rendering `.csv` as table, `.yaml`/`.json` cleanly, `.md` completely unchanged, and Table/Formatted ↔ Source toggle.
- Run `bun run typecheck`, `npx vitest run`, `npm run build`, and Playwright browser check showing a real `.csv`, `.yaml`, and `.json` record rendered in Vault (plus walkthrough screenshots in `walkthrough/t625-structured/`).
- Open a PR targeting `next` in `ParachuteComputer/parachute`, get a fresh Claude review (`VERDICT: SHIP`), wait for **green CI**, and squash-merge to `next`.

## Boundaries
- **Target branch & deploys:** Open a PR targeting `next` in `ParachuteComputer/parachute`. Nothing deploys or goes live: never push to or merge into `main`, never publish a release, and never install onto Aaron's physical devices.
- **Shared Docker & host services:** Docker is shared production (Buzz relay and mail). Never run unfiltered Docker stop/remove/prune commands or broad process kills. Never restart the Hermes gateway, `parachute-hub`, or the Buzz relay.
- **Secrets & privacy:** Never print, copy, or commit keys, tokens, passwords, `.env` contents, or private journal text.
- **Git & test hygiene:** Never skip or weaken existing tests to pass CI, never force-push shared branches, and never delete files outside your own worktree.

## Recovery
- If `origin/next` moves (e.g. PR #355 merges), fetch `origin/next`, rebase cleanly, re-run typecheck + full tests + fresh review check, and wait for green CI before merging. If blocked, commit cleanly and report `status: blocked`.

## Return
End with the structured report (`status`, `summary`, `artifacts`, `checks`, `open`, `ripples`), naming exact PR URL, merge commit SHA on `next`, exact test commands and counts, and every ripple.
