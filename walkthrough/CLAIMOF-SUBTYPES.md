# Walkthrough: an applet opens subtypes; callouts read as words

What is judged: a record whose type sits beneath the one an applet opens reaches that applet, with the record; and a
callout in Vault's list reads as words, not HTML.

**Run it:** `PARACHUTE_CORE=<parachute-core 0.9.1 or newer> npx playwright test e2e/openwith.spec.ts --project=phone -g "a type beneath"`.
Test data: `broth` has the parent `soup`, `soup` has the parent `recipe`; the applet Recipe box opens `recipe` in
`Recipes/`; the note `Recipes/Miso broth` is a `broth` holding one callout.

1. **Vault's list** (`claimof-subtypes/01-list-callout.png`, and in greyscale). Show the row Miso broth. Say: "A callout
   now reads as its emoji and words. Before, this line was raw HTML."
2. **A link to the record in the applet** (`02-link-in.png`). Show the ask naming Miso broth. Say: "This note is a broth.
   A broth is a soup, and a soup is a recipe, so Recipe box can open it."
3. **Press Open Recipe box** (`03-opened-with-record.png`). Show "Opened: Recipes/Miso broth". Say: "The applet opens
   with the note in hand. If another applet opened broths, that closer one would win."
