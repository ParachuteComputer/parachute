# T-668 Phase 1.5 progress (app shell: bell, inbox sheet, live feed, desktop toasts, Settings → Notifications)

Done (all six units): launch object `at`; live feed (services/inbox.ts); bell + Inbox sheet; Settings → Notifications
(This device / My devices / Muted); Rust D-Bus toasts (toast.rs, tests/toast_dbus.rs on a private dbus-daemon);
e2e/inbox.spec.ts against a real hub; walkthrough; PR #409 against `next`.

CI fixes (addendum):
- `e2e/inbox.spec.ts` probes `GET /api/types/parachute%2Fnotification`. On a core without the type (CI's 0.8.0,
  c84c16b0, a5058d8) its two notification tests skip. Its Settings → Notifications test runs on every core.
- `settingspages` and `settingsreach` now expect the Notifications row.
- flightmode:91 and frame:26/42 on a5058d8 come from #407 (06b8c3ea passes, 81297ea7 fails, same core), and they
  are flaky: the full CI run on 978a0e17 passed every web leg.
- The iPhone "Vaults never showed" failure was flaky: the run on 719e9ffa (e2e-only changes) passed.

The desktop toast listener was reworked over several review rounds:
- It has a connection of its own and reads one ordered stream.
- A signal counts only from the owner of `org.freedesktop.Notifications`: asked once after the rules are in, then
  followed through NameOwnerChanged.
- It starts before the first toast and starts again after it ends.

Open:
- Android/macOS/Windows/iOS `cargo check` not run here (no NDK, no cross toolchains).
- No real Omarchy desktop toast seen by eye.
- barpins "Make it mine" fails on base 81297ea7 too.
- Toast listener edge cases left open:
  - If GetNameOwner fails, that toast shows but can't be clicked; the next toast tries again.
  - A held click from an old owner during a restart at startup is dropped.
  - The app's cached D-Bus connection doesn't recover from a session bus restart.
