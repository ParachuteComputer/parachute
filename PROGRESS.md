# T-476 (if_body_rev) progress

Done
- Red-then-green NoteEdit test (`src/views/NoteEdit.bodyRev.test.tsx`) against an in-memory core-#210 hub harness
- Plumbed `body_rev` (reads/edit replies) and `if_body_rev` (updates, sent only when present) through `src/applet/modules/vault.ts`, `src/applet/modules/vaults.ts`, `src/applet/vaultDeps.ts`, `packages/applet-host/src/mcpVault.ts`, `src/kit/screen.tsx` (`voiceNote`), `src/shell/frameChoice.ts`/`frameSource.ts`, `src/applet/approvalStore.ts`, `src/applet/carriedStore.ts`, `src/kit/packs.ts`/`notion.ts`/`src/applet/modules/packs.ts`, and `applets/parachute.d.ts`
- Updated `src/views/NoteEdit.tsx` and every applet with whole-body saves (`applets/vault.tsx`, `applets/starter.tsx`, `applets/writing.tsx`, `applets/people.tsx`, `applets/languages.tsx`, `applets/library.tsx`)
- Added module tests in `src/vault/records.test.ts`, `src/applet/vault.test.ts`, `src/applet/vaults.test.ts`, `src/applet/vaultDeps.test.ts`, `src/applet/vaultWords.test.tsx`, `src/applet/writingApplet.test.tsx`, `packages/applet-host/src/applet-host.test.ts`
- Updated `docs/VAULT.md` and `docs/WRITE-AN-APPLET.md`

Next
- Reviewer check, commit/PR to `next`, CI, squash merge (left uncommitted per implementer instructions)

Open
- `parachute-core` binary is not installed in this environment, so Playwright e2e specs requiring a live core binary could not be run locally; unit/integration tests cover the full `NoteEdit` → `VaultClient` → `recordsFetch` and applet module paths against an in-memory core-#210 hub harness.
