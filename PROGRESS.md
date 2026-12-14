# T-668 Phase 1.3 progress (app: payload v2, senders, per-device detail, Send test)

Done:
- TS: `notify` on an http service acted on (service, card, grant key only when declared); `services/senders.ts`
  (doors from allowed applets, vault homes from `/account/push/key`, hub device routes with the vault's sign-in, test
  outcome, detail cap); `syncNotify` keeps senders in their own list; Settings counts every sender; `notifyPath` takes
  `thread` and `record`.
- Rust: `SenderEntry` (door | hub) checked by `parse_senders` (unknown kind / malformed / not holding: skipped);
  `notify_senders`, `push_door` (register / unregister / test, NIP-98 after the hub check), `push_sender_endpoint`
  (instance asked for with the sender's VAPID key); `push_setup` takes `detail`; `push_status` lists doors and senders.
- Android: `PushV2.kt` (pure; JVM tests), PushService v2 dispatch beside v1, MessageNotices v2 notices / read clear /
  test / lock-screen public version on every notification, NotifyService held to the device detail, PushPlugin senders,
  VAPID, detail, last heard.
- Settings: detail picker, Send test per sender. Docs: SERVICES.md, KEYRING.md. WALKTHROUGH.md + 3 screenshots.

Checks: tsc clean; vitest 257 files / 2942 tests (before the Settings-from-status change; re-run after); cargo test
all green; PushV2Test 8/8 on a local JVM (kotlinc 2.1.21 at language 1.9 + org.json); the touched Android files
type-check against android.jar 35 + androidx core + UnifiedPush connector + OkHttp (Tauri and R stubbed). Gradle and a
device: not available here.

Decisions: hub routes go from the web side with the vault's bearer (as vault/words.ts), door routes from Rust (NIP-98);
a home's `account_id` is the key response's `account_id`, else the person's key (to settle with core); Send test only
for doors and homes (the relay push-gateway has no test route); Settings lists the senders Rust holds (`push_status`).

Review: round 1 (/code-review high): 3 important + 4 nits, all fixed (2a872e78). Round 2 (fresh Claude reviewer; mts rereview refused the diff for a key-shaped test string): nothing important, 2 nits fixed.
Next: PR against next; device checks (see PR).
