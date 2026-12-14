# Notifications: how much a notification says, and Send test (T-668 1.3)

**What is judged:** that Settings → Notifications lets the person choose how much a notification on this phone says,
says plainly what a locked screen shows, and lets them test each door and vault home that pushes here. Look at: the
three choices and the line under them, then each sender's row and the line a test leaves.

**How to run it:** the installed Android app → Settings → This device → Notifications while closed. The screenshots
are the real card from the web build (`npx vite`), with only the phone's side (the Tauri bridge) stood in for: a Mail
door and a vault home on the senders list, ntfy as the push service. The phone-only parts (a door's push arriving, a
read clearing it, the locked-screen version) need a real Android device: see the PR's open items.

1. **What a notification says** (`walkthrough/t668-01-notifications.png`). Show the three choices with "Sender only"
   picked, and the line under them.
   *Narration:* "Each phone now chooses how much a notification says: only which app, who it's from, or who and the
   first words. A sender may say less, never more, and a locked screen only ever shows the app's name."
2. **Send test** (`walkthrough/t668-02-send-test.png`). Tap Send test on Mail.
   *Narration:* "Each door and vault home that pushes here gets a Send test. It says Sent, Refused with the reason, or
   Unreachable, and when this phone last heard from that sender."
3. **Pick None** (`walkthrough/t668-03-detail-none.png`). Tap None.
   *Narration:* "Pick None and every notification from here on is just 'Mail · Something new'. Each door and home is
   registered again with the new choice."
