# Writes kept for later: Waiting to send (T-679, Phase 1 slice 1)

**What is judged:** what the person sees when an applet writes while its vault can't be reached, or the vault refuses
the write. Look at the one quiet line above the bar and the Waiting to send sheet it opens. Every shot is the real web
build in a phone-sized browser, against a real local hub; a small test applet calls `vault.queue` as any applet would.

**Run it:** `PARACHUTE_CORE=<path to parachute-core> WALKTHROUGH_DIR=walkthrough npx playwright test e2e/outbox.spec.ts --project=phone`

1. **Written in a tunnel** — `walkthrough/t679-10-waiting-line.png`
   The phone is offline. The applet saved two notes; above the bar one quiet line says "2 waiting to send". No alarm.
2. **What waits** — `walkthrough/t679-11-waiting-sheet.png`
   A tap opens Waiting to send: "Kept on this device. It goes to your vault when it can be reached." Each note, its
   folder and when it was written, and Send now. Back online, both go on their own and the line goes.
3. **Changed elsewhere meanwhile** — `walkthrough/t679-12-conflict-copy.png`
   Someone edited the note after this device read it. Nothing is overwritten: the person's version is saved beside it as
   "Plan (offline copy …)". Needs you says so, with Open your copy and Open the note.
4. **The vault said no** — `walkthrough/t679-13-refused.png`
   The vault refused one note (a 422). It waits here with the vault's words; Save as plain note, Save as file, or Discard
   (asked twice). The other note was sent.
5. **Signed out by the hub** — `walkthrough/t679-14-needs-sign-in.png`
   The hub refused the sign-in. Both notes are kept, with Sign in to kitchen (or save as a file, or discard). Once the sign-in is renewed they go.
