# The Parachute PIN, and choosing what confirms on this device (T-765 Phase 2)

**What is judged:** that Settings → This device → Security has one new choice, **Confirm with**: This device's unlock
(the default, as before) or Parachute PIN; that with the PIN chosen, every approval asks the PIN on Parachute's own
sheet and never the phone's screen lock; that a new PIN needs 6 digits or more; and that a forgotten PIN is set again
only with the recovery key. Look at: the Confirm with row and how the level choices read in each mode, the PIN sheet
over an agent's card and its 0–9 keypad, the idle lock's keypad, and the forgot-PIN screen's wording.

**Run it:** `PARACHUTE_CORE=<parachute-core> E2E_PORT=4637 SHOTS=walkthrough/t765-phase2 npx playwright test
e2e/levels.spec.ts e2e/approvalqueue.spec.ts --project=phone`. It starts a throwaway hub and the web build with a test
signer that follows the same rules as the app's Rust side. (On a phone, the same screens are in Settings → This device.)

1. **Set a PIN** (`walkthrough/t765-phase2/02-set-a-pin.png`). *"Under Security, Confirm with says This device's unlock.
   I tap Parachute PIN: it asks for a PIN of 6 digits or more first. Four digits aren't taken; six are."*
2. **Confirm with the PIN** (`walkthrough/t765-phase2/01-confirm-with.png`, and at phone width in dark,
   `01b-confirm-with-390-dark.png`). *"Now I choose Parachute PIN. It asks the PIN once to switch. The levels read Tap
   only or Parachute PIN, and the idle lock says the PIN opens it. The phone's own screen lock is out of it."*
3. **An agent's card asks the PIN** (`walkthrough/t765-phase2/03-approval-asks-pin.png`). *"Uni has three cards. Approve
   all asks my Parachute PIN once, on Parachute's sheet. The powerful one asks it again by itself. The device unlock is
   never asked."*
   The sheet has its own 0–9 keypad, with Clear and ⌫: *"On a phone the keyboard stays down. I tap the digits here,
   then Continue; a PIN can be 6 to 32 digits, so it never sends itself at six."*
4. **Forgot your PIN?** (`walkthrough/t765-phase2/04-forgot-pin.png`). *"Locked out with the PIN forgotten, I tap Forgot
   your PIN. Only my recovery key sets a new one; this device's own unlock can't. Another account's recovery key is
   refused."*
5. **The idle lock opens on the same keypad** (`walkthrough/t765-phase2/05-idle-lock-keypad.png`, and at 390 in dark,
   `05b-idle-lock-keypad-390-dark.png`). *"Locked after a minute. I tap the new PIN, fix a slip with ⌫, and Unlock. An
   older PIN with letters gets a plain box and no keypad."*
6. **Wrong tries.** *"Five wrong PINs, then a minute's wait, doubling each time after. Restarting the app or setting the
   clock back doesn't shorten it."* (Rust tests; no screen.)
