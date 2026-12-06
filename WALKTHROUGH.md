# Wave 1A: reading a note is reading; Edit keeps your place (T-593)

**What is judged:** in Vault, a tap in a note's words no longer turns it into Markdown. One quiet bar, held at the
note's head, says where the note is and holds **Edit**; writing starts at the paragraph you were reading, and **Done**
(or Escape) brings you back to the same spot. Look at the bar and at where the paragraph sits before and after Edit.

## Run it

```sh
PARACHUTE_CORE=<parachute-core binary> WALKTHROUGH_DIR=$PWD/walkthrough/t593 \
  npx playwright test --project=setup --project=phone e2e/vaultreading.spec.ts
```

(A long note seeded into the test hub; the computer at 1280×800, the phone at Pixel 7 size. The spec prints the
scroll and caret numbers it checks.)

## Steps

1. **Reading, mid-note** (`walkthrough/t593/computer-1-reading.png`). "A long note, read halfway down. Taps in a
   paragraph, a heading, a table or code just read: nothing turns into Markdown. Edit stays in the bar at the top."
2. **Edit, same place** (`computer-2-writing.png`). "Edit. Paragraph 4.3 stays where it was on screen, and the caret
   starts at its first word, not at the end of the file. Typing moves nothing."
3. **On a phone** (`phone-1-reading.png`, then `phone-2-writing.png`). "The same on a phone: the bar holds Edit, then
   Done, above the words, where the keyboard never covers it."
4. **Done or Escape** (no new shot: same as step 1). "Done, or Escape, and you are reading the same paragraph, to the
   pixel. On a phone, Back closes the writing, not the note."
5. **A published note** (`published-discard.png`). "A published note saves when you say. Cancel with words not saved
   asks first: Discard, or Keep editing."

Numbers from the last run (scroll position of the note, block offset under the bar):
computer 2215 → Edit 2758 (the Markdown is taller) → typing 2758 → Escape 2215, block 80 px → 80 px; phone 2968 →
3511 → 3511 → 2968, block 80 px → 80 px. Caret 3443 of 6242, at "Paragraph 4.3"; before this change it went to 6242
of 6242 and the page to its top.
