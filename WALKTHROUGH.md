# One theme: Paper and Ink, 10px controls, sans rows (T-589)

**What is judged:** the look Aaron approved on `/workbench`, now in the real app. Look at three things: list rows in
the sans with the serif kept for reading, calm 10px controls in place of pills, and Settings → Look with its six
dials. Every shot is the real build against a real hub, before (`next`) beside after (this branch).

## Run it

```sh
PARACHUTE_CORE=<parachute-core 0.8.0> WALKTHROUGH_DIR=$PWD/walkthrough/t589/after \
  npx playwright test walk-t589.spec.ts --project=phone
```

The spec makes a note "Kitchen/Sourdough starter", shoots Vault, the note and Look in light, dark and Daylight on a
phone (390×844) and a computer (1440×900), then deletes the note.

## Steps

1. **Vault, phone, light.** `before/phone-light-1-vault.png` → `after/phone-light-1-vault.png`.
   "The list reads as a list now: titles in the sans, the times too. The search field and buttons have calm corners, and the sky at the top is gone."
2. **A note, phone, light.** `after/phone-light-2-note.png`.
   "Reading is still the serif. Sans for using, serif for reading, the display face names the place once."
3. **Dark.** `before/phone-dark-1-vault.png` → `after/phone-dark-1-vault.png`, and `after/desktop-dark-1-vault.png`.
   "Dark is the same system, warm espresso, worked out from the same rules."
4. **Daylight.** `after/desktop-daylight-1-vault.png`, `after/phone-daylight-3-look.png`.
   "Daylight is now a switch, not a look: black on white, heavier rules, nothing moves."
5. **Settings → Look.** `before/desktop-light-3-look.png` → `after/desktop-light-3-look.png`, `after/phone-dark-3-look.png`.
   "Six dials: Look, Appearance, Accent, Corners, Density and Daylight, with a live preview made of the real parts and an AA contrast check."
6. **Existing themes.** No picture: an older theme note (Almanac, Book or Daylight, or old style tokens) opens as Paper and keeps its dark mode, density, Daylight and custom colours. Covered by `fromV1()` tests and an e2e that writes an old Book note while an applet runs.
