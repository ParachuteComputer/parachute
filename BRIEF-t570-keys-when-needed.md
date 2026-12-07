# T-570: Keys when you need them — make-your-key in Buzz/Techne, plain backup/recovery, and fresh security review

Why-implementer: Touches cryptographic key creation, device pairing, secret key backup/recovery, and Techne program sign-in; security-critical key-handling code stays on Claude.

## Goal
Implement the three decisions Aaron approved on 12-02 (post-0.9.0) so an email-only Parachute user never sees Nostr keys until they actually open a Buzz/Nostr or Techne applet — and when they do, they get a safe, plain-language make/backup/connect flow backed by an independent security review of the entire key lifecycle.

## Context
- Aaron's three approved leans (12-02, "Yes to all of your leans."):
  1. **The key appears when needed:** an email-only person (no key on this device) who opens an applet that declares a Nostr/Buzz relay service (`services` with `kind: "nostr-relay"`) or `techne` is offered **"Make your key"** right there (with **"Pair from another device"** and **"Use an existing key"** alongside it), then guided through Techne's key step if the applet uses `techne`. Nobody meets keys before that.
  2. **No pairing relay of our own yet:** pairing stays end-to-end encrypted with the 6-digit match over the existing relay.
  3. **Recovery first:** before keys become the normal path, add a plain backup step (and verify recovery works) plus a fresh independent security review of the whole key flow (**make, pair, back up, recover, Techne program sign-in**).
- Current state in `ParachuteComputer/parachute` (`next` at `a0b7c58e`):
  - `src/key/KeyStart.tsx` creates or imports a key and shows only the public `npub` (no backup step).
  - `src/key/KeySettings.tsx` shows `npub` and "Remove from this device" (no backup/recovery section; also notice lingering `"hubs"` word — check `src/copy/vocabulary.test.ts`!).
  - `src/key/Pair.tsx`, `src/key/key.ts`, `src-tauri/src/{key.rs,keyring.rs,pairing.rs}`, `src/services/programSignIn.ts`, `src/shell/techneDeps.ts`, `src/applet/modules/techne.ts`, `src/shell/androidBackup.test.ts` hold the existing key, pairing, and Techne program sign-in plumbing.
  - Note: Client code uses `/api/records`, never `/api/notes` (fall back only on 0.8 404). Follow `src/copy/vocabulary.test.ts` (plain words: "your Parachute", never "hub", "scope", "nsec", "sandbox" in user-facing copy!).

## Do
1. Branch off `origin/next`, e.g. `uni/t570-keys-when-needed`.
2. **Study & design first (write `DESIGN-t570.md` in the worktree before editing code):**
   - Read the full key lifecycle across `src/key/*`, `src/services/{keyring.ts,programSignIn.ts}`, `src/shell/{techneDeps.ts,androidBackup.test.ts}`, `src/views/AppletView.tsx` (or wherever applets open & handle missing keys/Techne errors), and `src-tauri/src/{key.rs,keyring.rs,pairing.rs}`.
   - Document the exact user flows and security invariants for:
     - **A. Just-in-time key prompt when opening a Nostr/Buzz or Techne applet without a key:** how the shell detects an applet requires a key (`services` with `nostr-relay` / NIP-98 / NIP-42 or `techne`), shows a calm in-context setup card ("This applet needs your key to talk on Buzz / Techne") with Make a new key / Pair from another device / Import existing key, and seamlessly returns to / runs the applet once done.
     - **B. Plain backup & recovery flow:** how the private key backup is exported/shown safely ONLY when the user explicitly asks (behind device unlock/passcode if set, or right after key creation with explicit "I saved it" confirmation + optional quick check), never persisted in web storage/logs/DOM snapshots, never using raw `"nsec"` jargon in headings/prose (plain words like "recovery key", showing the value only inside a reveal-on-tap box with clear copy/auto-clear warning), AND accessible later in `KeySettings` ("Back up your key") plus verified restore via import! Verify how Rust (`src-tauri/src/key.rs`) exposes or gates backup export so web/applet iframes can NEVER call it.
     - **C. Guided Techne key step:** when an applet declares `techne` and program sign-in fails because the person's public key (`npub`) isn't linked/enabled on their Techne account yet, show a clear step-by-step guided card right there: (1) Copy your public key (`Npub`), (2) Open your Techne account key settings and switch on *"Programs can sign in with this key"*, (3) Tap **"Check again"** to retry and enter the applet.
     - **D. Full-flow security audit checklist:** make, pair, back up, recover, Techne program sign-in (threat model: applet iframe isolation, clipboard hygiene, Android auto-backup exclusion, pairing 6-digit confirmation & relay trust, passcode/biometric gating on backup export, zero secret leakage in errors/logs/DOM/tests).
3. **Implement A, B, and C cleanly** across TypeScript + Rust (if a gated `export_recovery_key` Tauri command is needed, keep it strictly shell-only and verify no applet bridge can ever invoke it!).
4. **Add comprehensive unit, Rust (`cargo test`), and Playwright tests** covering:
   - Email-only user opening a Buzz/Nostr applet -> offered make/pair/import in place -> works after creating key.
   - Key creation -> plain backup step -> confirm -> restore via import recovers the exact same public key.
   - `KeySettings` backup reveal & copy, plus plain vocabulary check (`vocabulary.test.ts` stays green — zero `hub`/`nsec`/`scope`/`sandbox` leakage!).
   - Techne applet with unlinked key -> guided Techne step -> retry succeeds once linked.
   - Security tests proving applet iframes cannot reach key export/import/pairing commands and secrets never appear in error strings or logs.
5. **Run a fresh independent security + code review** of the entire diff AND the full key lifecycle (`make`, `pair`, `back up`, `recover`, `Techne program sign-in`). Record the reviewer's `VERDICT: SHIP` (and any findings resolved) as a PR comment.
6. **Merge or hold cleanly:**
   - Open PR targeting `next`. Wait for ALL GitHub Actions checks (CI, Mac, services, iPhone simulator if triggered) to pass green.
   - If the independent security review gives clean `VERDICT: SHIP` with zero open design decisions for Aaron AND all CI passes green: squash-merge into `next` with `--match-head-commit`, then run `systemctl --user start parachute-publish.service` to publish to Aaron's tailnet feed.
   - If the security review finds a real design/UX trade-off that needs Aaron's call (e.g., whether backup export requires OS biometric/passcode gate on every platform): leave the PR OPEN and report the exact options clearly.

## Verify
- `npm run typecheck`, `npx vitest run` (including `src/copy/vocabulary.test.ts` and new key/backup/Techne tests), `cargo test` in `src-tauri/` (if Rust changed), and relevant Playwright e2e specs pass.
- Prove new tests fail when the new behavior/guard is broken and pass when restored.
- Fresh independent security review comment posted on the PR with `VERDICT: SHIP` covering make, pair, back up, recover, and Techne program sign-in.
- Full GitHub Actions CI + Mac build green on the PR head.

## Boundaries
- **Publishing to Aaron's tailnet feed (`systemctl --user start parachute-publish.service`) is allowed ONLY after a clean SHIP + green CI + squash-merge to `next`.** Nothing else deploys or goes live (no production Cloud deploy, no GitHub Release tag, no merge to `main`, no Play/App Store upload).
- **Never** print real keys, tokens, `.env` contents, or private vault material. Use throwaway test keys only.
- **Docker is shared production:** if any test uses Docker, use unique container names/labels and clean up only your own; never run unfiltered `docker kill`/`stop`/`rm` or global prune.
- Never restart the Hermes gateway, `parachute-hub`, or Buzz relay.

## Recovery
Keep PROGRESS.md (done, next, open) and commit after each unit of work. On a restart, read PROGRESS.md and `git log` first.

## Report back
- PR URL, state (merged to `next` + SHA, or open waiting on a specific call), and independent security review comment URL.
- Exact summary of the make/pair/backup/recover/Techne flows implemented and what the security review checked and verified.
- Exact checks run and results; ripples updated; any open calls for Aaron.
