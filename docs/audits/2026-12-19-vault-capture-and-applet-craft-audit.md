# Vault, Capture and AI-built applets: a craft audit (2026-12-19)

What this judges: how Vault and Capture look on Kit v2 (`next` at `701935c0`), what got fixed on this branch, and how
close an applet an AI builds from `WRITE-AN-APPLET.md` + `PARTS.md` comes to a Claude Artifact.

## How it was seen

- **Host.** The applet bench (`docs/BENCH.md`): the app's sealed frame, its content policy, the contract session and
  the app's own vault client, on a schema-34 vault in memory. Headless Chromium (Playwright 1.65), `vite preview` on a
  free localhost port, stopped after each run.
- **Data.** A scratch copy of the bench (not committed) with a made-up, lived-in vault: journal days, four people,
  three recipes (one with a picture), a garden project with a picture, meetings with a table, Inbox captures, a
  recording with a sound file, 8 tasks, 6 events, 10 books, 30 days of habits, 24 expenses with a budget, a 12-card
  project board with 4 milestones, plus a long title and a Japanese one. All synthetic.
- **Screens.** Phone 390×844 (touch, coarse pointer), Daylight tablet 820×1180 (`webview=old`, the DC-1's WebView
  model), desktop 1280×800; Paper light, Paper dark, Daylight. 2× device scale. Before and after builds of the same
  data, same specs. 26 Vault/Capture shots per build, 25 applet shots. Every one was looked at.
- **Screenshots** were left outside the repo: `$TMPDIR/craft/shots-before/`, `shots-after/`, `applet-shots/`
  (`/tmp/craft/…` on the machine that ran this; scratch is pruned after a day idle).

## Vault and Capture

### Where they are

Both read as one calm system now. Kit v2's surface ladder works: the reader is a raised card beside the list on a
computer, the composer a raised card over the page. Fraunces titles, Literata reading text and the sans chrome are in
the right places. Dark mode keeps the ladder (page → card → raised field) and its borders. Daylight is crisp:
2px borders, black on white, nothing hangs on colour. Every tap target checked is ≥44px on a phone (the tool pills,
Edit, Move, Save, the mode buttons).

### What was rough, and what changed

| | Before | After | Where |
|---|---|---|---|
| Search field | A square box drawn around the rounded field (light: a white band; dark: a flat square; Daylight: two 2px borders, one square, one round). Kit v2 made `.pa-search` the wrapper and the field `.pa-search-input`; Vault still styled `.pa-search`. | One rounded raised field in every look; Daylight one crisp 2px border; the kit's focus ring is untouched. | `applets/vault/styles.css` |
| A recipe's name | Drawn twice: Vault's title, then the rich recipe view's own, larger title right under it. | One title. When Vault draws the name, the rich note's hero doesn't draw it again (minutes and practice notes likewise). A heading of the note's own ("# Grandma's tomato soup" in Recipes/Tomato soup) still shows under Vault's name. | `applets/vault/styles.css` |
| Type chips under the title | Touching the title (≈2px). | 8px apart. | `applets/vault/styles.css` |
| List rows | "Journal · journal", "Recipes · recipe", "Meetings · meeting", "Recordings · recording": the folder, then the same word as its type. | The type is left out when it only repeats its folder's name (or its plural). "People · person" stays. | `applets/vault/helpers.tsx` `echoesFolder`, tested in `src/applet/vaultNotes.test.ts` |
| Stale rules | `.pa-search` cancel-button and 44px rules duplicated what the kit already does. | Removed. | `applets/vault/styles.css` |

Capture needed no change. The composer, the mode row and the Captured list are balanced on every screen. The
Ctrl+Enter hint already hides on a touch screen. "Long rec" abbreviates at phone width on purpose.

### Still rough (left; small, or someone else's)

- **Phone tool row.** "Types and tables · Changes · Sharing · New vault" scrolls sideways on a phone with nothing
  saying there is more; "New vault" starts off-screen. A fade at the edge, or wrapping to two lines, would say so.
- **Phone reader bar.** "Recipes · changed Mon" truncates to "Recipes · changed …" beside Plain text, Attach and Edit.
- **A recording** shows its sound file as a row ("walk-home.wav · Sound · 16 KB") with no player in the reader.
- **Desktop Capture** leaves the lower two thirds empty once the list is short. That's fine for a quick tool, but the list could
  take the full height.
- **A dated note's title** is its path ("2026-12-18") even when `fields.title` says "Thursday". That's by design (names are
  paths), but a journal reads as a column of dates.

### Bench gaps found on the way (shipped bench, not fixed here)

These made the shipped bench draw Vault and Capture differently from a real vault, and they block applet authors:

1. **No `updatedAt` on records.** `src/vault/fakeV34.testlib.ts` sends `updated_at` only; the kit's client reads
   `updatedAt`. So on the bench every list falls back to path order (Capture shows oldest first), rows lose their
   dates, and **no applet can test a save**: `updateRecord` needs `if_updated_at`. Three of the five benchmark agents
   hit this; none could see a save succeed. The fix is a few lines: send `createdAt`/`updatedAt` beside the snake-case ones.
2. **No order, no search.** The fake ignores `order_by`/`sort` and the search term, so "Found" lists everything.
3. **No type counts.** `GET /types` returns names only, so Types and tables shows 0 for every type.
4. Agents reported `queryRecords({ type })` returning nothing on the bench while `listTags` counted the records.
   Not verified here.

The scratch copy patched 1–3 to take realistic screenshots; that patch is not in this branch.

## AI-built applets against the Claude Artifact bar

### The test

Five fresh Claude agents (Opus 5.5), one per applet, each given only the recipe: `docs/WRITE-AN-APPLET.md`,
`docs/PARTS.md` and the docs they point to (THEME.md, BENCH.md, `applets/starter.tsx`, `parachute.d.ts`). They
were not allowed to read the kit's source or other shipped applets. Each got a fixed record shape for its data and
was told to aim for a Claude Artifact. They iterated on bench screenshots 2–4 times. The applets were
Morning Dashboard, Reading Shelf, Habit & Energy Rhythm, Budget Pulse and Project Board (`$TMPDIR/craft/applets/`, not
committed).

Results: all five pass the recipe's bench, 27/27 cells each (3 looks × 3 screens × empty/sample/refused). On the
data bench, 25/25 shots had no errors, policy violations or sideways scroll. `check-applet --strict` was clean for three of them.
Reading Shelf had 4 warnings (raw `<button>` covers, a `<ul>` grid, own sizes) and Project Board was flagged for its
`<button>` cards.

**No Claude Artifact was rendered side by side.** This run was offline by its brief. The comparison is with what an
Artifact is built from: React with Tailwind, shadcn/ui, Recharts and lucide icons, any layout, any palette, motion.

### Where ours shine

- **Look-awareness for free.** Every applet came out right in Paper dark and in Daylight with no extra work. In
  Daylight the bars turn to hatching, tags to outlines and the checkmarks to solid black. An Artifact gets none of this.
  It is one look, and greyscale legibility is luck.
- **Calm, coherent typography.** The Fraunces display title, sans chrome and tabular numbers make all five read as one
  product, and as the same product as Vault and Capture.
- **Real data and real states.** Empty, refused and loading states were designed because the bench shows them.
  Artifacts usually show demo data and skip failure.
- **Budget Pulse and Morning Dashboard are at the Artifact bar on desktop.** Budget Pulse has a headline figure with a
  pace marker, a pace chart against an even-pace line and last month, category bars with hatched overage, and
  stat tiles. Morning Dashboard has a timeline with a "now" line, Overdue tags and quick add.

### Where Artifacts still win (with the bottleneck)

1. **Charts are hand-rolled every time.** No chart part exists (PARTS.md mentions charts once, under theme values). Budget
   Pulse, Habit Rhythm, Reading Shelf and Project Board's timeline each wrote their own SVG: axes, gridlines, legend,
   tooltips. They cost 150–250 lines each and vary in quality. Reading Shelf's month strip, with floating 6px slabs and dashes for
   empty months, is the weakest element of the five. An Artifact imports Recharts and gets hover readouts, curves and
   animation.
2. **One accent, no categorical colours.** Theme tokens give one accent plus status tones. Project Board borrowed
   info/accent/warning/success for its four phases ("Move" reads as a warning); Budget Pulse couldn't colour
   categories. Artifacts use a categorical palette freely.
3. **Every applet opens the same way.** Kicker, display title, four white StatGrid tiles, then content: all five.
   PARTS.md's "When/Instead" guidance is good at stopping bad choices, but it funnels composition. Artifacts vary
   the opening: a hero number, a chart first, a cover wall.
4. **No layout for ratios, spans or boards.** `pa-grid` makes equal ~280px columns only. Every agent hand-wrote a 2:1,
   1.35:1 or 3-column grid. One discovered that a `Table` in a grid needs `minmax(0,1fr)` or the page scrolls sideways;
   the docs don't say so. There's no tappable-card or tile part. The strict checker flags the natural `<button>` card,
   and one agent got around it with `div role="list"`.
5. **Dates and numbers.** `when` has no month name, no plain "Dec 14" form (`when.short` switches to "Mon"/"Tomorrow"
   near today, which breaks axis ticks), no duration or relative future ("in 2 h"), no time of day (the rules
   forbid `getHours`), and no currency formatting. `when.ymd` is in WRITE-AN-APPLET.md but not PARTS.md. Two agents passed
   `when.short` a fake `now` to get stable labels.
6. **Small part gaps.** List rows can't look done (no strike or mute). `under` sits under the check column. ChipGroup
   hides its label. `Meter` has no limit marker, over-limit state or tone. `Figure` draws its own box (double box inside a
   Card). `Icon` has no filled variant (star ratings were hand-made) and no habit icons (footprints, droplet, moon).
   `Choice` caps at 4 options (a 1–5 scale needs 5).
7. **Motion and delight.** Nothing animates on tick, add or move. Artifacts commonly have a celebratory tick, an
   animated chart draw-in, hover lifts.
8. **Docs contradictions.** WRITE-AN-APPLET says fields merge "at any depth" (line 12) and also that nested objects
   more than one level deep aren't allowed (line 442). Habit Rhythm's `habits: {…}` shape could be read but not written. `data-daylight`
   appears once, inside a `:not()` hint (THEME.md:92). There's no dark-scheme CSS hook, and nothing on scoping an
   applet's own class names (Reading Shelf's collided).

### Verdict

On a calm, data-honest, multi-look app screen, an AI on our recipe now gets about 80% of the way to an Artifact. On
desktop light, two of the five are indistinguishable in polish. Ours is ahead on look-awareness (dark and Daylight
for free) and on honest empty and failure states. Artifacts are still ahead on **charts, colour, layout freedom
and motion**, and the gap is almost entirely missing parts, not taste. The agents spent most of their effort
hand-rolling what an Artifact imports.

### Upgrades that would close the gap (in order)

1. **A `Chart` part** (line, area, bar, stacked bar; axes, gridlines, legend, a tap or hover readout, a "today" rule,
   a target line; Daylight hatching built in). The largest gap, and it repeats in four of five applets.
2. **Fix the bench's vault**: `updatedAt`/`createdAt`, order, search, type counts (above). Small, and without it no
   AI can test a save before shipping.
3. **A categorical palette** in the theme (6–8 hues, AA on both schemes, with a Daylight pattern for each), named for
   categories, not status.
4. **Layout parts**: `pa-grid` with set columns and ratios (`cols="2:1"`), spans, and `minmax(0,1fr)` built in. A
   `Tile`/`CardButton` part for tappable cards the checker accepts. A `Board` (columns of cards, optional drag).
5. **`when` and number helpers**: `when.month`, a fixed `when.md` ("Dec 14"), `when.duration`, `when.until`, a
   time-of-day part, `num.money(x, currency)`. Document `when.ymd` in PARTS.md.
6. **Part options**: List row `done`; Meter `limit`, `over` and `tone`; Figure without its box (`plain`); Icon
   `filled` and a few more glyphs; ChipGroup visible label; Choice up to 5–7.
7. **Recipe text**: one rule for nested fields; a "your own CSS" section (scope class names; `data-daylight` and scheme
   hooks); a "compose the opening" note with 3–4 opening patterns, so applets stop all starting with four stat tiles.
8. **Motion tokens in parts**: a quiet tick and add animation, and chart draw-in, on the theme's timings, off under
   reduced motion.
