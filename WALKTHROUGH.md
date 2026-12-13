# Close the loop: device reports, the change note and diff, a signed frame (T-721 Phase 1)

**What is judged:** that an AI can now see how its applet ran on a real device, that the person can see what an AI
changed before allowing it, and that a frame from the vault says plainly it can read every vault. Look at: the review
card's "What changed" line and diff, the frame card's red line, and the report note in the vault.

**Run it:** `PARACHUTE_CORE=<parachute-core> WALKTHROUGH_DIR=$PWD/walkthrough/t721-phase1 npx playwright test
e2e/reports.spec.ts e2e/frame.spec.ts --project=phone`. It starts a throwaway hub and the web build; each applet and
frame is written by the test.

1. **A broken applet stops on the phone** (`walkthrough/t721-phase1/03-crashed.png`). Show: "This applet stopped",
   with its error.
   Say: "An AI wrote an applet that crashes. The person sees it stop. Until now, the AI never did."
2. **The device writes it down for the AI** (`walkthrough/t721-phase1/04-report-note.png`). Show: the note
   `Parachute/Reports/tally-…`: "It stopped on Android (render)", the code hash, the stack.
   Say: "Parachute keeps a short report in the applet's own vault. The AI reads it, and knows what broke and on which
   code. Nothing the applet read goes in it."
3. **The fix, with the AI's note and the diff** (`walkthrough/t721-phase1/01-review-diff.png`). Show: "What changed:
   Counts an empty list…", then "See code diff", +2 / −2 lines.
   Say: "The AI writes the fix and one line on what it changed. Review shows that line, and the exact lines that
   differ from the version you approved." Then Allow: it draws, and the same report note now says ok, for the new code.
4. **A frame says it can read all your vaults** (`walkthrough/t721-phase1/02-frame-card.png`). Show: the red line
   "Can read all your vaults.", and "Not approved: The device unlock was cancelled".
   Say: "A frame from your vault sees every vault on the device, so its card says so first. On a phone with your key,
   Use it is a signed approval, like an applet's Allow. Cancel the unlock and nothing changes."
