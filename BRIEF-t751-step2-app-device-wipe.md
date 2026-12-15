---
kind: build
task: T-751
repo: /home/agi/Code/wt/wknd/capabilities/app
target: next
---

# T-751 Step 2: App device wipe — nothing of a vault left on the device

## Goal
Implement Section 5.2 of the approved T-751 design spec in `ParachuteComputer/parachute` (`next`): replace the fire-and-forget `signOutVault` cleanup with one awaited, verified registry runner `eraseVaultHere(key, why)` so signing out of a vault (or learning from the hub that the account/vault was deleted) leaves zero per-vault/per-hub/per-applet keys or rows behind on the device. Open a clean PR targeting `next` (do NOT merge or deploy).

## Context
Aaron approved the T-751 design defaults on 2026-12-15 (`uni:01M9VX3YDYXVHBJZA7B7G7GGQE`). Today `src/vault/signOut.ts` runs wipes without awaiting them, swallows failures or leaves unhandled rejections (`void discardVault`, `void forgetDrafts`), and leaves 19+ per-vault/per-hub/per-applet storage keys behind. When Cloud deletes an account, the app locks the vault instead of wiping its local state, even though `docs/PRIVACY.md` states data on the device is removed on sign-out.

## Specification (complete, inline)
1. **Registry runner (`src/vault/forget.ts` + `src/vault/signOut.ts`):**
   - Each module that stores per-vault, per-hub, or per-applet state registers a `forget(scope)` handler next to where it writes (e.g. `registerVaultForgetter(name, fn)` where `scope` carries `{ vaultKey, origin, vaultName, isLastVaultOnHub, isLastOwnedVaultOnHub, appletIds }`).
   - `eraseVaultHere(key, why)` calls every registered forgetter, awaits all of them, and collects any errors instead of swallowing them.
2. **Storage keys that MUST be covered (plus everything already wiped):**
   - `parachute.oauth.clients.v1` and `parachute.oauth.reserved-refused.v1` (or equivalent reserved-refused key) when removing the last vault for that hub
   - `parachute.whose.v1`, `parachute.home.v1` (when this vault was the home)
   - `parachute.shapes.v1`, `parachute.doors.v1` (wire `forgetDoors` / `forgetShapes` in `src/vault/records.ts`)
   - `parachute.newvaults.v1`
   - `parachute.sharing.from`
   - `parachute.app.open.v1` entry for this vault
   - `parachute.applets.held.v1`, `parachute.applets.withdrawn.v1`, `parachute.techne.v1`, `parachute.signals.v1`, and picks/page marks/hidden lists for this vault's applets
   - `parachute.push.hubs.v1` (for that hub when last vault on hub)
   - IndexedDB `parachute.approved-releases.v2` rows for this vault's applets
   - `sessionStorage` tab keys: `parachute.manage`, `parachute.draft.latest.v1`, `parachute.draft.return.v1` (check exact key names in codebase and cover every per-vault/per-hub/per-applet store you find!)
3. **Notifications cleanup:**
   - Before dropping the bearer token, call `DELETE /account/push/devices/<id>` for that hub when this was the person's last owned vault on that hub (check `src/services/notify.ts` — today it requires a remaining vault; fix so the last vault can unregister cleanly), and unregister its doors in the shell.
4. **Tauri / Rust shell (`src-tauri/src/`):**
   - Add a Rust command `forget_hub(origin)` that removes that hub from `signed-in-hubs.json`, `push-registered.json`, `push-doors.json`, `service-tokens.json`, and cleans the `outbox/` and `saved/` folders for that hub (inspect `door.rs`, `notify.rs`, `services.rs`, `outbox.rs`, `saved.rs` for exact paths/structures).
   - Keep the person's signing key in the keyring (it belongs to the person, not the vault).
   - Invoke `forget_hub(origin)` from `eraseVaultHere` when running in Tauri and removing the last vault on that hub.
5. **Long recordings honesty (`src/shell/Outbox.tsx` + `src/vault/signOut.ts`):**
   - Long recordings still stay by default, as before.
   - Make the sign-out sheet appear whenever long recordings are kept for that vault (not only when there are unsent outbox changes), with one plain line saying recordings stay on this device and a button to remove them too.
6. **Order & honest failure reporting:**
   - First: ask about unsent changes / kept recordings (existing guard + recordings line).
   - Then: run push-device unregister (while token still valid) → run all local wipes (`eraseVaultHere`) → revoke token at hub → remove vault record.
   - If any wipe fails, do NOT pretend it succeeded: keep the vault listed as `"Signed out, not fully cleared"` with a `"Clear again"` button that retries the remaining wipes cleanly.
7. **Hub-reported deletion (`src/vault/kept/lifecycle.ts` + `src/vault/client.ts`):**
   - When a refresh is refused and the hub says the account or vault is permanently gone (HTTP 410 `vault_deleted`, or OAuth token error `account_deleted`), show one plain notice ("This account was deleted. What was kept on this device has been cleared." / vault equivalent) and run `eraseVaultHere` even for an owned vault.
   - Plain auth failures (expired, revoked, network error) MUST keep today's behavior: lock, do NOT wipe.
8. **Delete from inside the app & docs:**
   - Settings → Your account → Delete my account continues to open the portal's `#delete` section (no duplicate delete form inside the app).
   - Update `docs/PRIVACY.md` so its statement matches the verified behavior accurately (including the recordings note).

## Constraints & boundaries
- Target branch: `next` (open a PR; do NOT merge or deploy).
- Keep all existing unit tests, typecheck, Rust `cargo test --locked`, and Playwright e2e specs green.
- Never print or commit keys, tokens, `.env` contents, or personal hostnames/tailnet URLs.
- Docker is shared production: never run unfiltered `docker kill/stop/rm/prune` or broad `pkill`. Never restart the Hermes gateway, `parachute-hub`, or Buzz relay.

## Verification
- `npx tsc -b --noEmit`, `npx vitest run`, `npm run build`, and `cargo test --locked` in `src-tauri/` all pass.
- Add unit tests for the forgetter registry's scope matching, error-surfacing ("Signed out, not fully cleared" + retry), and `account_deleted` / `vault_deleted` vs plain `invalid_grant` (lock, don't wipe).
- Add a real Playwright e2e test against a real local test hub (following `e2e/hosted.spec.ts` / `e2e/inbox.spec.ts` patterns): sign in, create/open notes, keep a folder, queue/write local state, sign out, walk EVERY `localStorage`, `sessionStorage`, and IndexedDB entry and assert ZERO keys or rows still name the vault or its hub — and verify removing one forgetter makes the storage-walk test fail red.
- Run a fresh reviewer pass before opening the PR.

## Recovery
If any platform-specific build check (Android/iOS/macOS) isn't runnable on Linux, note that explicitly in `open` (CI covers them). If blocked by an ambiguity, stop and report in `open`.

## Return
Return status, summary, PR URL + head SHA, checks run with real output, open items, and ripples.
