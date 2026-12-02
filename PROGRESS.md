# T-476 (if_body_rev) progress

Done
- Implementer (Gemini Neon): `if_body_rev` plumbing through NoteEdit, the vault and vaults modules, applet-host, applets
  (vault, starter, writing, people, languages, library), frame, carried store, notion pack; parachute.d.ts; docs.
- Planner: core next returns `body_rev` only on `lines`/`find` reads and line-edit replies, not on a plain read, so the
  plumbing never fired against a real hub. Added `src/vault/bodyRev.ts`: the app makes `body_rev` from the body it read
  (core's own formula, checked byte for byte), in the one fetch chain (vault/client.ts `chainFor`) and in applet-host's
  MCP legs. Pieces (new on next) sends it too. Dropped two dead paths (approvals, pack receipts: read without a body).
- e2e/bodyrev.spec.ts: a real core-next hub, a trigger's webhook writes the transcript without moving updatedAt; the
  note editor, Vault's editor and Starter (vault module) each refuse the save and keep the words. Red on next app code
  (all three), red on the implementer's code without bodyRevFetch, green now. Skips on a hub without #210.

Next
- fresh review, PR to next, CI, squash merge

Open
- CI's e2e legs are core 0.8.0 and c84c16b (pre-#210): the new spec skips there; it ran locally on core next 122b9a4b.
