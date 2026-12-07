# Not backed up yet, and a private screen while the recovery key shows (T-570 follow-up)

**What is judged:** a key made here and left at *Later* is the only copy anywhere, so Settings → You now says so until
it's saved. Look at the one line under the key and where *I saved it* sits. On Android, the screen can't be captured
while the recovery key shows; notes stay capturable. That part has no screenshot: a screenshot of it comes out black.

**Run it:** the web build with the test key store, as the e2e test does:
`PARACHUTE_CORE=<parachute-core> CI=1 npx playwright test keyswhen -g "Not backed up yet"`. On an Android build:
Settings → You → *Back up your key* → *Show my recovery key*, then try a screenshot.

1. **Make your key, then Later** (`walkthrough/t570f-01-later.png`). "Someone makes a key and skips the backup for now."
2. **Settings → You** (`walkthrough/t570f-02-not-backed-up.png`). "Settings now says plainly: not backed up yet. If this
   device is lost, so is this key."
3. **Back up your key** (`walkthrough/t570f-03-saved.png`). "They show the recovery key, save it, and tap I saved it,
   next to Done. On Android this screen can't be screenshotted, recorded or seen in the app switcher."
4. **Done** (`walkthrough/t570f-04-done.png`). "The line is gone, and stays gone. A key brought in by pairing or by its
   recovery key never gets the line: it's already kept somewhere."
