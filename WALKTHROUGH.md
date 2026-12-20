# A frame that draws your navigation (T-1256 Slice 5)

**What is judged:** that a frame's own `Bar` draws the bar's places, while Applets, the Inbox and Settings stay the
app's, outside its box and always reachable; that it moves you only on your tap and can ask for nothing else; and that
when it stops, the app's own places come back. Look at: the card's bold line, the red box (the hostile Bar painting all
it can), and the two places to its right or below it.

**Run it:** `npm run build && npx vite preview --port 4192 --strictPort`, then
`node scripts/walkthrough-t1256-slice5.mjs walkthrough/t1256-slice5`. It works offline (the hub is faked at the
network). The frame's `Bar` is hostile on purpose: it paints a fixed box three screens wide, and at start it calls
`home.pin`, `nav.go`, `vaults.list` and `link.out`. The script prints what came back: each `not_allowed`. (Screens that read the vault say it couldn't be read: the faked hub
answers only the frame note.)

1. **The card** (`walkthrough/t1256-slice5/01-card.png`). *"My AI changed my frame. The card says what changed in its
   words, and in bold: Draws your navigation. Applets, the Inbox and Settings stay the app's own."*
2. **Its bar** (`02-phone-bar.png`). *"Allowed, its Bar draws my places in the strip at the foot. It tries to paint the
   whole screen red; it gets its own box and nothing more. Applets and Settings are beside it, and a tap on Settings
   goes to Settings."*
3. **It stops** (`03-stalled-back.png`). *"A tap on Stall stops its heartbeat. Within ten seconds the app's own places
   are back."*
4. **On a computer** (`04-wide-column.png`). *"From 960 pixels wide it is a column in the sidebar, with the Inbox above
   and Applets and Settings below, the app's own."*

Not shown: **Preview it first**. It is offered only where frames run sealed (the Mac, iOS and Android apps); a browser
runs approved code only, so the card there has no Preview, as the script checks. Preview is tested in
`src/shell/FramePreview.test.tsx`.
