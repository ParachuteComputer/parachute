# Vault's New note named by its first line, a calm empty vault, and cleaner sign-out and Settings (T-601, 0.9.1)

**What is judged:** that a note written with New note is saved under its first line (`Notes/Architecture Notes`), so a
`[[Architecture Notes]]` link finds it, and that no note shows a hex or ULID as its title; that an empty vault on a
computer is one calm column with nothing cut short; and that sign-out, a stopped applet and Settings › Applets each
leave one clear next step. Look at: the path in the note's bar, the big title, the Start here rows, the wikilink's colour.

**Run it:** `T601_SHOTS=walkthrough PARACHUTE_CORE=<parachute-core 0.9.0> E2E_PORT=4391 npx playwright test
--project=phone e2e/newnote.spec.ts`. It starts a throwaway hub, makes an empty vault `loft`, and writes in `kitchen`.

1. **An empty vault on a computer** (`walkthrough/t601-01-empty-desktop.png`). *"A new vault, at 1280 wide. One column
   in the middle, New note beside the name. Start here says each line whole; before, it sat in a narrow strip on the
   left with New note a thousand pixels away."*
2. **The same on a phone** (`walkthrough/t601-02-empty-phone.png`). *"At 390 wide the longer lines wrap to two, with no
   dots at the end."*
3. **New note** (`walkthrough/t601-03-new-note.png`). *"I tap New note and write Architecture Notes, two sections and a
   task. It is kept at Notes/Architecture Notes, and its title is that line, said once. Before, it was kept under twenty
   random letters, and that was its heading."*
4. **A link finds it** (`walkthrough/t601-04-wikilink.png`). *"Another note says Read [[Architecture Notes]] first. The
   link is live and opens it."*
5. **An older note** (`walkthrough/t601-05-old-hex-note.png`). *"A note New note made before this, still under its
   hex. Its first line is the title now; the hex is nowhere on screen."*

Not shot here (covered by tests in `src/views/Settings.signout.test.tsx` and `AppletScreen.crash.test.tsx`): signing out
of the last vault goes to the first screen with "Signed out of kitchen."; a Parachute with one vault shows one Sign in
again / Sign out pair and "Look for other vaults there"; an applet that stops shows "Counter stopped: …" under the bar
with Copy error · Reload · Revoke; Settings › Applets says Applets once and its button reads "Check again that applets
are sealed".
