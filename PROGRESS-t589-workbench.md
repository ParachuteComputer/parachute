# T-589 /workbench design-system prototype — progress

Disposable prototype branch. Draft PR only; never merge.

## Done
- `src/workbench/`: pure OKLCH `derive()` (+ 116 contrast tests), Before/After/Split route for Comms, Vault note, Settings → Look,
  phone and desktop frames, taste-call toggles (row font, 10px vs pill, transcript vs bubbles), Daylight.
- Route gated: on in dev, and in a build only with `VITE_WORKBENCH=1`; a release build carries no workbench chunk.
- Pill lean and Corners=round no longer turn message cards, quotes, code and menu rows into pills (`--wb-radius-block`).
- Screenshots (`workbench-shots/`, 17) and `workbench-walkthrough.mp4` (54 s) from `node scripts/capture-workbench.mjs`
  against `VITE_WORKBENCH=1 npm run build`.

## Next
- Aaron's taste calls: serif vs sans Vault rows, 10px vs pill, transcript vs bubbles.
- If approved, port `derive()` and the ladder into `src/theme/` and the kit in a real PR.

## Open
- The preset matrix passes even with clamping off (presets are pre-tuned); the adversarial-hex test is what catches a
  broken clamp.
