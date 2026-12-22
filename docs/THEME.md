# The theme

The look of the whole app comes from one note: the app's own screens, the frame (launcher, vaults, notes) and every
applet. Until you change it, the app uses the built-in Parachute theme: **Paper** (warm linen surfaces with earthy ink
contrast), Terracotta accent, calm `10px` soft corners, regular density, and three bundled typefaces: **Fraunces**
(display face naming a place once at the top), **Literata** (serif reserved for note and journal reading prose), and
**Instrument Sans** (clean sans for list rows, labels, timestamps, inputs, and buttons).

All colors, surfaces, borders, corners, and Daylight inversion are computed from six semantic dials by one pure OKLCH
`derive()` function (`src/theme/derive.ts`) with automatic WCAG 2.1 AA contrast clamping (≥ 4.5:1 text, ≥ 3.0:1
controls):

- **Look:** `paper` (warm linen/espresso, default) or `ink` (crisp cool stone/slate-obsidian), plus three extended
  palette families via `palette`: `studio`, `gallery`, and `broadsheet` (see [LOOK.md](LOOK.md)).
- **Appearance (`scheme`):** `system` (follow the device), `light`, or `dark`.
- **Accent:** one of six curated presets (`terracotta`, `slate`, `sage`, `plum`, `ochre`, `graphite`) or any custom
  `#rrggbb` hex color (automatically clamped to WCAG AA).
- **Corners:** `sharp` (`4px`), `soft` (`10px`, default), or `round` (`999px` pill buttons, `18px` cards). Pills are
  always reserved for chips and toasts (`--radius-pill`).
- **Density:** `compact`, `regular`, or `roomy`.
- **Daylight:** high-contrast black on white, `2px` ink rules, `0ms` motion for e-paper screens. Handled purely inside
  `derive()` with zero per-component hacks. Settings → Look toggles Daylight on this device only (an e-paper screen
  reporting `(update: slow)` or `(monochrome)` gets it automatically).

Beyond the dials, a theme can set **materials**: corners, borders, shadows, a gradient and texture for the page's
ground, the type scale and motion times ([Materials](#materials)). They are values too, each held to its own grammar.

And it can carry a **stylesheet**: real CSS, in fenced `css` blocks in the note's body ([The stylesheet](#the-stylesheet)).
It restyles your notes' screens and your applets, never Settings, the bar or a card that asks you something, and it runs
on a device only once you have previewed it and tapped **Keep** there.

## The note

`Parachute/Theme` in your home vault. On schema-34 vaults (`schema_version >= 34`), the record has type
`parachute/theme` and its keys sit directly at the top level of `fields`. On older vaults, it is tagged
`parachute-theme` and the keys sit under `fields.theme` (or `metadata.theme`):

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
| `palette` | Optional extended Look palette family: `studio` (nearer `ink`), `gallery` (nearer `paper`), or `broadsheet` (nearer `paper`). `look` stays set to the nearer base family (`paper` or `ink`) so older apps draw cleanly and preserve `palette`; if an older app changes `look` to the other base family, `look` wins. |
| `scheme` | `system` (follow the device), `light` or `dark`. |
| `accent` | One of `terracotta`, `slate`, `sage`, `plum`, `ochre`, `graphite`, or any `#rrggbb` / `#rgb` hex color. Contrast-clamped automatically to WCAG AA. |
| `corners` | `sharp` (`4px`), `soft` (`10px`, default), or `round`. |
| `density` | `compact`, `regular`, or `roomy`: padding, gaps, text size, and leading. |
| `motion` | `flowing` (sheets rise and screens arrive briefly) or `still` (nothing moves). A device set to reduce motion, an e-paper screen, or Daylight is always still. |
| `daylight` | `true` or `false` (default `false`; usually controlled per-device in Settings → Look). |
| `fonts` | `display` (Fraunces), `serif` (Literata for reading prose), `sans` (Instrument Sans for UI), and `mono`. All three app faces are bundled locally with zero network fetches; so are each bundled Look's own (LOOK.md), which a stack may name too. |
| `colors`, `dark` | Optional explicit palette overrides (`bg`, `surface`, `text`, `muted`, `line`, `accent`, `danger`) if written by an agent; the app clamps `text`, `muted`, `accent` and `danger` to WCAG AA (`≥ 4.5:1` on `bg` and `surface`) and keeps what is drawn from them (button ink, washes, strong borders) at AA too, leaving colours that already pass untouched; a see-through `bg` or `surface` is drawn opaque. `line` is used as written. Untouched v1 default palettes are stripped on migration so existing users inherit OKLCH Paper cleanly. |

Every key is optional. Anything omitted or malformed falls back to the built-in value, and legacy v1 theme notes
(including deprecated `tokens` maps) migrate cleanly without errors via `fromV1()`. A color must be hex or
`rgb()`/`hsl()`/`oklch()`/`oklab()` with plain numbers — no field can load a URL or inject CSS. CSS goes in the
note's body, as a stylesheet ([below](#the-stylesheet)).

## Materials

An optional `materials` key beside the dials (`src/theme/materials.ts`). Each value has its own grammar and range; a
value outside them is the built-in one, and the rest stand. No grammar admits `url(`, `var(`, `attr(`, `env(`,
`image-set(`, a `;`, a brace, a comment or a backslash: what reaches CSS is written by the app from the parsed parts.

```json
{
  "radius": { "control": "pill", "input": "12px", "card": "20px" },
  "border": "1.5px",
  "shadow": { "card": "0 1px 2px rgb(0 0 0 / 0.1), 0 12px 32px -12px rgb(0 0 0 / 0.34)", "sheet": "none" },
  "type": { "titleWeight": 650, "scale": 1.25, "titleTrack": "-0.02em", "label": "caps" },
  "motion": { "quick": 120, "state": 160, "sheet": 240, "ease": [0.2, 0.9, 0.1, 1] },
  "ground": "linear-gradient(180deg, #f6efe2, #e9dcc6)",
  "texture": "grain",
  "textureStrength": 0.06,
  "faces": [{ "family": "My Display", "file": "my-display.woff2", "weight": "400 700", "style": "normal" }]
}
```

| Key | Takes | Sets |
|---|---|---|
| `radius` | `control`, `input`, `card`: `0`–`28px` each (a number is px); `control` may be `pill` | The corners, in place of the `corners` dial's (a control's corner moves the segmented control's with it). |
| `border` | `1px`, `1.5px` or `2px` | Borders and dividers. |
| `shadow` | `card`, `sheet`, `seg`: `none`, or one to three layers of `[inset] <x> <y> [<blur> [<spread>]] <colour>`, each length within ±64px, the colour as for `colors` | The depth of cards, sheets and the segmented control. |
| `type` | `titleWeight` `300`–`800`; `scale` a ratio `1.125`–`1.333`; `titleTrack` `-0.04em`–`0.04em`; `label` `plain`, `caps` or `small-caps` | The display title's weight and tracking (`--title-track`), every text size as steps of the ratio over `--size`, and label casing/tracking (`--label-transform`, `--label-caps`, `--label-track`). |
| `motion` | `quick`, `state`, `sheet`: `0`–`400` ms; `ease` four numbers of a `cubic-bezier` (x `0`–`1`) | The times and the arriving curve. Still is still whatever they say: the still rules come after them. |
| `ground` | `linear-gradient(…)` or `radial-gradient(…)`: an optional direction (`180deg`, `to bottom right`) or shape (`circle at top`), then two to six colours | The page's ground. Its colours are clamped so text keeps 4.5:1, and quiet marks and control borders 3:1, on every colour and everywhere between. |
| `texture`, `textureStrength` | `none`, `grain`, `linen`, `dots` or `grid`; strength `0`–`0.12` (`0.05` if left out) | A fine texture over the ground, drawn by the app in the ink. Text on the ground is clamped to keep 4.5:1 where a mark falls too; where colour overrides (`colors`, `dark`) leave no room for that, the texture is drawn fainter, or not at all. |
| `faces` | Up to 4 entries `{ family, file, weight?, style? }`: `file` is a WOFF2 attached to the theme note (`wOF2` magic, ≤ 400 KB); `family` may never match any carried app face or CSS generic | Read and checked today (a carried name is refused); not drawn yet: reading the attached file and writing its `@font-face` as a `data:` URL comes with the font decision. Safety surfaces stay on the carried faces either way. |

- **Daylight** keeps the corners and the type and draws its own borders, no shadows, no gradient and no texture.
- **The safety surfaces** (below) draw none of them.
- **A setup's theme** may carry materials too; each value it gives wins over the person's.
- **An older Parachute** ignores `materials`, and a tap in its Settings keeps the key as it is.
- In Settings → Look three of them are dials: **Type** (Balanced, Crisp, Editorial: `type`), **Depth** (Flat, Soft, Lifted: `shadow`) and **Texture**.

## The stylesheet

Write CSS in the body of `Parachute/Theme`, in fenced `css` blocks. The app joins the blocks in order; the words around
them are yours and are ignored. A body with no `css` block (today's one sentence) has no stylesheet.

````markdown
A warmer evening look. Cards lift; the launcher's groups get more air.

```css
.pa-card { box-shadow: 0 1px 0 var(--line), 0 18px 40px -22px rgb(0 0 0 / .35); }
.launcher-group { margin-block: 14px; }
@keyframes settle { from { transform: translateY(6px); opacity: .85; } }
.pa-list li { animation: settle var(--t-state) var(--ease-out) both; }
```
````

- **Where it runs:** in the frame (the launcher, a vault, a note, Open with) and on each applet's own screen. Never in
  the app's own document: Settings, the bar, the PIN, the idle lock, the update line and every card that asks you
  something are drawn without it. Not in an embed, not in an applet's section in Settings.
- **When it runs:** on a device only after you preview it there and tap **Keep**, or while you preview it. A sheet
  written into the note any other way (your AI, another device) waits: the line above the bar says *Your look has
  changed* with **Preview**, and the device goes on drawing the look it kept, sheet and dials together. A sheet is
  kept by its hash, on the device, so it holds offline and after a restart. **Off on this device** in Settings → Look
  turns it off here until it changes. A kept sheet on screen when the app stopped, before the app once went to the
  background with it showing (or the page was told it closed), is off at the next start until you keep it again.
- **When it never runs:** in Daylight, and under **Built-in look here**.
- **What it may do:** any CSS inside the frame: selectors, nesting, `@media`, `@supports`, `@container`, `@layer`,
  `@keyframes`, `@property`, `@starting-style`, `@scope`. It wins over the kit and the frame's screens; an applet's own
  CSS wins over it, unless it says `!important`. Inside a frame it answers for its own legibility: the AA clamp holds
  for the dials and materials, not for what a stylesheet writes.
- **What is cut:** anything that could load or send: `url()` (but a still `data:` image whose declared type matches its
  bytes: JPEG, PNG, WebP, or a plain UTF-8 SVG with no script, style, animation, filter, `<use>`, `<pattern>`, `<mask>`,
  `<marker>`, entity, processing instruction other than a leading `<?xml?>`, or reference beyond its own `#id`s), `image()`, `image-set()`, `src()`, `element()`, `@import`, `@font-face` (a look's fonts come as `faces`),
  `@namespace`, `@page` and any other at-rule. A declaration holding one is cut, its neighbours stay. A sheet over
  64 KB or 2,000 rules, nested more than 64 deep, or whose braces, brackets or strings don't close, is refused whole
  and nothing asks about it; Settings → Look says why. Keeping a look whose sheet is refused draws that look with no
  sheet: the one kept on the device before goes.
- **Still means still:** under reduce motion, an e-paper screen, a still theme or Daylight, nothing a stylesheet
  animates moves, whatever it says.
- **While a stylesheet runs, the frame asks first:** a link out, a write and a save from the frame confirm on the
  app's own sheet, as for a frame from your vault.

## Changing it

- **In the app:** Settings → Look. Five bundled Look tiles (**Paper**, **Ink**, **Studio**, **Gallery**, **Broadsheet**)
  and **Yours** (saved looks in `Parachute/Looks/`, including **Previous**) preview non-destructively on this device
  with the `data-safe` **Mine | Preview · Keep** bar — nothing writes to the vault until you tap **Keep**, which saves
  your prior theme as `Parachute/Looks/Previous`; the dials wait while a look is previewed. Below them sit six semantic dials (Look, Appearance, Accent, Corners,
  Density, Daylight) plus Motion, Type, Depth and Texture, alongside a live preview built from real kit parts and a
  live WCAG AA contrast badge. Choosing any vault-synced dial copies the theme into your main vault on first change
  (copy-on-write). Daylight and **Built-in look here** are kept on this device only.
- **By your agent:** for a small dial change, read `Parachute/Theme` first and write back in the shape the vault uses —
  flat top-level `fields` on a schema-34 vault (`type: "parachute/theme"`), or nested `fields.theme` on an older vault —
  e.g. `{ "look": "ink", "accent": "sage", "density": "roomy" }`. To propose a whole new look without changing the
  person's active theme, write a note at `Parachute/Looks/<Name>`, with no tag (see [LOOK.md](LOOK.md)),
  its stylesheet, if any, in its body.

The app follows the note live over WebSocket and keeps the last copy locally so it opens in your look even offline.

## For your AI

When the person asks to change how Parachute looks, do it yourself; do not send them to Settings → Look.

- **A small change** ("make the accent sage", "roomier"): read `Parachute/Theme` and write the dial back. It applies at
  once, on every device.
- **A whole new look, or any CSS:** write a look of its own, `Parachute/Looks/<Name>`, with no tag (the folder makes it a
  look; Core refuses a `parachute-look` tag), in the theme's shape: its dials and materials in the fields, its stylesheet in fenced `css` blocks in the body. Writing it
  changes nothing on screen: the app offers it on the line above the bar (*Claude made a look: <Name> · Preview*), and
  the person previews it, compares it with theirs, and keeps it or not. Keep writes it into `Parachute/Theme`, and
  saves the one before as `Parachute/Looks/Previous`.
- **A stylesheet waits for Keep.** Written straight into `Parachute/Theme`, it does not run on any device until the
  person previews and keeps it there. So propose it as a look.
- **In the stylesheet,** change colours with the dials and write rules on the tokens (`var(--accent)`, `var(--surface)`).
  Load nothing: an image is a `data:` URL of a still picture; there is no `@import` and no `@font-face`. Check it in
  Light, Dark and Daylight (where it is off) before offering it.

- **Match the vault's shape:** on a schema-34 vault (`parachute/theme`), write the keys directly at the top level of
  `fields`. On an older vault (`parachute-theme`), write them under `fields.theme`. Read the existing record first and
  keep its shape.
- **What the record takes:** `look` (`paper` or `ink`), `scheme` (`system`, `light`, or `dark`), `accent` (one of the
  six presets or any `#rrggbb` hex), `corners` (`sharp`, `soft`, or `round`), `density` (`compact`, `regular`, or
  `roomy`), `motion` (`flowing` or `still`), `daylight` (boolean), `fonts` (local family names only, no `url()`),
  optional `colors` / `dark` overrides, and optional `materials` ([Materials](#materials)). There is no `tokens` map
  and no `almanac` or `book` look.
- **Materials:** write values in the forms of the table above; anything else is ignored, without an error. Change
  colours with the dials and `colors`, not a gradient: the gradient is for the ground only.
- **Per-setup look:** to style only one setup, write a `theme` object on that setup's record (`Parachute/Setups/<id>`,
  or `Parachute/Bundles/<id>` on older vaults) instead of changing `Parachute/Theme`.
- **Applets:** draw with the kit; your own layout and CSS are welcome, by these four rules:
  1. **Daylight:** put custom colors (including overridden theme variables on `body`) inside
     `:root:not([data-daylight="true"])`, so Daylight stays black on white.
  2. **Still:** honor the theme's motion timing tokens or `still()`.
  3. **No network:** embed any custom fonts or images as `data:` URLs (the frame CSP blocks network fetches).
  4. **Light and dark:** pair light and dark values (`light-dark()`) and never mix a custom text color with a token
     background (or vice versa).

## Bundle themes

A setup record (`Parachute/Setups/<id>`, or `Parachute/Bundles/<id>` before T-734; [NAVIGATION.md](NAVIGATION.md#setups))
may optionally include a `theme` object — at top-level `fields.theme` on a schema-34 `parachute/setup` or
`parachute/bundle` record, or under `fields.setup.theme` (`fields.bundle.theme` on a bundle record) on older vaults — to style that setup as its own world. It is
validated through the exact same strict parser, sanitizer, and WCAG AA contrast clamp (`src/theme/theme.ts`) as
`Parachute/Theme` — malformed values or CSS injection attempts are dropped.

Resolution order (lowest to highest priority):

1. **Shipped default** (`DEFAULT_THEME`: Paper, soft `10px` corners, Terracotta accent).
2. **Personal `Parachute/Theme`** fallback in your home vault (any dial the bundle leaves out inherits from here, and
   bundles without a `theme` block use `Parachute/Theme` directly).
3. **Active bundle's `theme`** (if present on the open bundle).
4. **Device-local screen and accessibility overrides** (Daylight e-paper mode via `SCREEN_KEY`, OS
   `prefers-reduced-motion`).

**The safety surfaces, one rule.** What asks the person something or is their way back is drawn in the built-in theme
under any theme that isn't it — a setup's (`[data-theme-source="bundle"]`), the person's own
(`[data-theme-source="vault"]`), or a live Look preview (`[data-theme-source="preview"]`): approval cards (`.grant-card`),
every sheet (`.sheet`), the way to Settings (`.home-bar-settings`) and Settings itself (`main.settings`), the idle lock
(`.idle-lock`), the update and Look preview line (`.update-line`), the self-test (`.selftest`), and anything marked
`data-safe`. One selector list in
`src/styles.css` pins every token there to the built-in theme's (`--safe-*`): colours, fonts, corners, borders,
shadows, the type scale, motion times and the ground's image, in the light or dark of the ground as drawn (a dark `bg`
under a light scheme gets dark cards). Only density stays the person's (it is their text size). So a theme can't draw
the lock screen or Settings in a symbol font, and Settings → Look shows your look only in its preview, which sets
your tokens on itself.

**Built-in look here** (the first switch in Settings → Look, kept on the device) draws the built-in theme on this
device whatever the note says, until it is turned off. On the web, `?look=built-in` in the address does the same for
the visit: the way back from a look nobody can read.

## In an applet

The kit's parts (`Page`, `List`, `Button`, `Write`, `Note` and the rest, [WRITE-AN-APPLET.md](WRITE-AN-APPLET.md)) are
drawn on these derived tokens automatically. Every token is exposed as a CSS variable on `:root` and in `theme.get()` /
`useTheme()`:

### OKLCH surface ladder & ink

| Token | Role |
|---|---|
| `--ground`, `--bg` | Page canvas ground (`--bg` is the public alias for `--ground`). |
| `--surface` | Elevated surface (cards, sheets, active light-mode segment thumb). |
| `--surface-raised` | Higher elevated surface (active dark-mode segment thumb, popovers). |
| `--fill` | Quiet tonal surface fill (search fields, inputs, marks, secondary surfaces). |
| `--track` | Recessed control track (segmented control background). |
| `--tint` | Subtle ink-alpha hover/pointer wash. |
| `--accent-fill` | Tinted accent wash (active badges, callouts, quotes, tinted bubbles). |
| `--ink`, `--text` | Primary text ink (`--text` is the public alias for `--ink`, ≥ 4.5:1). |
| `--ink-muted`, `--muted` | Secondary text ink (`--muted` is the public alias for `--ink-muted`, ≥ 4.5:1). |
| `--ink-subtle` | Quiet icon/metadata ink (≥ 3:1). |
| `--accent` | Text/link/focus accent (contrast-clamped ≥ 4.5:1). |
| `--accent-solid`, `--primary` | Solid accent fill for primary actions (`--primary` is the public alias, ≥ 3:1). |
| `--on-accent`, `--on-primary` | Ink on solid accent (`--on-primary` is the public alias, ≥ 4.5:1). |
| `--accent-text` | Text ink on `--accent-fill` (≥ 4.5:1). |
| `--danger`, `--danger-fill` | Destructive/error ink (≥ 4.5:1) and soft wash (collapses in Daylight). |
| `--success`, `--success-fill` | Positive/completed status ink (≥ 4.5:1) and soft wash (collapses in Daylight). |
| `--warning`, `--warning-fill` | Caution/pending status ink (≥ 4.5:1) and soft wash (collapses in Daylight). |
| `--info`, `--info-fill` | Informational status ink (≥ 4.5:1) and soft wash (collapses in Daylight). |
| `--line` | Subtle ink-alpha hairline divider. |
| `--line-strong` | Control/focus border (≥ 3:1; solid black in Daylight). |

### Messaging bubbles & Daylight-collapsing surface tokens

| Token | Role |
|---|---|
| `--bubble-mine`, `--bubble-mine-ink` | Filled tinted bubble for your messages and its ink. |
| `--bubble-theirs`, `--bubble-theirs-ink` | Subtle tonal fill for incoming messages and its ink. |
| `--bubble-border` | Bubble border (`transparent` in light/dark, solid ink in Daylight). |
| `--field-border`, `--card-border` | Input and card border color (collapses to solid ink in Daylight). |
| `--seg-track` | Recessed segmented control track (`--track`, solid paper in Daylight). |
| `--seg-active-bg`, `--seg-active-ink` | Active segmented control fill (`--surface-raised` in dark, `--surface` in light) and ink (inverts in Daylight). |
| `--bar-bg` | Translucent bottom navigation bar surface in light/dark (solid opaque paper in Daylight). |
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
| `--display`, `--serif`, `--sans`, `--mono` | Font stacks: Fraunces, Literata, Instrument Sans and monospace by default; each bundled Look names its own faces first. |

### Materials

| Token | Role |
|---|---|
| `--k-display`, `--k-title`, `--k-head`, `--k-lead`, `--k-body`, `--k-small`, `--k-label` | The type scale's multiples of `--size` (the text sizes below read them). |
| `--title-track` | Display heading letter-spacing (`-0.02em` unless `materials.type.titleTrack` sets another). |
| `--m-quick`, `--m-state`, `--m-sheet`, `--m-ease` | The theme's motion times and arriving curve (the timing tokens below read them, and go to `0ms` when still). |
| `--ground-image` | The page's ground gradient (`none` unless the theme gives one). |
| `--texture` | The ground's texture, an image the app draws (`none` unless the theme gives one). |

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
`--fs-lead` (1.12×), `--fs-body` (1×), `--fs-small` (0.875×), and `--fs-label` (0.75×), unless the theme's
`materials.type.scale` sets other steps.

## The order of styles

Every frame (the frame's own, and each applet's) says the order first: `@layer parachute.guard, parachute.base,
parachute.parts, parachute.app, parachute.theme;`. Then:
1. **The tokens:** derived CSS variables on `:root`, the older names among them.
2. **The guard** (`@layer parachute.guard`, `src/kit/frameCss.ts`): one thing, still means still. Under the four asks
   that make the app still, no animation or transition runs, none is scroll-driven and no scroll is smooth; its
   `!important` wins over every other.
3. **The base** (`@layer parachute.base`, `src/kit/base.css`).
4. **The parts** (`@layer parachute.parts`, `src/kit/parts.css`).
5. **The app's own screens** (`@layer parachute.app`).
6. **Your stylesheet** (`@layer parachute.theme`, [The stylesheet](#the-stylesheet)): over the kit and the screens.
7. **The applet's own CSS** (unlayered, winning over every layer, but where your stylesheet says `!important`).
