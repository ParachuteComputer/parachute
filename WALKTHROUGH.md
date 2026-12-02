# Walkthrough: an empty vault welcomes you (T-476)

**What is being judged:** the empty state of a new vault, now that vaults start with no notes. Look at the words (short,
plain?) and whether each line is a real way on. Screens are from the real web build against a throwaway local hub
(`e2e/hub.ts`), with a made-up vault, `attic`.

**Run it:** `PARACHUTE_CORE=<parachute-core> WELCOME_SHOTS=walkthrough npx playwright test --project=phone e2e/welcome.spec.ts`

1. **Before** (`walkthrough/01-before-empty-vault.png`). "Nothing written here yet. New note starts one." An empty
   vault said that and nothing more.
2. **After** (`walkthrough/02-empty-vault.png`). One line on what a vault is for, then *Start here*: Write a note,
   Connect your AI, Open Applets, each a tap. Under them, the five-minute guide on parachute.computer. In your main
   vault there is a Capture line too.
3. **One note** (`walkthrough/03-one-note.png`). The welcome is gone; the note is listed.
4. **The plain view** (`walkthrough/04-plain-view.png`). With Vault set aside, the app's own view says the same, as links.
