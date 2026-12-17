# Make it mine on a hub where an applet takes admin (T-685)

**What is judged:** on a Parachute where making an applet takes admin of the whole vault (core #317), **Make it mine**
asks once for temporary permission in plain words, goes to the hub, comes back to the same sheet, and one more tap
finishes the copy. On an older Parachute it is one tap, as before.

**Run it:** `PARACHUTE_CORE=<parachute-core next, #317 or later> WALKTHROUGH_DIR=$PWD/walkthrough/t685 npx playwright test e2e/mine.spec.ts:15 --project=phone`
(throwaway hubs on loopback; the pictures below come from that run, phone size).

1. **The sheet** (`walkthrough/t685/04-make-it-mine.png`). From Applets, *Make Vault mine*. *"Make it mine opens the same
   sheet as before: a copy goes into your vault as your own applet."*
2. **Permission asked** (`04b-needs-admin.png`). After the tap, this Parachute refuses the copy from the everyday
   sign-in. The sheet says why, plainly, with **Confirm permission**. *"This Parachute wants admin for a new applet.
   Nothing was copied. One button asks for it."*
3. **Back with permission** (`04c-permission-ready.png`). The hub gives the admin and the app lands back on the sheet:
   *Temporary permission is ready.* *"Back on the same sheet. One more tap."*
4. **Done** (`b1-make-it-mine.png`). The copy runs on the bar in Vault's place; the admin is ended at once. *"The
   copy is yours, and the app no longer holds admin."*
