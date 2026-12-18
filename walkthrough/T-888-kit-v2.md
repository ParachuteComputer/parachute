# T-888 PR 2: Kit v2, icons and the fixed parts

What is judged: the new parts (StatGrid, Switch, ChipGroup, Split, Mark, Icon) and the fixed ones (List, Fields,
Search, Tag, Days) look like one system in Light, Dark and Daylight, on a phone and a computer.

**Run it:** `npm run build && npm run preview`, open <http://127.0.0.1:4173/parts>. Daylight: set
`localStorage["parachute.screen.v1"] = "daylight"`. Shots: `node scripts/walkthrough-t888.mjs <folder>` (390×844 and
1280×800, no page errors in any of the six).

## 1. A few figures in one short strip

Show: StatGrid on a phone, then Dark and Daylight.
Say: "Three figures sit side by side in one 78-pixel strip on a phone, where three stacked cards used to fill the
screen. Tones tint them; Daylight draws them in ink."

![](t888-kit-v2/parts-statgrid-phone-light.png) ![](t888-kit-v2/parts-statgrid-phone-dark.png) ![](t888-kit-v2/parts-statgrid-phone-daylight.png)
![](t888-kit-v2/parts-statgrid-desktop-light.png)

## 2. Fields and Days

Show: Fields with its switch, then Days.
Say: "Each field is one row with one line under it, and yes-or-no is a switch. Days is now a week grid under
M T W T F S S: deeper colour for a busier day, today outlined."

![](t888-kit-v2/parts-fields-phone-light.png) ![](t888-kit-v2/parts-fields-phone-dark.png)
![](t888-kit-v2/parts-days-phone-light.png) ![](t888-kit-v2/parts-days-phone-dark.png) ![](t888-kit-v2/parts-days-phone-daylight.png)

## 3. Switch and ChipGroup

Show: the Switch and ChipGroup sections.
Say: "A setting is a switch; a filter or a note's type is a row of chips, one or several, with icons and counts."

![](t888-kit-v2/parts-actions-phone-light.png) ![](t888-kit-v2/parts-actions-phone-dark.png) ![](t888-kit-v2/parts-actions-phone-daylight.png)

## 4. List and Search

Show: the List example, then Search.
Say: "A row can carry an icon, and a tick box is a 22-pixel box in a 44-pixel tap. Search has its own icon, and once
you type, its own clear button instead of the browser's blue one."

![](t888-kit-v2/parts-list-phone-light.png) ![](t888-kit-v2/parts-search-phone-light.png) ![](t888-kit-v2/parts-search-phone-dark.png)

## 5. Split

Show: Split on a computer, then on a phone.
Say: "On a computer the list and the open record sit side by side; on a phone it is one at a time, with a way back."

![](t888-kit-v2/parts-split-desktop-light.png) ![](t888-kit-v2/parts-split-desktop-dark.png) ![](t888-kit-v2/parts-split-phone-light.png)
