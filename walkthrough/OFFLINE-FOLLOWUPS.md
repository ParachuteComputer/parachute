# Offline follow-ups: a new note is made once; a refused write waits alone (T-679)

**What is judged:** that a second New note starts empty while the first is still being saved, and that one write the
vault refuses no longer holds the others. Look at the empty box in the first picture and the four buttons in the second.

The pictures are from the real build against a real parachute-core (0.9.1-pre.1). To make them again, with
`PARACHUTE_CORE` set to a parachute-core binary:

```sh
T601_SHOTS=/tmp/shots WALKTHROUGH_DIR=/tmp/shots npx playwright test e2e/newnote.spec.ts e2e/outbox.spec.ts --project=phone
```

1. **New note, twice** (`offline-followups/01-new-note-empty.png`). In Vault, write a note, tap Back at once, and tap New
   note. *"The next note starts empty, even while the last one is still being saved. Before, it brought the same words
   back and saved them twice."*
2. **A write the vault refuses** (`offline-followups/02-not-allowed.png`). Open "1 needs you". *"This one wasn't
   allowed, so it waits here with its words. The two written after it went through."*
3. **Try again** (`offline-followups/03-sent.png`). Tap Try again once the vault allows it. *"Once you have access again,
   it goes. Nothing was lost."*
