# The look: Pages' type and colour, with motion, under a calmed sky

Chosen 11-22 from round 3's two finalists ("Pages and motion feels nice to me"): Pages' type and paper, with the motion
craft of Sheets brought to it, and Sky's appearance, calmed. The Daylight keeps Pages' stillness. On 11-23 the page
turning went (Aaron: "things feel confusing and not intuitive now"): you move through the app as on any phone, and the
look stays. How each part is built:
[THEME.md](THEME.md) (the tokens), [COMPONENTS.md](COMPONENTS.md) (the parts), [DESIGN-RULES.md](DESIGN-RULES.md)
(the rules a part or an applet keeps), [NAVIGATION.md](NAVIGATION.md) (where things are).

**Where it stands (T-476):** in: the sky, the faces and coral; motion and still; the tabs; places that scroll; Home,
the rooms, Settings and the app's own screens, and every official applet on them (Capture, Vault, the
Connect screen, Mail, Calendar, Matrix, Claude accounts, Sessions, Area).

## Structure

- **The places are on the bar, and the one you are in is a tab.** Each place on it (Home, Rooms, Capture, Vault, … and
  Applets) is its mark and its name on the desk's colour; the place you are in is a paper tab the colour of the page,
  joined to it. One tap goes to any place. (Until 11-29 every place was a boxed tab: a row of boxes. One tab reads
  calmer, and says the same thing. The Daylight keeps every place outlined, the one you are in black.) On a Mac the
  places stand down the left edge on the page's own paper, not a desk: the sky the page beside them starts with runs on
  under them, so at a page's head the window is one sky (beside a place that scrolls in its frame, the sky stays in the corner above the places), and the
  place you are in is a quiet wash (`--tint`), every place the same shape so nothing moves as it changes (11-29: the grey
  sidebar read as a slab beside the page). The Daylight draws a 2 px rule at its edge, the place you are in black.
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
- **The sky sits at the head.** The hour's colour is at the top of a place, behind its name in the big serif
  (Fraunces), and fades into the paper under it.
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
| Tabs | Along the foot | Down the left edge, a sidebar on the page's paper, under the same sky; the page takes the rest of the width, an applet all of it |
| Rooms | The room, with the row of rooms at its head | The list of rooms on the left of the page (beside the sidebar), the room on the right |

The app's own screens (Settings, adding a Parachute, a key) are places like the rest: the sky and their name at the
head, and they scroll. On a Mac a reading measure keeps lines short enough to read (the margins beside it are the page's own paper and sky, never a band of another colour), and the list of rooms beside a room
is the thing a computer is good for.

Why not pages (tried 11-22 to 11-23): a place turned sideways a page at a time; a room from an older vault opened on a
blank page with its box to write in on no page at all, and strangers asked to find yesterday's journal all had to guess
that a small › at the foot would get there. A familiar flow, with this look, won.

## Motion

Things move only to say where something came from or went, and never more than a quarter of a second. One family of
curves and times, the theme's tokens ([THEME.md](THEME.md)).

| What moves | How | Time and curve |
| --- | --- | --- |
| A press | A button gives (scale .97); a row tints | `--t-press` 160 ms, `--ease-out` |
| A scroll | The place follows the finger exactly, and the device's own momentum carries it | the finger, then the device |
| A page opened by a tap on a row, or Back | It slides in 18 px from the side you are going (`--shift`): from the right going in, from the left coming back, so the two look different (T-476 coherence) | `--t-page` 220 ms, `--ease-out` |
| Switching place on the bar | Nothing moves: the place is where you left it, and you switch often | none |
| Room to room | The new room is there at once; the old one fades out over it, so the page is never blank | `--t-swap` 150 ms, `--ease-out` |
| A line you add with a tap | It settles into place, once per visit (the first one); later lines simply appear | `--t-state` 200 ms, `--ease-out` |
| A sheet, a drawer, a toast | Rises from the foot and goes back the way it came, following a drag | `--t-sheet` 300 ms, `--ease-drawer` |

Never: anything started from the keyboard (← → Enter Esc land at once), a stagger, a bounce, a breathing or looping
mark, motion on a screen used tens of times a minute.

**Still.** With the device's reduce-motion setting, on a screen slow to redraw (e-paper), on the Daylight screen choice,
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
  caret is coral. Edit and Done sit in one quiet bar held at the note's head.

## Controls

- **Two button heights:** 36 px, and 28 px small; a finger gets 44 px either way. A quiet button (a way out, a way
  back) is a line of words, as tall as its text.
- **A tick and a choice are drawn in ink:** a ring, filled in the accent when chosen, in the app's own screens and on a
  bare `<input>` in an applet (the kit's `Fields` tick and a task box inside a note keep theirs; a system that forces
  its own colours draws its own boxes).
- **A hint in a field** is quiet ink at full strength (5.6:1 on paper).

## Sky's rule

**Sky lives at the head of a place and in arrivals. It steps back wherever you read, scan or write.**

- **The head.** A place's top carries the hour's sky (`--sky-top` into `--sky-mid` into the paper), about 170 px,
  fading so the first rows are on paper: morning gold, midday clear, evening rose, night a dusk lilac; the app's own
  screens (Settings and the rest), about 150. It is looked at
  when the app comes to the front and at each move, never on a timer.
- **Home.** The greeting in Fraunces sits in the sky. What wants you is the one white card with light on it, and its
  one coral button opens the room to answer it (Home reads rooms; it never answers for you). In the room, the ask's
  answers are the coral pair.
- **Paper below.** Lists, a room's talk, a note, Settings and editing are warm paper (`--bg`) with hairline rules
  between rows: no cards per row, no shadows, no tints, ink type.
- **Coral** is spent on the mark and on the one thing you do next: a primary button, the ask's answers, Send once
  there is something to send, the count of what wants you on a tab, and the line under a row that says what wants
  you. Links, the focus ring and a ticked box are the
  sky's own ink (`--accent`), not coral.
- **Empty.** "Nothing wants you" and an empty room get a small still scene: the parachute landed, and one line.

## Daylight

Pages' home ground. White paper, black type, 2 px rules; no sky, no shadows, no tints; the tabs outlined, the one you
are in black; what wants you inverted; nothing moves. Daylight is the screen's own choice (Settings →
Look → This screen), and an e-paper screen gets it by itself.
