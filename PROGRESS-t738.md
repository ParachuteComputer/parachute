# T-738 progress: Vault reading glow-up

(PROGRESS.md and WALKTHROUGH.md at the root belong to other runs and #407 rewrites WALKTHROUGH.md; this run keeps its
own files so the PR merges cleanly: this file and walkthrough/t738/WALKTHROUGH.md.)

## Done
1. Baseline: e2e/vaultpage.spec.ts (a design note: headings, long prose, wide table, wide code, wikilinks, an
   attached PNG) against a real hub (core 0.9.0); "before" shots in walkthrough/t738/before/.
   Before: no page overflow, but the table squeezes columns to 36px ("T/a/b/le/t" stacked letters); code scrolls but has
   no Copy; the picture is unframed with no name; desktop note sits left in its pane.

2. Reading CSS: the kit's measure and leading kept (36em ≈ 66ch, 1.65: the same as the Edit box, which e2e/vaultnotes.spec.ts holds; an 1.7 leading tried here broke it on CI), heading rhythm, quiet quotes and inline code; a table
   is its own scroll frame (columns ≥ 6em); code's frame holds still and the code scrolls in it.
3. reading.tsx: Copy on code (portal of the kit Button into each `pre`, app.copy), picture caption (name, size),
   Attached list (vaults.attachments, feature-detected: the hub's list, so a file still in the outbox shows once sent). officialFiles.ts lists the new file;
   the test loader gives react-dom. 44px tap targets on touch; the open note marked by a rule in the list.
4. vitest vaultReading.test.tsx (red with vault.tsx reverted; the redraw case red with the watcher off); e2e
   vaultpage.spec.ts (red on next: columns 36px, no Copy, no caption); after shots; walkthrough/t738/WALKTHROUGH.md.

5. Review rounds 1–3 (cap reached): T-593's e2e/vaultreading.spec.ts restored (it had been overwritten; the new spec
   is e2e/vaultpage.spec.ts); embeds matched as the Note draws them; re-read on outbox sends; no article cap; plain
   file words; failed open said. PR #408 opened against next.

## Open
- vaults.attachments answers from a 10 s cache (src/applet/files.ts attachmentLists): a re-read just after an outbox
  send can return the old list until the note changes or reopens.
- The kit's own .pa-note table (other applets, the frame's NoteView) still squeezes wide tables; Vault alone is fixed.
- Both wikilinks in the fixture lead nowhere, so the shots don't compare a live link with a missing one.
- A tiny sliver of scrolled content shows above the sticky bar in scrolled shots (also how the bar sat before).
