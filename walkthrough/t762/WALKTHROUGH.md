# Vault: attached pictures show in the note, and the list can be put away (T-762)

**What is judged:** that a picture attached to a note shows in the note even when its words never mention it; that a
tap on any picture opens it large and closes easily; and that on a computer the list beside the note can be put away
to read across the page. Look at: the framed picture under the words (name under it, never wider than the page), the
viewer's head (name, 2 / 2, Save, Close), and the small panel button at the left of the note's head.

**Run it:** `PARACHUTE_CORE=<parachute-core> WALKTHROUGH_DIR=$PWD/walkthrough/t762 npx playwright test
e2e/auth.setup.ts e2e/vaultpage.spec.ts --project=setup --project=phone`. It starts a throwaway hub (core
0.9.1-pre.1 at a5058d8c here), makes a design note with one picture in its words and one only attached, and saves the
shots below. The before shots (`before/`) are the same note on `next` at b66da869.

1. **Before** (`before/phone-attached.png`, `before/desktop-attached.png`). Show: the attached picture as a row of text
   under *Attached*.
   Say: "A picture attached to a note but not written into it was only a file name in a list. You had to open each
   one to see it."
2. **The picture, in the note** (`phone-attached-picture.png`). Show: the second mockup framed under the words, its
   name under it; *Attached* now lists only the text file.
   Say: "Now it's drawn in the note, in the same frame as a picture in the words. It never shows twice, and files that
   aren't pictures stay in the list."
3. **Tap to see it large** (`phone-viewer.png`, `desktop-viewer.png`). Show: the viewer, "2 / 2", zoom, Save, Close.
   Say: "A tap opens the app's viewer on any picture, in the words or attached. Step through them, zoom, save. Close,
   Escape, or a tap outside the picture closes it."
4. **Put the list away** (`desktop-sidebar.png` → `desktop-collapsed.png`). Show: the panel button at the left of the
   note's head; after a click the list is gone and the note sits in the middle of the page.
   Say: "On a computer, this button, or the S key, puts the list away so the note has the page. Press it again and
   the list is back. It stays the way you left it."
5. **Wide things get the room** (`desktop-collapsed-pictures.png`, `desktop-collapsed-dark.png`,
   `daylight-collapsed-pictures.png`). Show: the wide picture and the table using the wider page, in light, dark and
   on the Daylight.
   Say: "Tables and pictures use the extra width. A phone is unchanged: it never had the list beside the note."

Not shown: an SVG stays in the *Attached* list (the app treats it as a document, not a picture) and opens from there.
The names under the pictures here are the hub's stored names; a hub that keeps the name a file came with shows that.
