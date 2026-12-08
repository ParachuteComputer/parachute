# A changed applet keeps running; Pin is in the ⋯ menu (T-625, T-616)

**What is judged:** when an AI edits an applet you're using, the screen no longer disappears behind the card. The
version you allowed keeps running, one quiet line says a new one is ready, and you review it when you choose. Also: the
top bar is name, Back and ⋯ only; Pin moved into ⋯. Every shot is the real build against a real hub, on a phone.

## Run it

```sh
PARACHUTE_CORE=<parachute-core 0.8.0> WALKTHROUGH_DIR=$PWD/walkthrough/t625 \
  npx playwright test e2e/graceful.spec.ts --project=phone
```

The spec makes a small applet "Gentle" that reads `Gentle/` and tries `GentleSecret/` (which it wasn't given), allows
it, then changes its code and its manifest the way an AI would, through the hub.

## Steps

1. **Pin is in ⋯.** `walkthrough/t625/01-pin-in-menu.png`.
   "The top bar is just the name and the menu now. Pin to the bar lives in the ⋯ menu, even before the applet is allowed."
2. **It runs.** `walkthrough/t625/02-running.png`.
   "Allowed, it runs. It can't read the folder it wasn't given."
3. **The AI changes it.** `walkthrough/t625/03-new-version-ready.png`.
   "The AI rewrote it and asked for a new folder. Nothing jumps: the version I allowed keeps running, one line says a new one is ready, and its place on the bar has a dot."
4. **Review.** `walkthrough/t625/04-review-card.png`.
   "Review shows the usual card, with the new folder marked New. Keep current goes back to what was running."
5. **Allow.** `walkthrough/t625/05-allowed.png`.
   "Allow, and the new version runs, with the folder it asked for."

Not shown on screen, but covered by the same spec: a reload runs the kept version under its old manifest (the new
folder still refused), Revoke stops it for good, and an applet of several files written one by one shows the line once.
