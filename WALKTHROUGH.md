# Nothing written is lost: Capture and the editor on the outbox (T-679, Phase 1 slice 2)

**What is judged:** what the person sees when they capture or edit while the vault can't be reached, and how an edit
that met another one is put right. Look at Capture's Waiting list, the notice on the note, and the Compare screen. Every
shot is the real web build in a phone-sized browser, against a real local hub (core 0.8.0), with the hub cut off by the
test.

**Run it:** `PARACHUTE_CORE=<path to parachute-core> WALKTHROUGH_DIR=walkthrough npx playwright test e2e/flightmode.spec.ts --project=phone`

1. **Capturing in a tunnel** — `walkthrough/t679-20-capture-waiting.png`
   The hub is cut off. Three notes in three modes and a voice note, each saved at once and cleared from the box.
   Waiting lists them with their folder and the time each was written; the voice note says its sound waits too.
2. **Back in reach** — `walkthrough/t679-21-capture-sent.png`
   The app was reloaded while still offline, and the list came back. On reconnect all four landed by themselves, in
   their own folders with their own dates, the voice note with its audio. No duplicates. Waiting is gone.
3. **An edit that met another** — `walkthrough/t679-22-copy-notice.png`
   An edit saved offline, while someone changed the same note. Nothing was overwritten: the edit was saved as a copy
   beside it, and the note says so, with Compare.
4. **Needs you** — `walkthrough/t679-23-needs-you-compare.png`
   The foot line says "1 needs you". Its sheet has Compare too.
5. **Compare** — `walkthrough/t679-24-compare.png`
   Both versions, the changed lines marked. Keep mine puts the offline words on the note and removes the copy. Use
   theirs removes the copy. Keep both leaves both notes. Each one clears Needs you.
