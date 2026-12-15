# Vault: a long note reads like a page (T-738)

**What is judged:** that a long design note in Vault reads calmly on a phone, a computer, in dark and on the Daylight;
that a wide table and wide code never push the page sideways; that code has Copy; that a picture is framed with its
name. Look at: the table (columns you can read, scrolled in its own frame), the code block's corner, the picture's
caption, the files listed under the note.

**Run it:** `PARACHUTE_CORE=<parachute-core> WALKTHROUGH_DIR=$PWD/walkthrough/t738 npx playwright test
e2e/auth.setup.ts e2e/vaultreading.spec.ts --project=setup --project=phone`. It starts a throwaway hub (core 0.9.0
here), makes the note and its picture there, and saves the shots below. The before shots (`before/`) are the same
spec on `next` at 06b8c3ea.

1. **The table** (`before/phone-table.png` → `phone-table.png`). Show: before, "Tablet" broken into T-a-b-le-t; after,
   a framed table with readable columns, scrolled sideways inside its frame.
   Say: "A wide table used to be squeezed into the phone until words broke letter by letter. Now it keeps its columns
   and scrolls inside its own frame. The page itself never moves sideways."
2. **Code, with Copy** (`phone-table.png`, lower half). Show: the code block's Copy in its corner.
   Say: "Code keeps its frame still and scrolls inside it. Copy puts the code on the clipboard, nothing else."
3. **The picture** (`before/phone-picture.png` → `phone-picture.png`). Show: the mockup framed, its name under it, and
   *Attached* with the file the words don't show.
   Say: "A picture is framed with its name under it; a tap opens it. Files attached to the note that its words don't
   show are listed under it."
4. **A computer** (`desktop-top.png`, `desktop-table.png`). Show: the list beside the note, the note at a book's
   measure, the open note marked in the list.
   Say: "Beside the list, the note keeps a reading measure, with headings that say where you are."
5. **Dark and Daylight** (`desktop-dark.png`, `phone-dark-table.png`, `daylight-table.png`). Show: the same frames in
   dark, and in black ink on the Daylight.
   Say: "It is drawn only from the theme's own colours, so dark and the Daylight's ink each draw it their way.
   Nothing moves."

Notes: the caption shows a size where the hub lists one (core 0.9 lists none for a file attached by its path), and a
file's name where the hub kept the name it came with (T-700); core 0.9 shows the stored name, as in the shot.
