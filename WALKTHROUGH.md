# The Parachute PIN, made whole: its own sheet, dots and keypad, Lock now (T-765 Phase 2)

**What is judged:** that setting a PIN is a guided two-step sheet that starts on **Numbers only** (dots and a 0–9
keypad; a numeric keyboard where a keyboard shows) with **Letters & numbers** one tap away; that every later PIN screen
opens the keyboard that fits the PIN kept; that under the PIN, Security says what asks for it now and whether Lock after
is Off, beside Lock now; and that Lock now shows the lock screen at once. Look at: the Numbers only / Letters & numbers
choice, the "Asks for this PIN" box, and each screen in Light, Dark and Daylight.

**Run it:** `PARACHUTE_CORE=<parachute-core> E2E_PORT=4637 SHOTS=walkthrough/t765-phase2 npx playwright test
e2e/levels.spec.ts e2e/approvalqueue.spec.ts --project=phone`. It starts a throwaway hub and the web build with a test
signer that follows the same rules as the app's Rust side. Screens are 390 px wide, each as `-light`, `-dark` and
`-daylight`. On a device: Settings → This device → Security.

1. **Security, before a PIN** (`01-security-no-pin-*.png`). *"Security says plainly what it does. Each choice is a
   label, one line on what it means now, and the options in full width. At the foot: Parachute PIN, Not set, and Set a
   PIN."*
2. **Set a PIN** (`02-set-pin-step1-*.png`, `03-set-pin-step2-mismatch-*.png`). *"Set a PIN opens a sheet on Numbers only,
   with its own keypad; Letters & numbers is one tap if I'd rather a passphrase. Six dots fill as I tap; at six it says I can go on or keep adding. Next, then the same again. A slip says
   'Those didn't match' and clears, so I just type it again."* (From Confirm with → Parachute PIN, the same sheet is titled
   "Set a Parachute PIN", says the PIN replaces the screen lock here, and switches to it on Save.)
3. **The PIN in charge** (`04-security-pin-on-*.png`, `04b-security-pin-row-*.png`). *"Confirm with now says
   Parachute PIN. Approving code says Always Parachute PIN, as a line, not a lone button. Lock now sits under Lock
   after. The PIN row says it's set, and what asks for it now: approval cards, applet code, the lock, my key. If Lock after
   is Off, it says so, so I know why nothing locked; Lock now tries the PIN at once."*
4. **Any gate asks on the same sheet** (`05-pin-sheet-*.png`; over an agent's cards, `03-approval-asks-pin.png`).
   *"Turning the lock off is less careful, so the PIN sheet says exactly that, and asks. The screen behind it, bar and
   all, is dimmed."*
5. **The lock screen** (`06-idle-lock-*.png`, `07-forgot-pin-*.png`). *"Lock now: Parachute is locked. A wrong PIN says
   so under the dots, and the dots clear. Forgot your PIN takes the recovery key; this device's own unlock can't."*
6. **Wrong tries.** *"Five wrong PINs, then a minute's wait, doubling each time after. Restarting the app or setting the
   clock back doesn't shorten it."* (Rust tests; no screen.)
