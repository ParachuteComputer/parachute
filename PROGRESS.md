# T-668 Phase 1.5 progress (app shell: bell, inbox sheet, live feed, desktop toasts, Settings → Notifications)

Done (all six units): launch object `at`; live feed (services/inbox.ts); bell + Inbox sheet; Settings → Notifications
(This device / My devices / Muted); Rust D-Bus toasts (toast.rs, tests/toast_dbus.rs on a private dbus-daemon);
e2e/inbox.spec.ts against a real hub; walkthrough; independent review (no P0/P1; 3 P2 + 1 nit fixed); PR.

Open: Android/macOS/Windows/iOS `cargo check` not run here (no NDK, no cross toolchains); a real Omarchy desktop toast
seen by eye not done (no session bus in this sandbox); barpins "Make it mine" e2e fails on base 81297ea7 too.
