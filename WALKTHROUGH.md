# A Capture mode can ask for speakers (T-701 A2)

**What is judged:** one optional switch on a Capture mode, "Ask for speakers". A voice note saved in that mode asks
the vault to tell the speakers apart (`transcription: { diarize: true }` on the attach); a mode without it sends
nothing new. There is no Meeting mode built in, no attendee picker and no speaker screen (D9). Look at: the switch at
the foot of the Add mode sheet, and the note saved to Meeting.

**Run it:** `PARACHUTE_CORE=<parachute-core 0.8.0 or later> WALKTHROUGH_DIR=walkthrough/t701a2 npx playwright test
e2e/capture.spec.ts --project=phone -g "speakers hint"`. It starts a throwaway hub (`e2e/hub.ts`) and reads the
attach requests the app sends.

1. **Add a mode that asks for speakers** (`walkthrough/t701a2/t701a2-01-ask-for-speakers-phone.png`)
   Say: "Make a mode called Meeting, and tap Ask for speakers. It's off unless you turn it on."

2. **Say it in that mode** (`walkthrough/t701a2/t701a2-02-saved-to-meeting-phone.png`)
   Say: "A voice note in Meeting asks your Parachute to tell the speakers apart. In Inbox it asks nothing new. A hub
   that can't do it yet keeps the wish, so another engine can add the speakers later."

Not shown, unit-tested: a mode an AI wrote with `speakers: auto` shows as on and keeps `auto` until tapped
(`src/applet/captureModes.test.tsx`); changing mode while recording asks for the mode the note lands in
(`src/kit/voiceNote.test.tsx`); a long recording carries the hint on every part and never on the one whole file
(`src/shell/recorder/send.test.ts`, `src/applet/vaultDeps.test.ts`); notes kept for later carry it when they go
(`src/vault/outbox/flusher.test.ts`).
