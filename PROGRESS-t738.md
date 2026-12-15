# T-738 progress: Vault reading glow-up

(PROGRESS.md and WALKTHROUGH.md at the root belong to other runs and #407 rewrites WALKTHROUGH.md; this run keeps its
own files so the PR merges cleanly: this file and walkthrough/t738/WALKTHROUGH.md.)

## Done
1. Baseline: e2e/vaultpage.spec.ts (a design note: headings, long prose, wide table, wide code, wikilinks, an
   attached PNG) against a real hub (core 0.9.0); "before" shots in walkthrough/t738/before/.
   Before: no page overflow, but the table squeezes columns to 36px ("T/a/b/le/t" stacked letters); code scrolls but has
   no Copy; the picture is unframed with no name; desktop note sits left in its pane.

2. Reading CSS: measure (68ch, article centered in the pane), heading rhythm, quiet quotes and inline code; a table
   is its own scroll frame (columns ≥ 6em); code's frame holds still and the code scrolls in it.
3. reading.tsx: Copy on code (portal of the kit Button into each `pre`, app.copy), picture caption (name, size),
   Attached list (vaults.attachments, feature-detected: the hub's list, so a file still in the outbox shows once sent). officialFiles.ts lists the new file;
   the test loader gives react-dom. 44px tap targets on touch; the open note marked by a rule in the list.
4. vitest vaultReading.test.tsx (red with vault.tsx reverted; the redraw case red with the watcher off); e2e
   vaultpage.spec.ts (red on next: columns 36px, no Copy, no caption); after shots; walkthrough/t738/WALKTHROUGH.md.

## Next
- Independent review, fix, final checks, PR.
