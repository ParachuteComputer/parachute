# Changes: named Put back buttons, and a run counted whole across pages (T-709)

**What is judged:** that an AI's burst of changes larger than one page is counted whole without a tap, never claims
"all" before it is, and puts every record back; and that a change's Put back names its record. Look at: the run's
button, the line under it, and the button on an opened change.

**Run it:** `PARACHUTE_CORE=<parachute-core> WALKTHROUGH_DIR=walkthrough/t709 npx playwright test e2e/auth.setup.ts
e2e/changes.spec.ts --project=setup --project=signs-in --no-deps -g "sign in on the hub|26 changes"`. It starts a throwaway hub and
the web build; an AI key changes 26 records over MCP before Changes opens. (The test saves the screens as
`c-01-reading-the-rest.png`, `c-02-put-all-26.png` and `c-03-named-put-back.png`; renamed here.)

1. **One page read: "Put back these 20"** (`walkthrough/t709/01-reading-on.png`). Show: the AI's run with 20 changes,
   its button, and "Reading on to the end of this run…".
   Say: "Changes reads 20 records at a time. This AI changed 26. It used to say 'Put all 20 back', which was wrong. Now
   it says 'these 20' and reads on by itself."
2. **Whole: "Put all 26 back"** (`walkthrough/t709/02-put-all-26.png`). Show: 26 changes, "Put all 26 back", no line
   under it.
   Say: "About ten seconds later the run is whole. No tap on Older changes. Put all 26 back puts back all 26."
3. **A change names its record** (`walkthrough/t709/03-named-put-back.png`). Show: Bed 3 opened, its button "Put back
   “Bed 3”".
   Say: "Each change's button names its record, so two side by side never read alike. A long title is cut short on the
   button and read whole by a screen reader."

A run longer than about a hundred records (five pages) stops there, keeps "Put back these 100", and says "More of this
run may be in older changes."
