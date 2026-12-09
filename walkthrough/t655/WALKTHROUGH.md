# Links say how they link (T-655 Phase 1)

What is judged: a record's "Links to" and "Linked from" rows now say how each record links (author, mention), and a
reference reads as the record's name. Look at the grey line under each linked record.

How to run: `PARACHUTE_CORE=<parachute-core next> E2E_PORT=4391 WALKTHROUGH_DIR=walkthrough/t655 npx playwright test
e2e/viewer.spec.ts --project=phone -g "open it; browse"` (core `next` at 5c9f5d9, schema 34; the spec seeds a
"shelfbook" type, and Book 00's words link `[[Shelf/Book 01]]`).

1. **Open Book 01 in Vault, then "Fields, links, history, sharing".** Say: "Book 01 is linked from Book 00."
2. **The Linked from row** (`01-linked-from.png`). Say: "It now says how: a mention, in Book 00's words. A book's
   author would say author. Two ways to one record are two rows."
3. **Schema 35, not yet on any hub.** Shown in the render test `src/applet/vaultLinks.test.tsx`: the linked record's
   title instead of its path, a translator with no record yet as "no record by this name", and "And 8 more by
   mention." when the hub sent five of thirteen. Say: "When core moves to schema 35, Vault reads its new link shape
   the same day."
