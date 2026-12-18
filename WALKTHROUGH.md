# The Parachute PIN, made whole: its own sheet, dots and keypad, Lock now (T-765 Phase 2)

**What is judged:** that setting a PIN is a guided two-step sheet defaulting to **Numbers only** (`inputMode="numeric"`,
`pattern="[0-9]*"`, dots and a 0–9 keypad) with a one-tap **Letters & numbers** toggle for a passphrase; that tapping
Parachute PIN under Confirm with, with no PIN yet, sets one and switches to it in one go; that every PIN screen (a
gate's sheet, the lock screen) opens the matching keypad for the kept PIN; that Security Settings explicitly names what
gates ask for the PIN and whether Idle lock is Off, with a calm **Lock now** button to try it right away; and that
Settings → Security reads in plain words, every row laid out the same. Look at: the Numbers only / Letters & numbers
toggle, the dots filling, the mismatch message, the PIN gates summary, the disabled buttons (grey, still legible), and
each screen in Light, Dark and Daylight.

**Run it:** `PARACHUTE_CORE=<parachute-core> E2E_PORT=4637 SHOTS=walkthrough/t765-phase2 npx playwright test
e2e/levels.spec.ts e2e/approvalqueue.spec.ts --project=phone`. It starts a throwaway hub and the web build with a test
signer that follows the same rules as the app's Rust side. Screens are 390 px wide, each as `-light`, `-dark` and
`-daylight`. On a device: Settings → This device → Security.

1. **Security, before a PIN** (`01-security-no-pin-*.png`). *"Security says plainly what it does. Each choice is a
   label, one line on what it means now, and the options in full width. At the foot: Parachute PIN, Not set, and Set a
   PIN."*
2. **Set a PIN** (`02-set-pin-step1-*.png`, `03-set-pin-step2-mismatch-*.png`). *"Set a PIN opens a sheet with its own
   keypad. Six dots fill as I tap; at six it says I can go on or keep adding. Next, then the same again. A slip says
   'Those didn't match' and clears, so I just type it again."* (From Confirm with → Parachute PIN, the same sheet is titled
   "Set a Parachute PIN", says the PIN replaces the screen lock here, and switches to it on Save.)
3. **The PIN in charge** (`04-security-pin-on-*.png`, `04b-security-pin-row-*.png`). *"Confirm with now says
   Parachute PIN. Approving code says Always Parachute PIN, as a line, not a lone button. Lock now sits under Lock
   after. The PIN row says it's set, with Change PIN and Forgot PIN."*
4. **Any gate asks on the same sheet** (`05-pin-sheet-*.png`; over an agent's cards, `03-approval-asks-pin.png`).
   *"Turning the lock off is less careful, so the PIN sheet says exactly that, and asks. The screen behind it, bar and
   all, is dimmed."*
5. **The lock screen** (`06-idle-lock-*.png`, `07-forgot-pin-*.png`). *"Lock now: Parachute is locked. A wrong PIN says
   so under the dots, and the dots clear. Forgot your PIN takes the recovery key; this device's own unlock can't."*
6. **Wrong tries.** *"Five wrong PINs, then a minute's wait, doubling each time after. Restarting the app or setting the
   clock back doesn't shorten it."* (Rust tests; no screen.)
