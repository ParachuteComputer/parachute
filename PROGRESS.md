# T-668 Phase 1.5 progress (app shell: bell, inbox sheet, live feed, desktop toasts, Settings → Notifications)

Done:
1. Launch object: `at` added to the one validator (notifyLink.ts `LAUNCH_SLOTS`); Android link writes `at`.
2. Live feed: `services/inbox.ts` (InboxBook, per-vault subscription on `parachute/notification`, `for` = sign-in's
   person, source label = core's `sourceLabel`, markRead = `read_at` alone, mutes), `services/toasts.ts` (desktop
   bridge), SignalBook `elsewhere()`.

Next: 3 bell + InboxSheet in BottomBar; 4 NotifySettings unified; 5 Rust toast.rs (zbus, Linux only); 6 e2e,
screenshots, review, PR.

Facts pinned against a real hub (core 462ff004, e2e/hub.ts):
- a row carries `createdVia: "key:<name>"`, path `Notifications/<for>/key:<name>/<leaf>`, metadata `for`, `title`, …
- `tag=parachute/notification` and `type=` both list them over REST.
- the e2e hub token has `person` = `sub`, no `shell`; `PUT /account/push/mutes` with it → 403 `shell_required`.
- `target` is kept as given (a path stays a path).
