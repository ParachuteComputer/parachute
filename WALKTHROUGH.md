# Capture modes: pick where a capture goes, before, while or after (T-593)

**What is judged:** one pill beside **Say it** picks a mode (Inbox, Journal, Work log, Brainstorming, your own), and
each capture stays one note that lands in, or moves to, that mode's folder with its tag. Look at the pill, the mode
sheet, *Saved to Journal* with **Move**, and the note moving out of Inbox. Every shot is the real web build against a
real hub (core 0.9.0), phone (390 px) and desktop (1280 px), in `walkthrough/t593-capture-modes/`.

**Run it:** `PARACHUTE_CORE=<parachute-core 0.9> WALKTHROUGH_DIR=$PWD/walkthrough/t593-capture-modes npx playwright test
e2e/capture.spec.ts --project=phone` (add `WALKTHROUGH_DESKTOP=1` for 1280 px).

1. **Inbox by default** (`01-inbox-default-*.png`). Show the box with *→ Inbox* at the right.
   Say: "Nothing to set up. A line you write lands in Inbox, as one note."
2. **Pick a mode** (`02-mode-picker-*.png`). The sheet: Inbox (default), Journal, Work log, Brainstorming, each with
   its folder and tag; **+ Add mode** and **Manage modes** below.
   Say: "Tap the pill, even halfway through a sentence or while recording, and pick Journal."
3. **Saved to Journal** (`03-journal-active-*.png`). Two entries saved, both in `Journal/2026/12-07/`, each its own
   note tagged `journal`; the pill stays on Journal.
   Say: "It stays on Journal for this sitting. Next time Capture opens, it's back on Inbox."
4. **Move it after** (`04-route-after-save-*.png`). A saved Inbox note's sheet, *Move to mode*; tap Brainstorming.
   Say: "Changed your mind? Move moves that one note to Brainstorming and swaps the tag. Nothing is left in Inbox."
5. **Your own mode** (`05-add-mode-*.png`). Add *Essays*, folder `Essays/`, tag `essay`.
   Say: "Add your own. It's kept in Settings/Capture, where your AI reads it too."
