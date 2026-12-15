# The Inbox, desktop toasts and Settings → Notifications (T-668 Phase 1.5)

**What is judged:** that a notification written to your vault (by your AI, a script, a reminder) shows up at once on
the bell, reads in the Inbox under a line the shell draws (who sent it · which vault), opens what it points at and
counts as read everywhere; and that Settings → Notifications is one plain screen on every device. Look at: the bell's
count, the grey frame line over each notification, and the three sections of Settings → Notifications.

**Run it:** `PARACHUTE_CORE=<parachute-core with T-668 1.4/2.3> E2E_PORT=4391 SHOTS=walkthrough/t668-1.5 npx playwright
test e2e/inbox.spec.ts --project=phone`. It starts a throwaway hub, makes a key `reminders-…` and writes notifications
with it over REST, as a script would.

1. **The bell** (`01-bell-phone.png`). *"A key of mine just wrote three notifications into my kitchen vault. The bell
   counts them, live, with no reload. On a phone it only appears while something is new, so a full bar keeps its room."*
2. **The Inbox** (`02-inbox-phone.png`). *"Each one sits under a grey line the app draws itself: the key that wrote it,
   and the vault. A sender can't change that line, so nothing can pass for Parachute. Mark read, or mute that source."*
3. **Read anywhere, gone here.** *"When I read one on another device, it leaves this list at once. Tapping one opens the
   note it points at and marks it read at the vault."* (In the e2e: the PATCH from "another device", then the tap.)
4. **On a computer** (`03-bell-desktop.png`, `04-inbox-desktop.png`). *"The sidebar has the Inbox first. In the desktop
   app a new one also pops up as a system notification, says only what this device allows, and closes itself when it's
   read anywhere."* (The toast itself: `src-tauri/tests/toast_dbus.rs` drives it over a real D-Bus.)
5. **Settings → Notifications** (`05-settings-notifications-phone.png`, `06-settings-notifications-desktop.png`).
   *"One screen everywhere: this device, my other devices with Sign out that device, and what I've muted. On Android
   the push service settings stay here as before."*
