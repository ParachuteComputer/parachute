# The look: Pages' type and colour, with motion

Chosen 11-22 from round 3's two finalists ("Pages and motion feels nice to me"): Pages' type and paper, with the motion
craft of Sheets brought to it. Daylight keeps Pages' stillness. On 11-23 the page
turning went (Aaron: "things feel confusing and not intuitive now"): you move through the app as on any phone, and the
look stays. How each part is built:
[THEME.md](THEME.md) (the tokens), [PARTS.md](PARTS.md) (the parts), [DESIGN-RULES.md](DESIGN-RULES.md)
(the rules a part or an applet keeps), [NAVIGATION.md](NAVIGATION.md) (where things are).

**Where it stands (T-476, T-589, T-1256):** there are **five bundled Looks** — **Paper** (warm linen, the default),
**Ink** (cool stone, flat and exact), **Studio** (a crisp square drafting table with tracked caps), **Gallery** (soft
white cards afloat on pale grey), and **Broadsheet** (editorial printed page with large serif heads and crisp rules) —
all derived from one OKLCH `derive()` ([THEME.md](THEME.md)) with automatic WCAG AA contrast clamping. Saved looks
live in `Parachute/Looks/<Name>` (plain notes, found by their folder), preview non-destructively via the `data-safe`
**Mine | Preview · Keep** bar, and keeping any look saves the prior theme into `Parachute/Looks/Previous` for one-tap
restoration. The old Almanac, Book and Daylight looks are gone, and Daylight is a mode. In: the faces and terracotta;
motion and still; the tabs; places that scroll; Home, the rooms, Settings and the app's own screens, and every official
applet on them (Capture, Vault, the Connect screen, Mail, Calendar, Matrix, Claude accounts, Sessions, Area).

## Five Bundled Looks

Each bundled Look is a complete values-only recipe — palette family (`look` + optional `palette`), accent, corners,
density, font stacks and materials — so it holds across the shell, in Daylight, and under WCAG AA clamping:

| Look | Personality | Base (`look`) / `palette` | Depth & borders | Corners | Type & labels | Motion |
|---|---|---|---|---|---|---|
| **Paper** | Warm linen and espresso (unchanged default) | `paper` | Hairlines, faint card lift | Soft (`10px` / `14px`) | Fraunces, Literata, Instrument Sans; plain labels | 150 / 200 / 300 ms |
| **Ink** | Cool stone, flat and exact | `ink` | Flat (`none`), `1px` rules | Soft (`8px`) | Inter, Source Serif 4, IBM Plex Mono; plain labels | 120 / 160 / 240 ms |
| **Studio** | Drafting table: crisp, mono, square | `ink` / `studio` | Flat (`none`), `1.5px` rules, fine grid | Sharp (`2px`) | Space Grotesk, IBM Plex Sans & Mono; uppercase tracked labels | 0 / 80 / 160 ms |
| **Gallery** | Soft white cards afloat on pale grey | `paper` / `gallery` | Two-layer soft shadows, `1px` rules | Round (`12px` / `20px`) | Bricolage Grotesque, Figtree, Source Serif 4; plain labels | 180 / 240 / 340 ms |
| **Broadsheet** | Printed page: big serif heads and rules | `paper` / `broadsheet` | Flat (`none`), `2px` rules | None (`0px`) | Instrument Serif heads (`1.333` scale), Newsreader, Instrument Sans; small-caps labels | 100 / 140 / 220 ms |

Older Parachute apps that do not know `palette` draw each new Look in its nearer base family (`ink` for Studio; `paper`
for Gallery and Broadsheet) and preserve `palette` across unrelated dial edits. If an older app changes `look` to the
other base family, `look` wins over `palette`.

Each Look carries its own faces (SIL OFL 1.1, Latin, about 540 KB of font files for all four Looks; licences in `public/licenses/`,
sources in its README). They sit in two chunks per Look (`src/theme/fonts/<look>.css` for the shell, `src/theme/fonts/<look>.ts`
for sealed frames), loaded only when that Look is drawn or previewed, and work offline from then on: each face is a
`data:` URL inside both (so each is downloaded twice, a third larger), and no font is fetched on its own. The shell links its sheet from `'self'`; the frame, its
Bar and each applet's screen carry the faces in their own document, and a frame already running is sent them when the
Look changes. Paper has no chunk of its own: its faces are the three the app always carries (Fraunces, Literata,
Instrument Sans), which the safety surfaces use whatever the Look.

## Saved Looks (`Parachute/Looks/`), Preview · Keep & `Previous`

- **Non-destructive preview:** tapping any bundled Look tile or any saved look under **Yours** in Settings → Look
  applies that look immediately on this device only, without writing anything to the vault or `localStorage`.
  Restarting the app ends the preview automatically.
- **The `Mine | Preview · Keep` bar:** while previewing, a `data-safe` bar above the navigation bar (always pinned to
  Parachute's built-in tokens) lets you flip between **Mine** and **Preview** on any screen, **Keep** the previewed
  look, or tap **Done** to stop.
- **Automatic `Previous` backup:** pressing **Keep** first saves the exact prior `Parachute/Theme` record into
  `Parachute/Looks/Previous`, then writes the kept look to `Parachute/Theme`. One tap on
  **Previous** under **Yours** (then **Keep**) restores the exact prior record.
- **Proposing a look (for an AI or another device):** write a note at `Parachute/Looks/<Name>`, with no tag (the folder
  makes it a look; Core 0.9 refuses a made-up `parachute-…` tag with `reserved_namespace`), with the theme fields in the
  vault record's `fields`/`metadata` (`metadata.theme` or flat theme keys on `fields`/`metadata` — **never** YAML
  frontmatter in the markdown body, which is ignored), and its stylesheet, if any, in fenced `css` blocks in its body
  ([THEME.md](THEME.md#the-stylesheet)): previewed with the look, and kept whole with it. `Parachute/Looks/` is Tier 2
  (no ordinary applet can read or write it) and is never mistaken for the active `Parachute/Theme`. The app follows the
  folder live and surfaces new or updated looks on the foot line (*&lt;Author&gt; made a look: &lt;Name&gt; · Preview*)
  and under **Yours**.
- **Stable stylesheet selectors:** beyond the three examples in [THEME.md](THEME.md#the-stylesheet) (`.pa-card`,
  `.launcher-group`, `.pa-list`), stylesheets can target the kit's stable part classes inside frames and applets:
  `.pa-page`, `.pa-section`, `.pa-lead`, `.pa-callout`, `.pa-facts`, `.pa-stat-grid`, `.pa-stat`, `.pa-board`,
  `.pa-timeline`, `.pa-month`, `.pa-bars`, `.pa-ring`, `.pa-spark`, `.pa-trend`, `.pa-table`, `.pa-button`,
  `.pa-field`, `.pa-fields`, `.pa-write`, `.pa-search`, `.pa-tabs`, `.pa-choice`, `.pa-chips`, `.pa-tag`, `.pa-mark-badge`,
  `.pa-meter`, `.pa-drawer`, `.pa-empty`, `.pa-problem`, `.pa-loading`, `.pa-note`, and the launcher's `.launcher-head`.

## Structure

- **The places are on the bar, and the one you are in is a tab.** Each place on it (Home, Rooms, Capture, Vault, … and
  Applets) is its mark and its name on the desk's colour; the place you are in is a paper tab the colour of the page,
  joined to it. One tap goes to any place. (Until 11-29 every place was a boxed tab: a row of boxes. One tab reads
  calmer, and says the same thing. Daylight keeps every place outlined, the one you are in black.) On a Mac the
  places stand down the left edge on the page's own paper, not a desk, and the
  place you are in is a quiet wash (`--tint`), every place the same shape so nothing moves as it changes (11-29: the grey
  sidebar read as a slab beside the page). Daylight draws a 2 px rule at its edge, the place you are in black.
- **Marks are one drawn set.** The characters Parachute's own applets and screens name as their marks (▦ Vault, ◉ Capture,
  ⌁ Connect, ⛭ Settings, ⁂ Applets, ✉ Mail, ◎ Rooms, ☺ People, ❧ Library) are drawn as line icons of
  one weight, in the text's colour (`src/ui/Glyph.tsx`), in the shell and the launcher: as characters they were drawn by
  whatever font a device had, in five sizes. The set goes by the character, so another applet that names one of them
  gets the same icon; any other character is shown as text. A list an applet draws itself (the kit's `List`) keeps
  characters.
- **A place scrolls**, as any phone app's list does: one column, read top to bottom; a tap on a row opens it, and Back
  (the app's, or the phone's) goes back. The app's ‹ says where it goes (*‹ Settings*, *‹ Kitchen*), in the bar's own
  type beside the arrow. A screen an applet opens holds that Back (`onBack`), and the bar names it: Vault draws no
  "← Notes" of its own (Library's and Pieces' screens still draw their older `Page back` beside it, for now). Over a running
  applet the bar reads *‹ Applets · Capture · ⋯*. Nothing turns sideways and there is no "2 of 3".
- **A place's name sits at the head** in the big serif (Fraunces), once, on the ground. The hour's sky that used to sit behind it is retired.
- **Home opens at its top**, every time: the greeting, what wants you (the one white card with light on it) and the
  newest of today, ending at now. Earlier things are further down.
- **A room opens on its newest lines**, with the box to write in pinned at the foot, as in any chat. It stays with the
  newest lines while you are at the foot; scrolled up to read, a new line doesn't move you, and what you send takes you
  to the newest. Back in a room you left partway up, you are where you left it. The rooms are a row at the head of
  every room: room to room is one tap, never back through a list.
- **What you write in is pinned at the foot.** A home applet's line for today and a room's reply sit in a strip at the foot of
  the screen, so they are always in reach as the place scrolls under them.

### Phone and Mac

| | Phone (under 960 px wide) | Mac, and a tablet on its side (960 px and up) |
| --- | --- | --- |
| A place | One column that scrolls, the width of the screen | One column at a reading measure (760 px); a `wide` place, two columns |
| Tabs | Along the foot | Down the left edge, a sidebar on the page's paper; the page takes the rest of the width, an applet all of it |
| Rooms | The room, with the row of rooms at its head | The list of rooms on the left of the page (beside the sidebar), the room on the right |

The app's own screens (Settings, adding a Parachute, a key) are places like the rest: their name at the
head, and they scroll. On a Mac a reading measure keeps lines short enough to read (the margins beside it are the page's own paper, never a band of another colour), and the list of rooms beside a room
is the thing a computer is good for.

Why not pages (tried 11-22 to 11-23): a place turned sideways a page at a time; a room from an older vault opened on a
blank page with its box to write in on no page at all, and strangers asked to find yesterday's journal all had to guess
that a small › at the foot would get there. A familiar flow, with this look, won.

## Motion

Things move only to say where something came from or went, and never more than a third of a second. One family of
curves and four times (`--t-instant` 0, `--t-quick` 150, `--t-state` 200, `--t-sheet` 300 ms), the theme's tokens ([THEME.md](THEME.md)).

| What moves | How | Time and curve |
| --- | --- | --- |
| A press | A button gives (scale .97); a row's press highlight is instant | `--t-quick` 150 ms (button), `--t-instant` 0 ms (row), `--ease-out` |
| A scroll | The place follows the finger exactly, and the device's own momentum carries it | the finger, then the device |
| A page opened by a tap on a row, or Back | It slides in 18 px from the side you are going (`--shift`): from the right going in, from the left coming back, so the two look different (T-476 coherence) | `--t-state` 200 ms, `--ease-out` |
| Switching place on the bar | Nothing moves: the place is where you left it, and you switch often | none |
| Room to room | The new room is there at once; the old one fades out over it, so the page is never blank | `--t-quick` 150 ms, `--ease-out` |
| A line you add with a tap | It settles into place, once per visit (the first one); later lines simply appear | `--t-state` 200 ms, `--ease-out` |
| A sheet, a drawer, a toast | Rises from the foot and goes back the way it came, following a drag | `--t-sheet` 300 ms, `--ease-drawer` |

Never: anything started from the keyboard (← → Enter Esc land at once), a stagger, a bounce, a breathing or looping
mark, motion on a screen used tens of times a minute.

**Still.** With the device's reduce-motion setting, on a screen slow to redraw (e-paper), in Daylight,
or with a theme whose motion is `still`, nothing moves: every time is 0, nothing is dragged along by a finger (a
drawer or a toast goes once the finger has gone 48 px), and no animation runs, in the app and in every applet. A
place still scrolls under the finger: that is reading, not motion. An
applet that moves things in its own code asks the kit `still()` first.

## Reading and writing

- **A note's first line is its title** in Vault when the note is named by it and the line stands alone (a short line,
  then a blank line or nothing), as a notes app does: the display face at the title's size. A note that opens with a `#` heading already says its name that way.
- **Headings inside a note are headings:** `##` at the head size and `###` at the lead size, in the reading serif, each
  bigger than the words under it. The small label is the fourth level's.
- **A reading measure:** a note's lines stop at 36 em (about 70 characters) however wide the page.
- **Writing is the same page:** Vault's editor has the reader's size, line height and measure, so Edit moves none of
  them: the line you were reading stays where it stood, with the caret at its start; no box, no rule beside it, and the
  caret is the accent. Edit and Done sit in one quiet bar held at the note's head.

## Controls

- **Corners:** buttons, search fields and inputs use a 10 px radius (`--radius-control`); pills are only for chips, tags and toasts.
- **Two button heights:** 36 px, and 28 px small; a finger gets 44 px either way. A quiet button (a way out, a way
  back) is a line of words, as tall as its text.
- **A tick and a choice are drawn in ink:** a ring, filled in the accent when chosen, in the app's own screens and on a
  bare `<input>` in an applet (the kit's `Fields` tick and a task box inside a note keep theirs; a system that forces
  its own colours draws its own boxes).
- **A hint in a field** is quiet ink at full strength (5.6:1 on paper).

## Paper and the accent

**Where you read, scan or write it is paper (or ink) with hairlines; the accent is the one thing to do next.**

- **No sky.** The hour's sky at a place's head is retired. `--sky-top`, `--sky-mid` and `--sky-foot` remain only as
  compatibility aliases equal to `--ground`; `theme.hour` is still reported for older applets.
- **Home.** The greeting in Fraunces sits on the ground. What wants you is the one white card with light on it, and its
  one accent button opens the room to answer it (Home reads rooms; it never answers for you). In the room, the ask's
  answers are the accent pair.
- **Paper throughout.** Lists, a room's talk, a note, Settings and editing are warm paper (`--bg`) with hairline rules
  between rows: no cards per row, no shadows, no tints, ink type.
- **The accent** (terracotta by default) is spent on the mark and on the one thing you do next: a primary button, the ask's answers, Send once
  there is something to send, the count of what wants you on a tab, and the line under a row that says what wants
  you. Links, the focus ring and a ticked box use the accent's text ink (`--accent`), not the solid fill (`--primary`).
- **Empty.** "Nothing wants you" and an empty room get a small still scene: the parachute landed, and one line.

## Daylight

A mode, not a look. Black on white, 2 px rules; no shadows, no tints; the tabs outlined, the one you
are in black; what wants you inverted; nothing moves. It is the screen's own choice (Settings →
Look, a switch), or `daylight: true` in the theme note, and an e-paper screen gets it by itself.
