# T-685 PR 1: Theme & Shell Visual Craft Foundation

What's being judged: Light & Dark OKLCH surface separation and OLED dark elevation, non-inverted dark segmented controls, rich dark primary buttons with white text, WCAG-AA-clamped semantic status tokens, a balanced phone and tablet bottom bar (equal tabs, centered, any count that fits; translucent in Light/Dark), Daylight-scoped grayscale & crisp Daylight preservation, `<Glyph />` top-bar icons & deduplicated root applet titles, compact sans top bar titles, collapsed Look accessibility telemetry, unwrapped mobile Applets rows + quiet footer, and `>= 44px` mobile touch targets.

Captured against the production web build (`npm run build` + `vite preview`) in headless Chromium across Phone (`390 × 844`) and Desktop (`1280 × 800`) in Light, Dark, and Daylight modes (`0` page errors, `0px` horizontal overflow).

## Key Screens (`walkthrough/t685-theme-shell/`)

1. **Settings → Look (Light & Dark, Phone & Desktop)**
   - `t685-theme-shell/look-desktop-light.png` & `t685-theme-shell/look-phone-light.png`
     Cards (`#fffdfa`) lift cleanly off warm linen ground (`#f4f0e7`, RGB Δ `25.5`) with subtle 1px border and soft ambient shadow. Compact 15px Instrument Sans top bar (`‹ Settings  Look  ⋯`). Developer contrast telemetry (`AA · ...`, `ground / surface / fill / wash / accent`) sits collapsed inside `▸ Accessibility details`.
   - `t685-theme-shell/look-desktop-dark.png` & `t685-theme-shell/look-phone-dark.png`
     OLED warm obsidian ground (`#0c0a08`) → elevated surface (`#191714`) → raised active segment thumb (`#26221f` with top inner bevel) over recessed track (`#060504`). Primary `Save` button uses rich terracotta (`#be4929`) with crisp `#ffffff` ink.
   - `t685-theme-shell/look-phone-daylight.png` & `t685-theme-shell/look-desktop-daylight.png`
     Pure `#ffffff` / `#000000`, `2px` ink borders, `none` shadows, `0ms` motion, solid opaque bottom bar.

2. **Applets Launcher (Phone & Desktop)**
   - `t685-theme-shell/applets-phone-light.png`, `t685-theme-shell/applets-phone-dark.png`, `t685-theme-shell/applets-desktop-dark.png`
     On mobile, `[Pin]` and `[Make it mine]` wrap cleanly into `.entry-actions` aligned beneath the description so descriptions span full width without 5-line cramping. `Parts for building applets` sits in a quiet footer at the bottom. Icon grayscale is removed outside Daylight.

3. **Open Applets: Capture & Vault (Top Bar Craft & Full-Width Mobile Bar)**
   - `t685-theme-shell/capture-phone-light.png` & `t685-theme-shell/capture-desktop-dark.png`
     Root `<Page title="Capture">` suppresses the duplicate top bar title visually while keeping `‹ Applets`, `⋯`, and accessible `.bar-title` intact (`toBeVisible()` + `toContainText("Capture")`).
   - `t685-theme-shell/vault-phone-dark.png` & `t685-theme-shell/vault-phone-daylight.png`
     When `<Page title>` differs from the applet name (`Notes` vs `Vault`), the top bar renders `<Glyph />` as a crisp SVG beside `Vault` (no raw Unicode string interpolation). Mobile bottom bar shares the full 390px width among its 3 tabs, frosted (`blur(16px)`) in Light/Dark and solid opaque with clean white inactive `Settings` tab in Daylight.

4. **Bottom bar on a portrait tablet (Aaron's Daylight tablet, 12-17)**
   - `t685-theme-shell/tablet-8-tabs-daylight.png` & `t685-theme-shell/tablet-8-tabs-light.png` (768 × 1024, 6 pinned + Applets + Settings)
     Every tab is the same width (Applets and Settings too, no longer squeezed to 54px beside 96px tabs), the row is centered, nothing scrolls.
   - `t685-theme-shell/phone-3-tabs-light.png` (390 × 844): three equal tabs across the whole width.
   - Only a bar whose names can't fit scrolls, under the held Applets | Settings pair (`e2e/barfit.spec.ts`).
   - Run: `PARACHUTE_CORE=<parachute-core> SHOTS=walkthrough/t685-theme-shell npx playwright test --project=setup --project=phone --no-deps auth.setup barbalance`
