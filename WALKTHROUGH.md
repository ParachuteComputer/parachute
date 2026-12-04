# Capture, your way, with no AI (T-568)

**What is judged:** Capture still works with nothing set (Inbox/, named by its first words). Chips change one
capture; Settings changes it for good and keeps the choices in the vault as the note `Settings/Capture`; captures
are sorted by hand from the list. No AI anywhere.

Run: the web build against the e2e hub, with screenshots (`PARACHUTE_CORE=<parachute-core 0.9> WALKTHROUGH_DIR=$PWD/walkthrough/capture npx playwright test e2e/capture.spec.ts --project=phone`;
add `WALKTHROUGH_DAYLIGHT=1` for the 1600 px Daylight set). Phone shots are 390 px; each has a `-daylight` twin.

1. `walkthrough/capture/01-chips.png`: Capture, a line typed, chips *Note · Task · Book · Put it in…*, Put it in open.
   "Capture is as it was: write or say it, and it lands in your Inbox. Under the box, chips change this one capture:
   make it a task, or put it in another folder."
2. `walkthrough/capture/02-settings.png`: Capture settings: where captures land, which chips show, a type and a tag
   for every capture. "Settings makes it stick. Captures land in Ideas, each one a task, tagged captured."
3. `walkthrough/capture/03-settings-followed.png`: after a reload, the line *Captures land in Ideas/, as a task,
   tagged captured.* and the new capture listed under *In Ideas/*. "The choices live in your vault, in a note called
   Settings slash Capture, so every device and your AI see them."
4. `walkthrough/capture/04-move-to.png`: a capture tapped, Move to… Projects, renamed. "From the list, sort by hand:
   move a capture to a folder, and give it a better name."
5. `walkthrough/capture/05-make-it-a.png`: Make it a… with Task, Book, Idea, Event and the vault's own types.
   "Or make it a book. No AI needed for any of it."
