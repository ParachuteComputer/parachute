# The applet bench (T-721 Phase 2)

What's judged: does the bench render real applets in the app's sealed frame without a hub, and does it catch what
breaks? Look at whether each screen is the applet as the app draws it, and at what the bench says next to it.

## Run it

```sh
npm ci && npx playwright install chromium
npx playwright test -c playwright.bench.config.ts            # 108 matrix cells + 6 fixtures, about 35s–1.5 min
npm run bench -- applets/starter.tsx --json                   # one applet, 27 cells, exit 0
npm run bench -- bench/fixtures/throws-on-render.tsx          # exit 1, says why
npm run bench -- applets/vault.tsx --viewports daylight --shots /tmp/shots   # a screenshot per cell
```

The page itself, while a server runs (`npx vite build -c vite.bench.config.ts && npx vite preview -c vite.bench.config.ts`):
`http://localhost:4183/?applet=vault&theme=daylight&state=sample&webview=old`

## Steps

1. **Starter on a phone, light, a lived-in vault** (`01-starter-phone-light.png`)
   "This is Starter in the app's own sealed frame, on a vault that exists only in memory. No hub, no sign-in: it loads in
   well under a second."

2. **Vault on the Daylight DC-1, read as its old WebView reads CSS** (`02-vault-daylight-dc1-old-webview.png`)
   "The Daylight cells serve the kit's CSS as Chromium before 108 reads it. Look at the rows: each title sits 50 pixels
   in. That's the kit's `:has()` rules being dropped on the DC-1. The bench showed it; the new CSS guard now lists those
   rules by name."

3. **Capture in dark, with the vault refusing every call** (`03-capture-dark-refused.png`)
   "The refused state answers every read with 403 and every write with 503. Capture says it couldn't read Inbox and
   offers Try again. That's the pass: an honest message, not a crash or a blank screen."

4. **Parts on a desktop, empty vault** (`04-parts-desktop.png`)
   "Every part of the kit, drawn live at 1440 wide. All four shipped applets run through 27 cells each."

5. **A broken applet, caught** (`05-throws-on-render-caught.png`)
   "This fixture throws as it draws. The kit shows 'This applet stopped', and the bench fails the cell with that reason.
   The other fixtures fail too, each for its own reason: a compile error, an escape attempt, sideways scroll, a bar
   short of the foot. So a green matrix means something."

6. **The CLI an AI runs** (terminal)
   "An AI that wrote an applet runs one command and gets JSON: ok, and for each cell what broke. Exit 0 when it's
   clean, 1 when it isn't."

   ```
   $ npm run bench -- bench/fixtures/broken-syntax.tsx --states sample --viewports phone --themes light --json
   { "ok": false, "summary": { "cells": 1, "passed": 0, "failed": 1 },
     "cells": [{ "theme": "light", "viewport": "phone", "state": "sample", "ok": false,
       "problems": ["error: broken-syntax couldn't be read: Unexpected token, expected \",\" (5:38)", "nothing mounted"], … }] }
   ```
