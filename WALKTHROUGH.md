# Recording says up front whether the words will come (T-701 A1a)

**What is judged:** before anyone records, Capture says when this Parachute can't transcribe, and that the recording
is still saved; a long recording the hub transcribes in windows says how far it has got. Look at: the line under the
Save / Say it row, and "Transcribing 4 of 9…" in the recording's drawer.

**Run it:** `PARACHUTE_CORE=<parachute-core 0.8.0 or 0.9.1> WALKTHROUGH_DIR=walkthrough/t701 npx playwright test
e2e/capture.spec.ts --project=phone -g "transcription:"`. It starts a throwaway hub with no transcription engine
(`e2e/hub.ts`), so its `GET /api/vault` says `transcription: { enabled: false }`. The test hubs have no engine, so for
step 2 the test gives that one note's attachment list the progress a hub with an engine writes (`transcribe_progress`).

1. **Before recording** (`walkthrough/t701/01-notice.png`)
   Say: "This Parachute has no transcription engine. Capture says so before you record: it can't transcribe right
   now, and recordings are still saved. It doesn't ask for words it won't get. A hub that works shows nothing here."

2. **A long recording on its way** (`walkthrough/t701/02-progress.png`)
   Say: "A long recording the hub transcribes in pieces says how far it has got: four of nine."

Not shown, unit-tested: the same line on the app's recorder sheet for any applet that records (`src/views/DeviceSheets.test.tsx`);
Settings → a vault's details reads "Transcription: Remote server", "Off" or "Not working"; engine names
(`whisper-cpp`, `scribe-http`, `workers-ai`) never show (`src/vault/transcription.test.ts`). A hub that can't
transcribe isn't asked to (`transcribe: false`, no "words follow"), and when it says why (the newer `reason` / `hint`
fields) its own fix is shown (`src/applet/captureApplet.test.tsx`).
