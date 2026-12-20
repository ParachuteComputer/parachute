# Deep customization, merged and checked (T-1256, with the friends-beta polish)

**What is judged:** that the five slices of deep customization (Kit v2.5 craft, Materials and the safety switch, five
Looks with Preview · Keep, a theme's own stylesheet, your own frame and its Bar) and the friends-beta fixes work
together on one branch, and that the four decisions left are clear. Look at: the Daylight row and guide link, the
charts and boards drawn from the kit alone, the Preview · Keep line, the stylesheet absent in Daylight, the hostile Bar
inside its box, and the closing list of decisions.

**Watch it:** a 114-second narrated film, 1920×1080, built from the real Chromium screenshots below. It isn't in git.
To make it again (the TTS server on `127.0.0.1:8890`, nothing else on the network):

```sh
node scripts/walkthrough-t1256-video/slides.mjs "$PWD" "${TMPDIR:-/tmp}/t1256v/slides"
python3 scripts/walkthrough-t1256-video/speak.py "${TMPDIR:-/tmp}/t1256v"
python3 scripts/walkthrough-t1256-video/assemble.py "${TMPDIR:-/tmp}/t1256v" "${TMPDIR:-/tmp}/t1256-complete-walkthrough.mp4"
```

1. **The beta fixes** (`walkthrough/friends-beta-p0/01-vault-selected-daylight.png`, `03-empty-vault-guide-link.png`).
   *"In Daylight, the open note's row is now black with white words; before, it vanished. In an empty vault, the guide
   link is a full-size tap."*
2. **Kit v2.5 craft** (`walkthrough/t1256-craft-v25/01-morning-dashboard-light.png`, `04-budget-pulse-daylight.png`,
   `05-project-board-dark.png`, `03-habit-rhythm-light.png`). *"Five test applets, built from the kit's new parts alone,
   pass every check and save for real."*
3. **Materials and five Looks** (`walkthrough/t1256-slice2/04-materials-in-the-shell.png`, `02-built-in-look-here.png`;
   `walkthrough/t1256-slice3/01-five-looks.png`, `02-previewing-studio.png`, `04-previous-under-yours.png`). *"Depth
   and texture for a theme; Settings always in Parachute's own look; a tap previews a Look, Keep makes it yours."*
4. **A theme's own stylesheet** (`walkthrough/t1256-slice4/01-your-look-has-changed.png`,
   `02-previewing-the-stylesheet.png`, `05-daylight-not-sent.png`). *"It runs only after Preview and Keep on this
   device, reaches applets only, and Daylight never gets it."*
5. **Your own frame and Bar** (`walkthrough/t1256-slice5/01-card.png`, `02-phone-bar.png`, `03-stalled-back.png`,
   `04-wide-column.png`). *"The card says it in bold; a hostile Bar keeps to its box; stalled, the app's own places come
   back."*
6. **Four decisions.** *"Do frames get the navigation Bar at all? Can the Looks ship their own fonts, about 1 MB? Is one
   Keep per device enough for a stylesheet, or should it ask for unlock? May a stylesheet hide or relabel an applet's
   controls?"*

Each slice's own walkthrough, with how to make its screenshots: Kit v2.5 craft in [walkthrough/T-1256.md](walkthrough/T-1256.md),
then [Slice 2](walkthrough/T-1256-slice2.md), [Slice 3](walkthrough/T-1256-slice3.md),
[Slice 4](walkthrough/T-1256-slice4.md), [Slice 5](walkthrough/T-1256-slice5.md), and the
[friends-beta fixes](walkthrough/friends-beta-p0/WALKTHROUGH.md).
