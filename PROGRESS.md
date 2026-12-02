# T-476 progress (batch writes and wide field listings over the frame)

Done
- Implementer (Gemini Neon): `vault.createRecords` / `vault.updateRecords` (one frame call each, at most 500, every record judged
  before any write), field/path-only listings at up to 500 a page (bodies and links keep 50), Languages seeds in 2 batches
  and keeps what it made in state, docs, unit tests, e2e/batch.spec.ts.
- Planner review fixes (Claude): a resumed 500-page no longer reads 505 and ends a listing early on a hub capped at 500
  (test goes red on the old code: 995 of 1,500); the hub page is 500 only when asked past 200; a failed batch forgets every
  record it named; the speculative REST batch PATCH probe removed (no core has it) with its records.ts special case;
  batch replies checked for one record per record sent; Languages seeding holds the card-making guard and dedupes by id;
  docs say updateRecords is not all-or-none.
- Checks: typecheck, vitest (149 files, 1,992 tests), build, e2e batch + languages on core 0.9.0-pre.2 and 0.8.0.

Next
- Commit, rebase on origin/next, PR to next, CI, squash merge (`--match-head-commit`).

Open
- Languages still reads cards 50 a page (their review history lives in the body); a learner with 1,500 cards still needs
  ~30 reads to open it. Fix needs the history in fields or bodies read lazily.
- People's vCard import and Writing's 50-a-page field listing could use the new calls.
