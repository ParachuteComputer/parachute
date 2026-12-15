# Pre-beta polish: offline attach, New vault, your own vaults, sign-in wording (T-684)

**What is judged:** that a file an applet attaches offline is kept and sent by itself, shown meanwhile as *Waiting to
send*; that New vault asks one plain question; and that a note held for a sign-in says so. Look at: the attachment row
and its badge, the two choices on New vault.

**Run it:** `PARACHUTE_CORE=<parachute-core> WALKTHROUGH_DIR=<dir> npx playwright test e2e/auth.setup.ts
e2e/prebeta-r2.spec.ts e2e/vaultslice.spec.ts --project=setup --project=phone --project=signs-in --no-deps`. It starts a
throwaway hub (core 0.8 here) and the web build. (The tests save `01-new-vault.png`, `03-attach-offline.png` and
`04-attach-sent.png`; renamed here.)

1. **New vault: one question** (`walkthrough/t684-prebeta/01-new-vault.png`). Show: *A separate space (for people,
   clients, or an AI)*, chosen, and *Just me, for a topic*.
   Say: "New vault used to ask whether it was for people or for an AI. Both made the same vault. Now there is one
   choice: a vault anyone or any AI you invite sees alone. It opens on Sharing, to invite them."
2. **Attach offline: waiting to send** (`walkthrough/t684-prebeta/02-attach-waiting.png`). Show: the row *notes.txt*
   with *Waiting to send*, and *1 waiting to send* above the bar.
   Say: "The phone is offline. An applet attaches a file. Before, it failed. Now it is kept on the device and listed
   at once, marked as waiting."
3. **Back online: sent** (`walkthrough/t684-prebeta/03-attach-sent.png`). Show: the same row, now the vault's file, no
   badge, and nothing waiting.
   Say: "Back online, it goes by itself, once. The row becomes the file in the vault." (Core 0.8 lists it by its
   stored name; core 0.9 and Cloud keep the name it was sent with.)
4. **Held for a sign-in** (no picture: covered by tests). A note saved while the vault's key reads only now says
   *Sign in again · Kept on this device. It goes once you sign in again with write access.*, in Capture, Vault and
   the editor, instead of *when it can be reached*.

Also, no picture: on a Parachute you run (you said it is yours, you reach every vault, one has no one else in it), a
vault made there later, in the hub's own pages or by an AI, now opens as *yours* with **Download my vault**. Parachute
Cloud is never judged this way.
