# T-641 A1: who made what, in a shared vault

What is judged: the Made by filter on a shared vault's notes, the name asked before the first invite, and the honest
labels on notes from before sharing. Look at the row under the buttons and the first words of each note line.

**Run it:** `PARACHUTE_CORE=<parachute-core 0.9.0-pre.2+folders> E2E_CORE_NEXT=1 T641_SHOTS=walkthrough/t641 npx playwright test --project setup --project signs-in --no-deps e2e/auth.setup.ts e2e/sharing.spec.ts`
(two real hubs, two browser profiles: Aaron owns `recipes`, Bo joins it). Screenshots: `phone/` (Pixel 7) and `desktop/` (1280 wide).

1. **Your name, first.** `02-your-name-first.png`
   "Before the first invite, Parachute asks your name, the one the people you share with will see. Two short lines say what sharing gives them and how you each appear."
2. **The invite, on Bo's side.** `05-accept.png`
   "Bo sees who invited him, what he can do, and the name he'll appear as."
3. **Who made what.** `03-made-by-everyone.png`
   "In a shared vault each note starts with who made it. Notes from before sharing say so plainly: Imported, Starter note, Before sharing. Nothing is made up."
4. **Made by.** `04-made-by-bo.png`
   "Pick Bo and you see only what Bo wrote himself. His AI has its own choice, so the two stay apart."
5. **Your own vault stays quiet.** (kitchen, checked in the test)
   "A vault that is only yours shows no names and no filter."

Not shown: Settings › Your account › Your name. It appears only on Parachute Cloud once Cloud serves `GET /account/summary`
with `display_name` (C2), which no test hub has yet.
