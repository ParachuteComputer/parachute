# No more 5-second wait between approvals (T-765 Phase 0)

**What is judged:** that a second approval right after the first is one more press on the app's own sheet, not a
refusal and a wait; that the sheet says what is being approved in the app's words (never the applet's); and that a
Cancel still stops an applet from asking again straight away. Look at: the sheet's title and its one line, Cancel in
focus, and the refusal line after a Cancel.

**Run it:** `PARACHUTE_CORE=<parachute-core> E2E_PORT=4765 SHOTS=walkthrough/t765 npx playwright test
e2e/service-http.spec.ts --project=phone`. It starts a throwaway hub and a small applet, "Approve probe", whose one
button signs an approval request to a test server. (Uni's sealed cards walk the same path in `e2e/approvals.spec.ts`,
which needs the Buzz relay: the Services workflow runs it.)

1. **The first approval, as before.** *"I tap Approve in the applet. The device unlock comes up, I pass it, and the
   request is signed and sent. Nothing changed here."*
2. **A second one at once** (`t765/01-another-approval.png`). *"I tap Approve again right away. This used to say 'Tap
   again in a moment' and make me wait five seconds. Now the app asks on its own sheet: Another approval from Approve
   probe, with what it is: the request and the server. Cancel has the focus, and Approve only wakes up after a moment,
   so a stray tap can't answer it."*
3. **Approve on the sheet.** *"One press, and it goes through the same unlock as any approval. Each approval still
   gets its own deliberate press."*
4. **Cancel, and no nagging** (`t765/02-after-cancel.png`). *"If I press Cancel, nothing is sent. And if the applet
   asks again straight away, it's refused for five seconds: an applet can't keep putting the sheet in front of me
   after I said no."*
5. **Deny is its own thing** (no picture: `src/services/broker.test.ts`). *"Denying one of Uni's cards no longer uses
   up the tap for approving, and isn't held up by an approval a moment ago."*
6. **Allow doesn't hang** (no picture: the state lasts as long as the unlock). *"When an applet's code changed and I
   press Allow, the button says Signing… while the device signs, and the applet opens as soon as it has. Saving the
   approval to my main vault happens behind it; if that fails, a line over the applet says so."*
