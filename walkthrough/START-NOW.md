# Start now: what your old AI knows about you, as your first note

**What is judged:** whether someone leaving ChatGPT or Claude can do this in two minutes without help, and whether the
key check says enough. Look at: the two buttons side by side, the replaced key and the password it only points to.

Run it: `npm run dev`, sign in to a vault of your own, then Vault → Types and tables → **From ChatGPT or Claude**
(or open `/v/<vault>/start-now`). These pictures are from `e2e/startnow.spec.ts` on the real build and a real
parachute-core 0.9.0 (`WALKTHROUGH_DIR=… npx playwright test --project=phone e2e/startnow.spec.ts`). The potter and the key are made up.

1. **The way in** (`start-now/01-beside-notion.png`). *"Coming from ChatGPT or Claude? It's right beside Import from Notion."*
2. **Ask** (`start-now/02-start-now.png`). *"Copy one question, and ask your old AI what it knows about you."*
3. **Paste and check** (`start-now/03-checked.png`). *"Paste the answer. Anything that looks like a key is taken out. A password is only pointed to; you decide."*
4. **Save** (`start-now/04-saved.png`). *"Save, and there's one line to give your new AI."*
5. **The note** (`start-now/05-the-note.png`). *"It's an ordinary note, and it says who wrote it."*
