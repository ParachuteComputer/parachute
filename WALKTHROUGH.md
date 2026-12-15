# One approval sheet, a queue with Approve all, and no silent approvals (T-765 Phase 1)

**What is judged:** that every approval an applet asks for now lands on one Parachute sheet ("«Applet» asks"), over the
whole app including its bars; that with several of Uni's cards waiting, one tap shows "1 of N" and Approve all takes the
routine ones with one unlock, never the powerful one; and that an approval which would pass with nothing on screen
(Tap only, or a grace) now waits for a press on that sheet. Look at: the sheet's header and count, the list under
Approve all, the three buttons of one height, and the unlock count in the test.

**Run it:** `PARACHUTE_CORE=<parachute-core> E2E_PORT=4765 SHOTS=walkthrough/t765-phase1 npx playwright test
e2e/service-http.spec.ts e2e/approvalqueue.spec.ts --project=phone`. It starts a throwaway hub, a fake relay with four
of Uni's cards in a room, and two small applets: "Rooms" (draws the cards) and "Approve probe" (signs a request to a test
server).

1. **One sheet** (`walkthrough/t765-phase1/01-approval-sheet.png`). *"A second approval right after the first comes up
   on Parachute's own sheet: Approve probe asks, and what it is, the request and the server, in the app's words. The
   grey covers the whole screen, the bar too, so nothing in the applet can pass for it. Cancel has the focus; Approve
   wakes up after a moment."*
2. **Several cards waiting** (`walkthrough/t765-phase1/02-queue-approve-all.png`). *"Uni has four cards in this room. I
   tap Approve on one. The sheet says 1 of 4, what this one is, and that Approve all 3 takes it and the two other
   routine ones, each listed in the app's words. The DNS change is powerful, so it isn't in the list."*
3. **Approve all.** *"One press and one unlock, and all three are answered. Uni gets three answers."*
4. **The powerful one by itself.** *"I tap the DNS card straight after. No wait: one more press on the sheet, then its
   own unlock, as a powerful card always asks."*
5. **No silent approvals.** *"At Tap only, an approval used to go through on the tap alone. Now Rust refuses it until I
   press Approve on Parachute's sheet, so nothing is approved with nothing on screen. The same holds inside the
   grace after an unlock on Android."*
