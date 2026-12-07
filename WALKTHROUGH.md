# Parachute's New Design System: Paper/Ink + OKLCH `derive()` + 10px + Sans Rows (T-589)

**What is judged:** the production theme engine derives every surface, ink, border, corner, bubble, and Daylight state
from one pure OKLCH `derive()` function with automatic WCAG 2.1 AA contrast clamping (≥ 4.5:1 text, ≥ 3.0:1 controls).
All UI chrome and list row titles use clean `Instrument Sans`, `Literata` serif is reserved for note reading prose, and
`Fraunces` names a place once at the top. Controls default to `10px` radius (`--radius-control`), pills are reserved for
chips and toasts, and legacy v1 user preferences and vault theme notes (`almanac`, `book`, `daylight`, deprecated
`STYLE_TOKENS`) migrate losslessly through `fromV1()`.

## Run it

```sh
npm run typecheck && npx vitest run && npm run catalogue -- --check && npm run build
```

For full hub-backed end-to-end verification (requires `parachute-core`):

```sh
PARACHUTE_CORE=<parachute-core binary> npx playwright test e2e/theme.spec.ts e2e/feel.spec.ts
```

## Steps

1. **Settings → Look, Paper Light (Desktop)** (`walkthrough/t589/01-desktop-look-paper-light.png`). Six semantic dials
   (Look, Appearance, Accent, Corners, Density, Daylight) plus Motion alongside a live preview built from real kit parts
   (`Card`, `Search`, `Choice`, `List`, `Button`, `Tag`) and live WCAG AA badge (`AA · 4.7:1`). Warm Paper ground
   (`#fbf7ef`), `10px` control radius, clean sans rows, soft square marks (no double-ring medallions), and indented
   dividers aligned to the text column.
2. **Settings → Look, Paper Dark (Desktop)** (`walkthrough/t589/02-desktop-look-paper-dark.png`). Warm espresso OKLCH
   surface ladder (`#181410` ground, `AA · 5.4:1`), live confirmation line via `Said`.
3. **Settings → Look, Daylight (Desktop)** (`walkthrough/t589/03-desktop-look-daylight.png`). Pure black on white,
   `2px` ink borders, inverted active controls, `0ms` motion (`AA · 15.1:1`) — computed entirely in `derive()` with
   zero per-component Daylight CSS hacks.
4. **Settings → Look, Ink + Sage (Desktop)** (`walkthrough/t589/04-desktop-look-ink-sage.png`). Crisp cool stone
   surface ladder (`#f9fafc` ground) with Sage accent (`AA · 5.8:1`).
5. **Settings list (Phone 390×844)** (`walkthrough/t589/05-phone-settings-list.png`). `Fraunces` display heading once
   at the top, clean `Instrument Sans` list rows, hairline dividers, and `Paper · Light` status aside after migrating a
   seeded legacy v1 `almanac` preference from `localStorage`.
6. **Settings → Look, Paper Light / Dark / Daylight (Phone 390×844)** (`walkthrough/t589/06-phone-look-paper-light.png`,
   `07-phone-look-paper-dark.png`, `08-phone-look-daylight.png`). Stacked responsive layout with dials above live kit
   parts preview.
