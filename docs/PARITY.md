# Platform capabilities & Uni app compatibility

The platform supports Nostr relay services (`kind: "nostr-relay"`), HTTP services (`kind: "http"` with NIP-98 signing,
`approve` ops, and `join` ops), services with a token (`auth: token`) or their own OAuth sign-in (`auth: oauth2`), and the Techne/ATProto protocol bridge
(`fields.techne`). Personal/Uni applets (Rooms, Mail, Calendar, Matrix, Areas, Accounts, Sessions, Today, People,
Library, Languages, Writing, Pieces, Techne) live directly in users' vaults rather than in this repository.

## Built-in platform capabilities

- **Drawer applets (`window.uni`, contract 2):** Existing drawer applets run as written against vaults on the hub
  (`e2e/drawer.spec.ts`).
- **Services broker (`src/services/`, `src/applet/services.ts`):** Nostr relays (NIP-42 auth, scoped publish/subscribe,
  Blossom media upload/get, NIP-44 private notes, `services.cleanImage`), NIP-98 HTTP requests, requests with a
  token or an OAuth sign-in (held by the shell, never exposed to applets), approval cards & secret requests
  (`services.card`, `services.answer`, `services.secret`), and UnifiedPush notifications (`services/push-gateway`).
  Tested in `e2e/services.spec.ts`, `e2e/service-http.spec.ts`, `e2e/service-nostr.spec.ts`, `e2e/oauthservice.spec.ts`, `e2e/approvals.spec.ts`,
  `e2e/allowcard.spec.ts`, and `src-tauri/tests/`.
- **Techne / ATProto bridge (`src/applet/modules/techne.ts`, `docs/design/TECHNE.md`):** Program sign-in, per-circle
  checkboxes, first-write approval sheet, and revocation in Settings (`src/applet/techne.test.ts`,
  `e2e/service-techne.spec.ts`, `src-tauri/tests/techne_program.rs`).
- **Device & shell APIs:** Voice recording (`voice.record`, `voice.start`, `e2e/devices.spec.ts`, `e2e/recorder.spec.ts`,
  `e2e/voice.spec.ts`), file picker & Downloads save (`app.pick`, `app.save`), external links (`app.openLink`), note
  links (`<vault>:<ULID>`, `/surface/.../v/<vault>/n/<id>`, `[[wikilink]]`, `e2e/notelinks.spec.ts`), per-applet local
  storage, security levels (`e2e/levels.spec.ts`), and OTA updates (`src/shell/updates.test.ts`).
- **Official applets (`applets/`):** `vault` and `capture` (long recordings included), plus `parts` and `starter`.
  Connect an AI is a screen of the app (`/connect`), not an applet.
