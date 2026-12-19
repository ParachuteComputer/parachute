# Design rules: make it feel good

Short rules for an applet that feels like the rest of Parachute: calm, readable, quick to answer. Each can be checked.
The kit already follows them, so most applets get them by using its parts; a layout of your own uses the theme's tokens
([WRITE-AN-APPLET.md](WRITE-AN-APPLET.md)). The ones marked **checked** fail a shipped applet in
`src/kit/conformance.ts`; ask the same of yours.

## Composition

What makes a screen look made, not only like Parachute. Say in one sentence what the screen is for before writing
it. Whole screens built this way: [SCREENS.md](SCREENS.md). `scripts/check-applet.ts --craft` reports what of this it
can see in the code (advice: it never fails).

1. **One focal point.** The thing the screen is for is the first thing seen: a `Lead` (one per screen), a `StatGrid`
   when three or four figures matter equally, or the thing itself. Not three equal tiles and nothing else.
2. **Three levels of type, at least:** the `Page` title, a `Section` title per group, the body; labels are the
   fourth. If everything is one size, nothing is read first. Text of your own takes a `pa-t-*` role.
3. **Group by nearness, then by a `Section`, then by a surface.** At most two surfaces deep: a `Card` inside a `Card`
   is a `Section`. Not every block in a card.
4. **A number as a figure, a set of numbers as a chart** (`Spark`, `Bars`, `Ring`, `Trend`) when the shape says it faster than
   rows do. A chart says its finding in words (`label`), and its series differ by more than hue.
5. **Use the width.** On a computer, what belongs side by side is side by side (`Page wide` with `pa-aside`,
   `pa-cols`, `Split` or `Board`), never one stretched phone column. On a phone, one column, the action in reach.
6. **Spend the accent once or twice:** the next thing to do (one `primary` button; a `Drawer` is a screen of its own,
   with its own one) and the one figure that matters. A tone means a status, said in words too; never a gradient or a
   tone as decoration. Marks that aren't the point take `tone: "neutral"` (`Bars`, `Trend`, `Days`, `Month`, `Meter`).
7. **Design the empty screen:** what this will become, and the one action that starts it (`Empty` with `title` and
   `action`), never only "Nothing yet". No made-up sample rows left in.

## Look

8. **Colour from the theme only:** `var(--bg)`, `--surface`, `--text`, `--muted`, `--line`, `--accent`, `--danger`.
   One accent; meaning never by colour alone (say it in words too). A status in colour is a part's `tone` (`Tag`,
   `Mark`, `StatGrid`), which says it in words as well. **checked**
9. **Type from the scale only:** `--fs-display` … `--fs-label`, in `--display` (a place's name, the one big line of a
   screen: Fraunces), `--serif` (names, headings, reading: Literata) and `--sans` (labels, buttons, the bar: Instrument
   Sans). The three faces come with the app, in every applet's frame; load no others. Labels in sentence case. **checked**
10. **Space from the theme:** `--pad` around, `--gap` between, `--s1`…`--s6` (4 to 32px) in a layout of your own.
   Content starts at the top of the screen: no empty hero, no big gaps; a few figures at the head are a `StatGrid`, a
   list beside its record on a computer is a `Split` in `<Page wide>`. Group with space and a rule (`--line`), not boxes
   inside boxes. A place scrolls, as on any phone ([LOOK.md](LOOK.md)): the kit's `Page` holds the column, and what is
   written in is pinned at its foot (`Write dock`). Where you read, scan or write it is paper with hairlines, and the
   accent is the one thing to do next.
11. **Lines, corners and depth from the look**, never fixed: `--line-head` over a list, `--line-row` between rows,
   `--line-card` and `--radius-card` for a block that stands apart, `--field-line` and `--radius-field` for a box to
   write in (`--entry-line`, `--entry-fill`, `--radius-entry` for a one-line field), `--shadow-card` for a lift, `--primary` for the main action ([THEME.md](THEME.md#in-an-applet)). Each look
   (Paper or Ink, and Daylight) draws these its own way; a fixed `1px solid #ccc` or a shadow of your own breaks
   three of them.
12. **Figures that change** (counts, times) use `font-variant-numeric: tabular-nums`, so they don't jitter.

## Motion

13. **Most things don't move.** Anything done many times a day (a tab, a row, typing, a search, a key) changes at
   once (a colour may ease; nothing slides). What moves is what arrives or leaves: a page, what was read, a row
   added, a drawer, a toast. The parts already do this.
14. **Only `transform` and `opacity` move**, never width, height, margins or position: moving those shifts the page
   under the reader. **checked** (no `transition: all` either)
15. **On the theme's curves and times only:** `--ease-out` (arriving, leaving), `--ease-in-out` (moving across the
   screen), `--ease-drawer` (a drawer); `--t-instant` 0 ms (a press highlight), `--t-quick` 150 ms (a button press, a hover, a room giving way to another in
   place), `--t-state` 200 ms, `--t-sheet` 300 ms. The old `--t-press`, `--t-step`, `--t-swap`, `--t-page` and `--t-turn` are aliases only. What each
   is for: [LOOK.md](LOOK.md), "Motion".
   **checked**
   The docs site has one more, `--t-settle` 640 ms, for its home page's drawing settling once. The app has no such
   time: nothing in it is a drawing that arrives on its own, and a page arrives within 250 ms (9).
16. **Quick and never in the way:** a page arrives within 250 ms; nothing waits for an animation before it answers a
   tap; leaving is quicker than arriving.
   **Readable on the first frame:** what arrives is legible on the very first frame it is drawn (opacity at least
   0.8), with no delay before it starts, the page's title and its content together. Content that was already read
   (the copy kept of it) must never be hidden behind its own entrance. Tested on the kit's parts in `e2e/feel.spec.ts`.
17. **Nothing starts from nothing:** content (a page, what was read, a row) arrives from a few pixels away
   (`translateY(6px)`) and a light opacity (the kit starts at 0.85), never from `opacity: 0`; never `scale(0)` (use
   `scale(.96)`); never `ease-in` (it starts slow, just when the eye is on it). A sheet, a toast and "Reading…"
   (`Loading`, only after a wait of 300 ms) are not content already in hand, and may fade in from blank.
18. **Still means still.** With the device's reduce-motion setting, on a screen slow to redraw (e-ink), on the Daylight
    screen choice, or with a theme whose `motion` is `still`, every time is 0 and nothing moves, and no animation runs.
    Using the times above, an applet gets this for free; motion an applet makes in its own code asks the kit's `still()`
    first. Under still a finger drags nothing: a drag of 48 px does what letting go would, at once. Tested in
    `e2e/still.spec.ts`.

## Touch and pointer

19. **A press answers at once:** `Button` gives a little (`scale(.97)`) under the finger. Hover only where there is a
    pointer: `@media (hover: hover) and (pointer: fine)`.
20. **A drag follows the finger 1:1** (but under still, 18) and can be let go of any time: far or fast enough and it goes, else it settles
    back (`Drawer` by its grip, or anywhere while its content fits; `toast` swiped down). Tap targets are at least
    44 px on a phone (the parts' buttons are, without looking bigger; buttons stacked with no gap between go in a
    `pa-tight` box, so none takes its neighbour's tap).
21. **Focus is always visible** from the keyboard (`:focus-visible`, the accent ring the parts draw); a drawer takes
    focus and gives it back; Escape closes it.

## Loading and states

22. **No layout shift.** What is read lands below what is already there, never pushes it; an image has `width` and
    `height` so its place is kept. **checked**
23. **No flash of "Reading…".** `Loading` shows only once a read takes a while (300 ms), so cached content appears
    without one. Show what you have at once; read the rest behind it.
24. **Every state has words:** `Loading` (while reading), `Empty` (nothing yet: what to do next), `Problem` (what
    failed, and Try again), `toast` (what an action did). No dead ends.
25. **Plain words.** Say what happened ("Saved", "Not sent: offline"), in the person's words; "…" not "...".

## Why these

They follow the published craft of interface design: Emil Kowalski's animation rules (easing, durations, the
frequency rule) and his drawer (Vaul) and toast (Sonner) components, whose numbers the kit's `Drawer` and `toast` use
(both MIT); Rauno Freiberg's notes on interaction details; Vercel's Web Interface Guidelines (loading states, focus,
layout); Apple's guidance on motion (brief, optional, never in the way).
