# Confirm with is per device; the synced "PIN + unlock" is gone (T-765)

**What is judged:** that Security has two levels per action, **Tap only** or **confirm**, and that confirm means what
this device's own **Confirm with** says: the fingerprint or screen lock on a phone or laptop, the Parachute PIN alone on
a Daylight. A PIN set on one device never puts a PIN in front of the fingerprint on another, and never asks the PIN and
then the unlock. A device an earlier build left at "PIN + unlock" goes back to one prompt by itself.

**How these were taken:** the web build with the test signer (`VITE_E2E_SIGNER=1`, which follows the Rust rules),
no hub, the Security section at 390 px, each as `-light`, `-dark` and `-daylight`. The levels and PIN were set in the
test signer's tab storage before the page loaded. With a hub, `SHOTS=walkthrough/t765-per-device-confirm npx playwright
test e2e/levels.spec.ts --project=phone -g "per-device Confirm with screens"` takes the same two screens by walking
Settings. On a device: Settings → This device → Security.

1. **A phone on its fingerprint, with a PIN kept, levels left at "PIN + unlock" by an earlier build**
   (`t765-per-device-confirm/01-unlock-pin-kept-*.png`). *"Approval cards: Tap only or Unlock, and Unlock is on.
   Approving an applet's code: Always unlock, a plain line. No PIN + unlock anywhere. Under the PIN: not asked while
   this device confirms with its own unlock; it asks for this PIN only to change it, remove it, or choose it under
   Confirm with."*
2. **A device confirming with the PIN (a Daylight)** (`t765-per-device-confirm/02-confirm-with-pin-*.png`). *"Approval
   cards: Tap only or Parachute PIN. Approving code: Always Parachute PIN. The PIN row lists everything it asks for."*
3. **Approving code and a less careful setting on screen 1's device** (no screen; `levels.spec.ts` "a device an earlier
   build left at PIN + unlock…", not run here: no `parachute-core`). *"No PIN box on the card and no PIN sheet: the
   unlock alone."*
