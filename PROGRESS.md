# T-566 progress (Languages card reads in fields + People vCard batch import)

Done
- **Part A — Languages (`applets/languages.tsx`, `src/kit/packs/languages.json`, `docs/PACKS.md`, `src/kit/packs.test.ts`, `src/languages/reviews.test.ts`):**
  - Declared `reviews` (`type: "array"`) on `card` in `src/kit/packs/languages.json` (bumped pack version 3 → 4) and updated `docs/PACKS.md` and `src/kit/packs.test.ts`.
  - Switched card loading in `applets/languages.tsx` from `readAll(CARDS, true)` (50/page) to `loadCards(vault)` using `includeBody: false` (`limit: 500`, ≤4 list calls for 1,500 cards).
  - Updated `parseReviewLines`, `reviewDays`, `schedFromCard`, `cardFromRecord`, and the card detail `Reviews` drawer (`reviewListRows`) to read review history from `fields.reviews` (falling back to `body` when absent or behind an older build).
  - Added lazy legacy backfill (`needsReviewBackfill`, `backfillCardReviews`): unreviewed `new` cards (`state === "new"`, reps 0, no `last_reviewed`, no `ease`) trigger zero body fetches; legacy reviewed/SM-2 cards without `fields.reviews` have bodies read once (via `getRecord` when fewer calls than body paging, else 50/page body listing) and backfilled with ONLY `fields: { reviews }` via `vault.updateRecords` (falling back to `vault.updateRecord`), never overwriting `body`; refreshes the shell's kept card listing once after writing so subsequent opens read `fields.reviews` immediately with zero body fetches.
  - Updated answering (`answerCard` / `rate`): when `rec.body === undefined`, fetches the full record via `vault.getRecord(rec.id)` before appending, checks for concurrent answers from another device, preserves prior markdown lines, passes `if_updated_at` and `if_body_rev`, and writes both `fields` (including updated `reviews`) and `body`.
- **Part B — People (`applets/people.tsx`, `src/applet/peopleApplet.test.ts`):**
  - Extracted `importVCardContacts` and moved new-contact creation in `runVcfImport` from a per-record `vault.createRecord` loop to `vault.createRecords` in chunks of up to 500 (falling back to `vault.createRecord` when `typeof vault.createRecords !== "function"` or if a chunk fails).
  - Preserved intra-file duplicate matching & folding before batch creation, unique suffixed path collision avoidance across the batch (`Name`, `Name 2`, ...), best-effort `PHOTO` attachment on created contacts, and accurate `added` / `merged` / `unchanged` / `failed` counts.
- **Planner review fixes (Claude, molavh85):** People's refused batch no longer retries every contact one by one (which ran
  past the frame's 60 calls and counted contacts that landed on an older hub as failed). It lists People once, counts a
  landed contact (same fields) as made, moves one whose path someone else took to `Name N` (never takes their record or
  gives it our photo), and splits the rest in halves; a later refusal that landed from its front lists again. Photo
  fields go in one `updateRecords`. Tests for each, each red on the version before.
- **E2E (`e2e/batch.spec.ts`):**
  - Added end-to-end tests verifying Languages field-only card reads, one-time legacy backfill, zero-body-fetch reload, `Reviews` drawer rendering from `fields.reviews`, body-preserving answer writes, and People 65-contact (+ intra-file duplicate) batch vCard import in 1 POST frame call.

Next
- Claude review of uncommitted working tree changes.
- Commit, open PR to `next`, verify green CI, squash-merge into `next`.

Open
- A card answered on a device still running the old Languages code (applet cached from before the update) keeps a
  `fields.reviews` one line short until it's answered again on the new code (answering reads the body and takes the
  longer history). Window: until every device reloads the applet.
- People merges into existing contacts are still one read + one write each (as before T-566); a re-import of a big,
  mostly-known address book can still meet the frame budget.
- Deploy / publish / `apply.sh` on Aaron's vaults (Uni, once merged and live).
