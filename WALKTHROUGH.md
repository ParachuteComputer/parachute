# /workbench: today's kit beside the proposed design system (T-589)

**What is judged:** the proposed type (sans for using, Literata for reading, Fraunces naming the place once), the quiet
surface ladder, the six dials on Settings → Look, and Daylight mode, each beside today's kit. Look at the row
titles, the dividers, the header count (one per screen), the thread and the note's measure.

**Run it:** `VITE_WORKBENCH=1 npm run build && npm run preview`, then open `http://localhost:4173/workbench`
(or `npm run dev` and `/workbench`). Video: `workbench-walkthrough.mp4` (54 s). Re-capture: `node scripts/capture-workbench.mjs`.

1. **Comms, Split** (`workbench-shots/desktop-1440-comms-thread-split-light.png`). "Left is today: two stacked headers,
   boxed bubbles. Right is one header, and the thread reads like a transcript."
2. **Thread toggle and Controls 10px / Pill.** "Flip to Bubbles, or Pill controls, to make the taste call live."
3. **Vault note** (`desktop-1440-vault-note-split-light.png`). "Chrome in sans; the note itself in Literata, with a
   quiet callout and a Read/Edit pair in the one header."
4. **Settings → Look, Dark/Ink/Slate on desktop** (`desktop-1440-settings-desktop-after-dark.png`). "Six dials instead of
   32 tokens. Every change is contrast-checked; the badge shows the worst ratio."
5. **Daylight** (`phone-390-settings-after-daylight.png`). "Daylight is one switch: black on white, 2px rules, no motion."
