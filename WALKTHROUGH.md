# Five Looks, the preview line and saved looks (T-1256 Slice 3)

**What is judged:** that a tap on a Look shows it across the app on this device and writes nothing; that the line above
the bar (*Previewing Studio · Mine | Preview · Keep · Done*) stays in the built-in look whatever is previewed; that
Keep saves what it replaces as **Previous**, so one tap and Keep bring the old look back exactly; and that a look an AI
writes to `Parachute/Looks/` is offered on that line, never applied by itself. Look at: the tiles, the line at the
foot, and the corners of the page as Mine and Preview flip.

**Run it:** Settings → Look in the app. The pictures come from the web build against a real hub, taken by
`e2e/lookspreview.spec.ts` (`PARACHUTE_CORE=<parachute-core> npx playwright test e2e/lookspreview.spec.ts --project=phone`).
The four new Looks use the faces the app already carries plus system fonts; their own fonts wait for the font decision.

1. **Five Looks** (`walkthrough/t1256-slice3/01-five-looks.png`). *"Settings → Look now opens on five Looks: Paper,
   Ink, Studio, Gallery and Broadsheet. Each tile is drawn in its own look."*
2. **Previewing Studio** (`02-previewing-studio.png`). *"One tap and the app is Studio: square corners, tracked caps.
   Nothing is saved. The line at the foot says so and stays in Parachute's own look."*
3. **Mine** (`03-mine.png`). *"Mine flips back to my own look on the same screen, so I can compare. Preview flips again."*
4. **Keep, then Previous** (`04-previous-under-yours.png`). *"Keep makes Studio my look and saves the old one as
   Previous, under Yours. One tap on Previous and Keep, and my old look is back, exactly."*
5. **A look from Claude** (`05-a-look-offered.png`). *"When Claude writes a look into Parachute/Looks, the line offers
   it. Nothing changes until I tap Preview."*
