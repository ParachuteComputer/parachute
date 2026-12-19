# Kit v2.5 craft re-benchmark: five applets from the recipe (T-1256, 2026-12-19)

What this judges: how good an applet an AI builds from the published Kit v2.5 recipe (`04cad19d`, Slice 1a + 1b), scored
on the 30-point rubric of the craft design (§7.3 of `docs/design/2026-12-19-deep-customization-and-applet-craft.md` on
`mts/run-f3mmdrk4`), against the Kit v2.3 baseline (`docs/audits/2026-12-19-vault-capture-and-applet-craft-audit.md` on
`mts/run-9v2gvvkj`). And what in the kit, the recipe or the bench still gets in the way.

**Short answer.** All five pass every gate (strict check, 36 of 36 bench cells each, 4.5:1 contrast, 44px targets,
stillness) and all five save for real on the bench, which no Kit v2.3 applet could. Hand-drawn chart SVG went from
roughly 600–1,000 lines across four applets to none: the one SVG left draws book covers. Craft scores: **23.2 of 30 on
average** (25, 22, 21, 25, 23), two of five clear the rubric's "24 with nothing under 2". The rest are held back mostly
by the kit's own drawing (below), not by missing parts.

## How it was run

- **Builders.** Five fresh Claude agents (Opus 5.5), one an applet, as in the baseline. Each was given only the recipe:
  `docs/WRITE-AN-APPLET.md`, `PARTS.md`, `SCREENS.md`, `DESIGN-RULES.md`, `THEME.md`, `LOOK.md`, `BENCH.md`,
  `applets/parachute.d.ts` and `applets/starter.*`. They were told not to read `src/**`, the other shipped applets or
  each other's work. Each had a fixed data shape (the scenario's seed) and one line saying what the screen is for.
- **Rounds.** Build until every check passes, looking at the pictures. Then one fix round on a first judge's notes:
  the scores below are a second, fresh judge's, on the pictures after that round.
- **Judges.** Two fresh Claude agents (Opus 5.5) that never saw the code. Each looked at about 90 pictures (6 seeded
  cells per applet, top of the screen and full height, plus empty and refused in Light and Daylight on phone and
  desktop) and scored the ten questions from them. Two judges on two rounds also give an idea of the spread: the same
  applet moved by up to 2 points between judges when its changes were small.
- **Data and saves** (`bench/craft/run.ts`, new). The bench's own page and gates (`bench/cells.ts`), with the empty
  vault seeded before the applet's first read through the vault's own API (`bench/craft/scenarios/<name>.ts`, dates
  made from today). Then taps in the applet, by role and name as a person would, and the vault read back:
  `npx vite-node bench/craft/run.ts <name> [--shots <dir>] [--cells theme:screen,…] [--full]`.
- **Not done.** No Claude Artifact was made from the same prompts (the run was offline), so the rubric's side-by-side
  half of the bar was not tried. No loading-state pictures. The baseline was never scored on this rubric, so the
  before-and-after is in the facts below, not in points.

## Scores (second judge, after the fix round)

| | Morning Dashboard | Reading Shelf | Habit Rhythm | Budget Pulse | Project Board |
|---|---|---|---|---|---|
| 1 Focal point | 3 | 3 | 2 | 3 | 2 |
| 2 Hierarchy | 3 | 3 | 2 | 3 | 2 |
| 3 Use of the screen | 2 | 2 | 2 | 2 | 2 |
| 4 Rhythm and density | 2 | 2 | 2 | 2 | 3 |
| 5 Surfaces | 3 | 2 | 2 | 2 | 2 |
| 6 Colour | 3 | 2 | **1** | 2 | 3 |
| 7 Data as data | 2 | 2 | 3 | 3 | 2 |
| 8 States | 2 | 2 | 2 | 2 | 2 |
| 9 Fit | 3 | 2 | 3 | 3 | 3 |
| 10 Holds everywhere | 2 | 2 | 2 | 3 | 2 |
| **Total** | **25** | **22** | **21** | **25** | **23** |
| First judge, first build | 25 | 24 | 21 | 26 | 19 |

Mean 23.2 (first round 23.0). Meets "24 or better with nothing under 2": Morning Dashboard and Budget Pulse. The fix
round lifted Project Board by 4 (a `Lead` with the figure, the late card marked in place, the column hues gone); the
other moves are within the judges' spread.

| Applet | Screen it started from | Parts it is drawn with | Own CSS | Own SVG |
|---|---|---|---|---|
| Morning Dashboard (228 lines) | Dashboard | `Lead`, `Meter`, `Timeline`, `List` with `check`/`done`, `Tag`, `Field`, `Drawer`, `pa-cols` | 0 | 0 |
| Reading Shelf (404) | Collection | `Lead`, `Search`, `ChipGroup`, `Card` with `media`, `Meter`, `Bars` with `target`, `StatGrid`, `Drawer`, `Choice`, `pa-aside` | 4 lines | ~25 lines (covers) |
| Habit Rhythm (433) | Tracker | `Lead` + `Ring`, `List` with `check`, `Days inline`, `Choice`, `Spark`, `StatGrid`, `Month`, `Bars` | 5 lines | 0 |
| Budget Pulse (368) | Dashboard | `Lead`, `StatGrid`, `Trend` (three series), `Meter` with `limit`, `Bars across` with `limit`, `Callout`, `List`, `Fields` | 0 | 0 |
| Project Board (244) | Board | `Lead`, `ChipGroup`, `Board` with `onMove`, `Tag`, `Drawer` with `Facts` and `Note`, `Fields` | 3 lines | 0 |

Pictures (desktop Light and Dark, phone Daylight full height, after the fix round): `walkthrough/t1256-craft-v25/`.

## Before (Kit v2.3) and after (Kit v2.5)

| | Kit v2.3 baseline (`9v2gvvkj`) | Kit v2.5 (this run) |
|---|---|---|
| Charts | Hand-drawn SVG in four of five, 150–250 lines each (axes, gridlines, legends); Reading Shelf's month strip the weakest thing on any screen | None hand-drawn. `Trend`, `Bars` (with `target` and `limit`), `Ring`, `Spark`, `Meter` with `limit`, `Month`, `Days`. The only SVG left is Reading Shelf's covers, which no part draws |
| Saves on the bench | None could be seen to land: the fake vault sent no `updatedAt`, so `if_updated_at` was always wrong | Every applet creates and updates for real (13 saves across the five, each read back): create, `updateRecord` with `if_updated_at`, and a second update on the version the first returned |
| Openings | All five the same: kicker, display title, four white `StatGrid` tiles | A `Lead` in all five, a `StatGrid` in two. The opening varies in what it holds (the next event, a goal, a spend against pace, a board's progress), but it is one tinted card every time: the second judge's top repeated complaint |
| Layout | Every agent hand-wrote a 2:1 or 3-column grid; one hit sideways scroll from a `Table` in a grid | `pa-cols`, `pa-aside`, `Page wide`, `Board`: no applet wrote a grid of its own; no sideways scroll in any cell |
| Strict check | Clean for three of five (raw `<button>` cards, a `<ul>` grid, own sizes) | Clean for five of five; `Card onPress` and `Board` replaced the hand-made cards |
| Daylight | Right for free | Still right for free, and now in the gate (contrast, 44px, still). Two applets read Daylight to draw differently (covers in ink; habit strips as words) |
| Empty and refused | Designed | Designed in all five; the fix round put them in the same wide page as the full view |

## What still gets in the way

Each item says where it was seen and whether it was verified here (read in the code or run) or only reported by a
builder or a judge.

### Kit v2.5 parts: what the judges marked down

These recur across applets, so a builder can't fix them; they are the next craft gains.

1. **`Lead` with `media`.** The `Ring` sits far right with a wide empty middle on desktop, and stacks under the text on
   a phone, which makes the opening card 250–380px tall. Four of five builders dropped the `Ring` or changed what it
   says because it only repeated the headline. And every screen opens with the same tinted card. A `Lead` without a
   surface (flat, on the page), or one that puts `media` beside the figure on a phone, would vary the openings.
2. **`Bars` figures** are drawn in one row at the top of the chart, not on their bars. With a `target` the dashed line
   runs through or above them. Seen in Reading Shelf and Habit Rhythm, and marked down by both judges.
3. **`Board`'s containment** is page, column panel, card. In Daylight every card and tag is outlined. Card text is about
   13px title and 11px meta. There is no card `tone` (a toned `Tag` node in `tags` works but isn't documented). On a
   phone, the tablet and the DC-1 the columns are clipped with no cue that there are more to the side.
4. **`Month`**: the selected day is a solid accent block, the loudest thing on Habit Rhythm. In Daylight every day is an
   outlined box ("outline soup").
5. **Accent with no way down.** `Days`, `Month` dots and `Bars` have no tone. `Bars` and the third `Trend` series were
   reported to ignore `tone: "neutral"`, and `Timeline`'s `neutral` looked like its default (builder reports, not
   checked by eye here). So Habit Rhythm's accent is on everything (its colour score is the only 1).
6. **`Trend`'s axis.** `format` writes only the y figures. The x axis shows only its ends ("1" and "31"). Dates given
   as x are printed raw ("2026-10-26"), and a series that ends early is named in the right-hand column, not at its end.
7. **`List`**: a `check` row's box sits below a one-line title. The rules between rows start at different x (the first
   full width, the rest indented). In Daylight a row with no second line gets a heavier rule. A `check` row draws no
   `icon`. `aside` is small and muted, so a money figure there needs markup of the applet's own.
8. **Smaller ones.** `Card media` crops a picture to a band whose height follows the column width, which isn't
   documented. `StatGrid` cuts labels and deltas with "…" on a phone (Habit Rhythm on the tablet too). `Days inline`
   shows its `label` as visible text. `Choice` has no "nothing picked yet" (`""` worked). `Field` has no ref, so it
   can't be focused, and can't be the screen's one primary. `Button` can't be `type="submit"`.
9. **`Problem` and `Empty`** (second judge, all five): the refused screen is a red line with a quiet Try again and an
   unstyled Details, then blank; the empty screen is a small centred block on a wide blank page. The bench's 44px
   check passed on every phone cell, so the small look of the Try again button is its drawing, not its hit box.

### The recipe: where the builders had to guess

1. **Types on create are tied to `opens`.** A record created with `types: ["task"]` is refused unless `opens` names
   that type for the folder. Three builders had to add `opens` for this; one found it by being refused. It also makes the applet claim those notes
   when they are tapped elsewhere. And `opens` for a folder adds its type to records made in its subfolders too
   (Budget Pulse's spends came out `["spend", "budget"]`).
2. **Reading one record by its path.** `getRecord(idOrPath)` is documented, but on the bench a path answers `null` (see
   the bench gaps). `RecordQuery.path` is in the types but not in the guide. `queryRecords({ pathPrefix: "Budget/Plan" })`
   is refused with "That folder is not one this applet may read", which reads as wrong.
3. **`queryRecords` leaves `fields` out unless asked** (`includeFields`). Seen in the harness's first test: every row
   read `undefined`. The guide's worked example needs no fields, so it doesn't show this.
4. **Accessible names of parts** aren't documented: a `List` `check` row is a `button` with `aria-pressed`, not a
   checkbox; a `Board` card's button is its title; the Move button is "Move <title>"; a column in the Move drawer
   includes its count ("Doing3"); a `ChipGroup` radio is hidden under its words, so a test clicks the words.
5. **`useTheme()` keys** aren't documented (`accent`? `--accent`? `daylight`?). One builder read CSS tokens with
   `getComputedStyle`, another guessed `theme.daylight` and `theme.look`.
6. **`when`** has no short month ("J F M…" came from `when.month(t).slice(0, 1)`) and no weekday. The rules forbid
   `getHours` and the locale calls but say nothing about `getDay`. `when.stamp()` with no moment gives `""`, unlike
   `when.ymd()`, which made a path `Budget/Spends/ x`; the vault's answer, a bare `400 bad_params`, didn't name the path.
7. **`updatedAt` may be null, `if_updated_at` may not.** In `parachute.d.ts` a record's `updatedAt` is
   `string | null` and `updateRecord`'s `if_updated_at` is `string`, so every save written the documented way fails the
   type check (`tsc` found five in three applets; fixed here with `!`). Types are stripped when an applet runs, so only a
   typed build sees it. Either the read always has it (then say so in the type) or the guide says what to send.
8. **`check-applet --craft` disagrees with the screens.** It counts a primary button inside a `Drawer` as a second
   primary (two applets), while the rule allows one "on a screen of its own" without saying whether a drawer is one. And
   SCREENS.md's own Board screen has no focal part, which `--craft` reports as "17 parts and no focal one".

### The bench (verified here in the code)

1. **`getRecord(path)` answers `null` on the bench.** The client asks `GET /notes?id=<ref>`
   (`surface-client` `getNote`), and `fakeV34`'s list matches `id` against record ids only
   (`src/vault/fakeV34.testlib.ts:76`). Whether core answers a path in `?id=` was not checked here; if it does, the fake
   should too.
2. **Field filters are not implemented in the fake.** `list()` reads no `fields` parameter, so `{ exists: true }` or
   `{ gte: … }` filters nothing on the bench, and an applet that trusts them is wrong there.
3. **The fake's clock.** Every record is stamped `2026-12-08T10:00:NN`, one second a write. A row's date is never
   today, and the 61st write in a run is stamped `10:00:60.000Z`, which `new Date` reads as `NaN`. The seeds here stay
   under 40 writes a cell.
4. **Pictures stop at the fold.** `npm run bench --shots` takes the first screen only. `bench/craft/run.ts --full` adds
   a second, full-height picture per cell (the screen made as tall as the applet).
5. **Editing an applet under `bench/` rebuilds the bench page** on the next `npm run bench` (it watches the whole
   folder). With several builders at once that races; `--no-build` avoids it.

## Known limits of the five applets

A code review after the build found these; the first three were fixed, the rest are left as they are benchmark applets:

- Fixed: Budget Pulse lost a second identical spend added in the same minute (its path was taken); it is now "… (2)",
  and the craft run adds the same spend twice (red before the fix, green after). Habit Rhythm retried a create of
  today's energy forever when another device had logged it; it now changes that record. Project Board's drawer could
  show the note of a card tapped earlier when its read came back last.
- Left: Morning Dashboard reads at most 500 calendar and task records (the newest changed), with no server-side date
  filter, which the bench's vault couldn't answer anyway (see the bench gaps). Four of the five declare `opens` (for
  the types they create) but don't act on `onOpen`, so a note tapped elsewhere opens the applet, not that note. A fast
  double tap on a habit can tick it twice.

## What would close the gap next (in order)

1. `Lead` without its surface, and its `media` beside the figure on a phone; a second opening in SCREENS.md that isn't a
   tinted card.
2. `Bars` figures on their bars; `Trend` x labels (`formatX`, a few ticks) and the name at a line's end.
3. A `tone` on `Days`, `Month` and `Bars` (and `neutral` honoured where it is accepted); `Month`'s selected day as an
   outline.
4. `Board`: lighter containment (no column panel, or flat cards), a card `tone`, larger card text, a cue for columns
   to the side on a phone.
5. Daylight: fewer outlines (a surface that is not the content's own needs none), one rule weight in `List`.
6. The recipe: types and `opens`, `includeFields`, reading by path, the parts' accessible names, `useTheme` keys,
   `when` for a short month and a weekday, and `--craft`'s drawer and Board cases.
7. The bench: `?id=` by path (if core does), field filters, a clock from today with real seconds.

## Files

- `bench/craft/applets/<name>.tsx` and `.json`: the five applets (`needs: 25`); `kit.d.ts` types them against
  `applets/parachute.d.ts` in the repo's type check.
- `bench/craft/run.ts`, `bench/craft/scenario.ts`, `bench/craft/scenarios/<name>.ts`: the seeded run and its saves.
- `walkthrough/t1256-craft-v25/`: 15 pictures, desktop Light and Dark and phone Daylight for each.

## Since (Slice 1c, same day)

Closed in the kit, the recipe and the bench, with the five applets unchanged: items 1 to 5 of "What would close the gap
next", the recipe's `useTheme` keys, `when.weekday` and `when.monthShort`, `when.stamp()` as now, the null-safe save,
`--craft`'s Drawer and Board cases, and the bench's clock and field filters. Not closed: `opens` for types on create,
`includeFields`, reading by path (`?id=`), and the parts' accessible names in the guide. The pictures in
`walkthrough/t1256-craft-v25/` are redrawn after it; the scores above are of the pictures before it (not re-judged).

