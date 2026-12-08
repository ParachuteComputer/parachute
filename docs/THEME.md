# The theme

The look of the whole app comes from one note: the app's own screens, the frame (launcher, vaults, notes) and every
applet. Until you change it, the app uses the built-in Parachute theme: **Paper** (warm linen surfaces with earthy ink
contrast), Terracotta accent, calm `10px` soft corners, regular density, and three bundled typefaces: **Fraunces**
(display face naming a place once at the top), **Literata** (serif reserved for note and journal reading prose), and
**Instrument Sans** (clean sans for list rows, labels, timestamps, inputs, and buttons).

All colors, surfaces, borders, corners, and Daylight inversion are computed from six semantic dials by one pure OKLCH
`derive()` function (`src/theme/derive.ts`) with automatic WCAG 2.1 AA contrast clamping (≥ 4.5:1 text, ≥ 3.0:1
controls):

- **Look:** `paper` (warm linen/espresso, default) or `ink` (crisp cool stone/slate-obsidian).
- **Appearance (`scheme`):** `system` (follow the device), `light`, or `dark`.
- **Accent:** one of six curated presets (`terracotta`, `slate`, `sage`, `plum`, `ochre`, `graphite`) or any custom
  `#rrggbb` hex color (automatically clamped to WCAG AA).
- **Corners:** `sharp` (`4px`), `soft` (`10px`, default), or `round` (`999px` pill buttons, `18px` cards). Pills are
  always reserved for chips and toasts (`--radius-pill`).
- **Density:** `compact`, `regular`, or `roomy`.
- **Daylight:** high-contrast black on white, `2px` ink rules, `0ms` motion for e-paper screens. Handled purely inside
  `derive()` with zero per-component hacks. Settings → Look toggles Daylight on this device only (an e-paper screen
  reporting `(update: slow)` or `(monochrome)` gets it automatically).

## The note

`Parachute/Theme` in your home vault, tagged `parachute-theme`. The theme sits in its `fields.theme` (on older vaults
where fields are called `metadata`, in `metadata.theme`):

```json
{
  "look": "paper",
  "scheme": "system",
  "accent": "terracotta",
  "corners": "soft",
  "density": "regular",
  "motion": "flowing",
  "daylight": false,
  "fonts": {
    "serif": "\"Literata\", \"Literata fallback\", \"Iowan Old Style\", \"Palatino Linotype\", Palatino, \"Noto Serif\", \"Noto Serif Devanagari\", \"Kohinoor Devanagari\", Georgia, serif",
    "sans": "\"Instrument Sans\", \"Instrument Sans fallback\", system-ui, -apple-system, \"Segoe UI\", Roboto, \"Noto Sans\", \"Noto Sans Devanagari\", \"Kohinoor Devanagari\", sans-serif",
    "mono": "ui-monospace, \"SF Mono\", Menlo, Consolas, monospace",
    "display": "\"Fraunces\", \"Fraunces fallback\", \"Literata\", \"Noto Serif Devanagari\", \"Kohinoor Devanagari\", Georgia, serif"
  }
}
```

| Key | What it sets |
|---|---|
| `look` | `paper` (default) or `ink`. Legacy v1 looks migrate automatically via `fromV1()`: `almanac` → `paper`, `book` → `paper`, `daylight` → `paper` + `daylight: true`. |
| `scheme` | `system` (follow the device), `light` or `dark`. |
| `accent` | One of `terracotta`, `slate`, `sage`, `plum`, `ochre`, `graphite`, or any `#rrggbb` / `#rgb` hex color. Contrast-clamped automatically to WCAG AA. |
| `corners` | `sharp` (`4px`), `soft` (`10px`, default), or `round`. |
| `density` | `compact`, `regular`, or `roomy`: padding, gaps, text size, and leading. |
| `motion` | `flowing` (sheets rise and screens arrive briefly) or `still` (nothing moves). A device set to reduce motion, an e-paper screen, or Daylight is always still. |
| `daylight` | `true` or `false` (default `false`; usually controlled per-device in Settings → Look). |
| `fonts` | `display` (Fraunces), `serif` (Literata for reading prose), `sans` (Instrument Sans for UI), and `mono`. All three app faces are bundled locally with zero network fetches. |
| `colors`, `dark` | Optional explicit palette overrides (`bg`, `surface`, `text`, `muted`, `line`, `accent`, `danger`) if written by an agent; untouched v1 default palettes are stripped on migration so existing users inherit OKLCH Paper cleanly. |

Every key is optional. Anything omitted or malformed falls back to the built-in value, and legacy v1 theme notes
(including deprecated `tokens` maps) migrate cleanly without errors via `fromV1()`. A color must be hex or
`rgb()`/`hsl()`/`oklch()`/`oklab()` with plain numbers — nothing can load a URL or inject CSS.

## Changing it

- **In the app:** Settings → Look. Six semantic dials (Look, Appearance, Accent, Corners, Density, Daylight) plus Motion,
  alongside a live preview built from real kit parts and a live WCAG AA contrast badge. Choosing any vault-synced dial
  copies the theme into your main vault on first change (copy-on-write). Daylight is kept on this device only.
- **By your agent:** update `Parachute/Theme` with `fields.theme`, e.g. `{ "look": "ink", "accent": "sage", "density": "roomy" }`.

The app follows the note live over WebSocket and keeps the last copy locally so it opens in your look even offline.

## Bundle themes

A bundle record (`Parachute/Bundles/<id>`, [NAVIGATION.md](NAVIGATION.md#bundles)) may optionally include a `theme`
object under `fields.bundle.theme` to style that bundle as its own world. It is validated through the exact same strict
parser and sanitizer (`src/theme/theme.ts`) as `Parachute/Theme` — malformed values or CSS injection attempts are dropped.

Resolution order (lowest to highest priority):

1. **Shipped default** (`DEFAULT_THEME`: Paper, soft `10px` corners, Terracotta accent).
2. **Personal `Parachute/Theme`** fallback in your home vault (any dial the bundle leaves out inherits from here, and
   bundles without a `theme` block use `Parachute/Theme` directly).
3. **Active bundle's `theme`** (if present on the open bundle).
4. **Device-local screen and accessibility overrides** (Daylight e-paper mode via `SCREEN_KEY`, OS
   `prefers-reduced-motion`).

**Inviolable safety surfaces:** permission/grant cards (`.grant-card`), confirmation sheets (`.sheet`), and the Settings
escape hatch (`.home-bar-settings`, `main.settings`) always bind to guaranteed-contrast shell tokens (`--safe-*`), so a
custom bundle theme can never make security prompts or Settings illegible.

## In an applet

The kit's parts (`Page`, `List`, `Button`, `Write`, `Note` and the rest, [WRITE-AN-APPLET.md](WRITE-AN-APPLET.md)) are
drawn on these derived tokens automatically. Every token is exposed as a CSS variable on `:root` and in `theme.get()` /
`useTheme()`:

### OKLCH surface ladder & ink

| Token | Role |
|---|---|
| `--ground`, `--bg` | Page canvas ground (`--bg` is the public alias for `--ground`). |
| `--surface` | Elevated surface (cards, sheets, active segment thumb). |
| `--fill` | Quiet tonal surface fill (search fields, inputs, marks, secondary surfaces). |
| `--tint` | Subtle ink-alpha hover/pointer wash. |
| `--accent-fill` | Tinted accent wash (active badges, callouts, quotes, tinted bubbles). |
| `--ink`, `--text` | Primary text ink (`--text` is the public alias for `--ink`, ≥ 4.5:1). |
| `--ink-muted`, `--muted` | Secondary text ink (`--muted` is the public alias for `--ink-muted`, ≥ 4.5:1). |
| `--ink-subtle` | Quiet icon/metadata ink (≥ 3:1). |
| `--accent` | Text/link/focus accent (contrast-clamped ≥ 4.5:1). |
| `--accent-solid`, `--primary` | Solid accent fill for primary actions (`--primary` is the public alias, ≥ 3:1). |
| `--on-accent`, `--on-primary` | Ink on solid accent (`--on-primary` is the public alias, ≥ 4.5:1). |
| `--accent-text` | Text ink on `--accent-fill` (≥ 4.5:1). |
| `--danger` | Destructive/error ink (≥ 4.5:1). |
| `--line` | Subtle ink-alpha hairline divider. |
| `--line-strong` | Control/focus border (≥ 3:1; solid black in Daylight). |

### Messaging bubbles & Daylight-collapsing surface tokens

| Token | Role |
|---|---|
| `--bubble-mine`, `--bubble-mine-ink` | Filled tinted bubble for your messages and its ink. |
| `--bubble-theirs`, `--bubble-theirs-ink` | Subtle tonal fill for incoming messages and its ink. |
| `--bubble-border` | Bubble border (`transparent` in light/dark, solid ink in Daylight). |
| `--field-border`, `--card-border` | Input and card border color (collapses to solid ink in Daylight). |
| `--seg-active-bg`, `--seg-active-ink` | Active segmented control fill and ink (inverts in Daylight). |
| `--current-bg`, `--current-ink` | Active navigation/row highlight fill and ink (inverts in Daylight). |
| `--meter-border` | Meter track outline (`transparent` in light/dark, solid ink in Daylight). |
| `--tag-wants-bg`, `--tag-wants-ink` | Attention tag fill and ink (inverts in Daylight). |

### Corners, borders, elevation, density & typography

| Token | Role |
|---|---|
| `--radius-control` | Control corner radius (`4px` sharp, `10px` soft default, `999px` round). |
| `--radius` | The density's corner (`8px` compact, `10px` regular, `12px` roomy), as before T-589: for an applet's own cards and images, never a pill. |
| `--radius-input` | Input & search box corner radius (`4px` sharp, `10px` soft default, `14px` round). |
| `--radius-card` | Card & sheet corner radius (`6px` sharp, `14px` soft default, `18px` round). |
| `--radius-pill` | Pill radius (`999px`), reserved for chips and toasts. |
| `--radius-seg`, `--radius-seg-inner` | Segmented control outer and inner radii. |
| `--border-w`, `--divider-w` | Control border width (`1px`, `2px` in Daylight) and divider hairline (`1px`, `1.5px` in Daylight). |
| `--shadow-card`, `--shadow-sheet`, `--shadow-seg` | Soft elevations (`none` in Daylight). |
| `--title-weight`, `--measure` | Display heading weight (`500`) and max reading width (`760px`). |
| `--pad`, `--gap`, `--size`, `--leading` | Density padding, spacing gap, base font size, and line height. |
| `--display`, `--serif`, `--sans`, `--mono` | Bundled font stacks (Fraunces, Literata, Instrument Sans, monospace). |

### Older names, kept

An applet written before T-589 may read the 32 style tokens of the four looks. Each is still there, in CSS and in
`theme.get()`, worked out from the tokens above; a theme record can no longer set them one by one. `--card-fill`,
`--field-fill`, `--entry-fill`, `--button-fill`, `--label-ink`, `--line-head`, `--line-row`, `--line-card`,
`--line-quote`, `--field-line`, `--entry-line`, `--button-line`, `--card-edges`, `--field-edges`, `--field-pad`,
`--radius-field`, `--radius-entry`, `--radius-button`, `--label-transform`, `--label-caps`, `--label-track`, and
`--sky-top`, `--sky-mid`, `--sky-foot` (the retired sky: the ground). In Daylight `theme.look` reads `daylight`, as it did.

Space comes in steps of 4: `--s1` 4, `--s2` 8, `--s3` 12, `--s4` 16, `--s5` 24, `--s6` 32 px, beside `--pad` and `--gap`;
`--row` is the minimum tappable row height.

Motion comes from three curves (`--ease-out`, `--ease-in-out`, `--ease-drawer`) and four timing tokens: `--t-instant`
(0 ms, immediate press highlights), `--t-quick` (150 ms, press scale and quick transitions), `--t-state` (200 ms,
arrivals, state changes, and page slides on `--shift` 18 px), and `--t-sheet` (300 ms, drawers, sheets, and toasts).
Under reduced motion, e-paper screens, Daylight, or `still`, all timings collapse to `0ms`.

Text sizes come from one scale on `--size`: `--fs-display` (2.6×), `--fs-title` (2×), `--fs-head` (1.35×),
`--fs-lead` (1.12×), `--fs-body` (1×), `--fs-small` (0.875×), and `--fs-label` (0.75×).

## The order of styles

Every applet's frame gets the look in four layers:
1. **The tokens:** derived CSS variables on `:root`, the older names among them.
2. **The base** (`@layer parachute.base`, `src/kit/base.css`).
3. **The parts** (`@layer parachute.parts`, `src/kit/parts.css`).
4. **The applet's own CSS** (unlayered, always winning over the kit).
