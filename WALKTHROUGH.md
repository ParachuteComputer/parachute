# Materials, and the safety surfaces made one rule (T-1256 Slice 2)

**What is judged:** that a theme can now set corners, borders, depth, a ground gradient and texture, the type scale and
motion times, each held to a grammar; that Settings, the idle lock, the update line, the self-test, approval cards and
sheets stay in the built-in look under any theme (fonts included), while Settings → Look's preview alone shows yours;
and that **Built-in look here** is one tap back from a look nobody can read. Look at: the face and corners of Settings
against the preview pane in step 1, and the switch at the top.

**Run it:** on a device, Settings → Look. To try a hostile look, write `Parachute/Theme` with
`"fonts": { "sans": "Wingdings" }` and the most every material allows (docs/THEME.md "Materials"). The pictures are
from the dev build (`npx vite`) at 1200 px, with a theme kept on the device; `e2e/theme.spec.ts` runs the same checks
against a real hub (`PARACHUTE_CORE=<parachute-core> npx playwright test e2e/theme.spec.ts --project=phone`).

1. **Settings under a hostile theme** (`walkthrough/t1256-slice2/01-settings-under-a-hostile-theme.png`). *"My theme
   asks for a symbol font, 28 px corners, heavy shadows and a loud gradient. The page around shows it. Settings doesn't:
   it's drawn in Parachute's own look, so I can always read it. Only the preview pane shows my look."*
2. **Built-in look here** (`02-built-in-look-here.png`). *"One switch at the top. This device draws the built-in look,
   whatever the note says, and remembers it. My theme is kept, and the preview still shows it. On the web,
   `?look=built-in` in the address does the same."*
3. **Depth and Texture** (`03-depth-and-texture.png`). *"Two new dials. Depth: flat, soft or lifted. Texture: none,
   grain, linen or dots. Each writes only its own value to the theme note."*
4. **Materials in the app** (`04-materials-in-the-shell.png`). *"With lifted depth, 20 px cards and a grain over a warm
   gradient, the whole app takes the look: the shell, the frame and every applet. Text is clamped to read on every stop
   of the gradient."*
5. **In greyscale** (`05-greyscale.png`). *"In monochrome the controls still read by weight and contrast."*
