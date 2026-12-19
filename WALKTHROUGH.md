# The look's own stylesheet (T-1256 Slice 4)

**What is judged:** that a stylesheet in the theme note never runs on a device until that device previews it and
taps Keep; that it reaches only applets and Parts, never the app's own screens; that a `url(…)` in it is cut; and
that Daylight turns it off. Look at: the line above the bar, the card's left edge and the uppercase headings in
Parts, and the Stylesheet row in Settings → Look.

**Run it:** `npm run build && npx vite preview --port 4192 --strictPort`, then
`node scripts/walkthrough-t1256-slice4.mjs walkthrough/t1256-slice4`. The script seeds a vault and a theme note whose
stylesheet gives cards a 4px accent edge, puts headings in caps and tries `background: url(https://example.com/steal)`.
It works offline (the hub is `hub.invalid`) and prints the card's left border at each step: 1px, 4px, 4px, 2px.

1. **Your look has changed** (`walkthrough/t1256-slice4/01-your-look-has-changed.png`). *"My theme note now holds a
   stylesheet. This phone hasn't kept it, so Parts still looks as before, and the line at the foot asks."*
2. **Preview** (`02-previewing-the-stylesheet.png`). *"Preview runs it, here only: the card gets its accent edge and
   the headings go to caps. Mine and Preview flip between them."*
3. **Kept on this device** (`03-kept-on-this-device.png`). *"Keep, and it stays on this phone, after a restart and
   offline. Another device keeps its own look until I keep it there too."*
4. **The Stylesheet row** (`04-settings-stylesheet-line.png`). *"Settings → Look says what runs: 257 bytes, 3 rules,
   1 cut. The cut is the web address; a stylesheet can't load anything. View shows the source; Off turns it off here."*
5. **Daylight** (`05-daylight-not-sent.png`). *"In Daylight the stylesheet isn't sent at all: the card is Daylight's
   plain black outline."*
