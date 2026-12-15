# T-738 progress: Vault reading glow-up

(PROGRESS.md and WALKTHROUGH.md at the root belong to other runs and #407 rewrites WALKTHROUGH.md; this run keeps its
own files so the PR merges cleanly: this file and walkthrough/t738/WALKTHROUGH.md.)

## Done
1. Baseline: e2e/vaultreading.spec.ts (a design note: headings, long prose, wide table, wide code, wikilinks, an
   attached PNG) against a real hub (core 0.9.0); "before" shots in walkthrough/t738/before/.
   Before: no page overflow, but the table squeezes columns to 36px ("T/a/b/le/t" stacked letters); code scrolls but has
   no Copy; the picture is unframed with no name; desktop note sits left in its pane.

## Next
2. Reading CSS (measure, headings, table as its own scroll frame, code frame) + Copy on code (portal, kit Button).
3. Picture frame + caption (name, size), Attached files list, list/nav polish, tap targets; dark + Daylight.
4. Tests, after shots, review, PR.
