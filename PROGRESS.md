# T-765 Phase 1 progress (one approval sheet, card queue + Approve all, no silent pass)

Done:
- Rust: `levels.gate`/`pass` and `keyring.confirm`/`ask` take `pressed`; level none and a grace refuse `needs_press`
  without it; a typed passcode counts as the press. New `svc_card_queue` (read only) and `svc_card_answer_all`
  (routine only, batch refused whole, one gate). Tests in levels.rs, keyring.rs, approvals/tests.rs.
- Web: `ApprovalSheet` replaces the spent-tap sheet and the Vault yes/no sheet; broker keeps handed-over cards, shows
  the queue, calls Approve all, retries once on `needs_press`. e2eNative mirrors Rust.
- Tests: vitest (broker, ShellSheets), e2e approvalqueue (new, fake relay), service-http (level none), approvals (renamed,
  queue asserts; needs the Buzz relay: Services workflow).
- Docs: KEYRING.md, PERMISSIONS.md, APP-RECORD.md. Walkthrough: WALKTHROUGH.md, walkthrough/t765-phase1/.

Open:
- Hermes's typed /approve on a fresh tap still goes at the tap alone (no Rust gate there).
- The Room applet (outside this repo) should read `answer`'s `also` to draw cards Approve all answered.
- The Tauri invoke path (shellNative.ts) is not exercised by vitest or Playwright: needs a run in the app.
