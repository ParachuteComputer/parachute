# A record's files on screen: one viewer, one player, ready-made parts (T-684 Phase 1 slice 2)

**What is judged:** two lines of applet code (`<Note>` and `<Attachments add />`) show a record's words, its other
photos as a grid, and its sound as a player; a tap opens the app's own full-screen viewer, and a sound keeps playing
when the applet is left. Look at: no photo drawn twice, the viewer's swipe, and the line above the bar.

**Run it:** `PARACHUTE_CORE=<parachute-core 0.9.0> WALKTHROUGH_DIR=walkthrough/t684 npx playwright test
e2e/attachments.spec.ts --project=phone`. It starts a throwaway hub (`e2e/hub.ts`) and opens the Photo Journal applet
(`e2e/fixtures/photo-journal.tsx`). The screenshots are from that run. (The hub keeps no name given with a file, so
files show under the hub's own stored names.)

1. **Two lines, the whole record** (`walkthrough/t684/06-player.png`)
   Say: "The note draws its words and the photo written into it. Under it, Attachments shows the two other photos
   and the voice memo. The photo the note already shows isn't drawn again."

2. **The app's viewer** (`walkthrough/t684/05-viewer.png`)
   Say: "A tap on a photo opens the app's own viewer, outside the applet. One of two: swipe or the arrows for the
   next, plus and minus to zoom, Save to keep a copy. Every applet gets this without writing it."

3. **One sound at a time** (`walkthrough/t684/06-player.png`)
   Say: "Play goes to the app's one player: any length, fetched by the app, and starting another sound stops this one."

4. **It plays on** (`walkthrough/t684/07-playing-line.png`)
   Say: "Leave the applet and it keeps playing, with Pause and Stop above the bar."

Not shown: text files read in the viewer and an SVG refused as a picture, offered as text or Save (unit-tested in
`src/shell/mediaViewer.test.tsx`). A website applet draws the same viewer on its own page (`packages/applet-kit/src/web.test.ts`, in jsdom).
