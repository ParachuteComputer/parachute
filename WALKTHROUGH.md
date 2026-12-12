# Pre-beta fixes R1: a refused voice note is never lost, and five other real-use fixes (T-700)

**What is judged:** that nothing a person makes is lost or stuck. Look at: the kept recording with Send again after
the vault refuses a voice note; the note landing in its mode's folder after Send again; Delete on an open note in
Vault; Download my vault in Settings › Vaults on a self-hosted hub; the notice when a note is deleted elsewhere.

**Run it:** `PARACHUTE_CORE=<parachute-core 0.9> WALKTHROUGH_DIR=walkthrough/t700 npx playwright test
e2e/capture.spec.ts e2e/vaultdelete.spec.ts e2e/download.spec.ts --project=phone`. It starts a throwaway hub and
the web build, with a fake microphone; the hub's refusal (413) is stood in by the test.

1. **A refused voice note is kept** (`walkthrough/t700/01-refused-kept.png`). Show: the red toast and the kept
   recording at the foot of Capture.
   Say: "The vault refused this voice note as too big. Before, the sound was gone. Now it stays on the phone, the
   toast says why in plain words, and Send again is right there, even after a reload."
2. **Send again lands it in its mode** (`walkthrough/t700/02-sent-again-filed.png`). Show: "Saved … to Meeting."
   Say: "Once the vault takes it, the note goes to Meetings, with the speakers hint it was recorded with."
3. **Delete a note of your own** (`walkthrough/t700/03-delete-asks.png`). Show: the Delete sheet.
   Say: "An open note in Vault has a quiet Delete. It asks first, so a stray tap loses nothing."
4. **Download my vault, self-hosted** (`walkthrough/t700/04-download-my-vault.png`). Show: the vault row's button
   and the saving line.
   Say: "Download my vault is on your own vault's row in Settings, on Cloud or your own hub. It saves a tar."
5. **Deleted elsewhere** (`walkthrough/t700/05-deleted-elsewhere.png`). Show: the notice with Save as a new note.
   Say: "If a note goes while you are writing in it, Vault says so, stops editing, and keeps your words."

Not shown on screen (covered by tests): five files attached at once, the dock above chat in an older WebView,
long voice notes that never put back a filled transcript place, plain tags on schema 34, a 44 px Close.
