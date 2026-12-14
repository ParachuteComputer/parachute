# T-721: Daylight DC-1 old-WebView `:has()` fix walkthrough

What's judged: does the Daylight DC-1 (`webview=old`, modelling Chromium <105 where `:has()` selectors are dropped whole) render text-only rows flush left with zero 50px indent, keep `Page` body margins clean, and pass the full 3×3×3 applet bench matrix with `KNOWN_HAS` cleared to zero?

## Verification commands

```sh
npx vitest run src/kit/oldWebviewCss.test.ts src/kit/oldWebviewClasses.test.tsx src/kit/frameCss.test.ts
npx playwright test -c playwright.bench.config.ts
npm run bench -- applets/vault.tsx --themes daylight,light --viewports daylight,phone --states sample --shots walkthrough/t721-daylight-fix/vault
npm run bench -- applets/starter.tsx --themes daylight --viewports daylight --states sample --shots walkthrough/t721-daylight-fix/starter --no-build
npm run bench -- applets/parts.tsx --themes daylight --viewports daylight --states sample --shots walkthrough/t721-daylight-fix/parts --no-build
```

## Screenshots

1. **Vault on Daylight DC-1 (`webview=old`)** (`vault/daylight-daylight-sample.png`)
   Compare against the pre-fix capture (`walkthrough/t721-bench/02-vault-daylight-dc1-old-webview.png`): every text-only row ("Garden plan", "Seed list", "A very long title…", "Reading", …) now sits flush left under "Undated" with zero 50px indent, and `Page` keeps `margin: 0` on `body`.

2. **Vault on modern Chromium (`phone`, Daylight)** (`vault/daylight-phone-sample.png`)
   Row alignment, hairlines, and page margins match the `webview=old` Daylight DC-1 capture.

3. **Starter on Daylight DC-1 (`webview=old`)** (`starter/daylight-daylight-sample.png`)
   Text-only rows sit flush left under `Notes · 4` with crisp full-width hairlines.

4. **Parts catalogue on Daylight DC-1 (`webview=old`)** (`parts/daylight-daylight-sample.png`)
   All kit parts render cleanly in Daylight under `webview=old` (`114/114` bench matrix cells and fixtures passed).
