# Your setup, and groups on the bar (T-734, Phase 1)

**What is judged:** that a group takes one spot on a phone's bar and opens in two taps; that Settings → You leads
with where your setup is kept; and that Daylight and a desk's width each get the plain form. Look at: the bar's
Kitchen spot, the panel above it, the top of Settings → You, and the sidebar's Kitchen heading.

**Run it:** `PARACHUTE_CORE=<parachute-core> SHOTS=walkthrough/t734 npx playwright test e2e/auth.setup.ts
e2e/setupgroups.spec.ts --project=phone`. It starts a throwaway hub and the web build. The test writes a setup with
Vault, a Kitchen group (Recipe box, Cook mode) and Post on the bar, then saves the screens below.

1. **A group is one spot** (`walkthrough/t734/01-group-on-the-bar.png`). Show: the phone bar: Vault, Kitchen, Post,
   Applets, Settings.
   Say: "Recipe box and Cook mode are grouped as Kitchen. On a phone they take one spot on the bar."
2. **Two taps to any member** (`walkthrough/t734/02-group-panel-open.png`). Show: the panel just above the bar, two
   big tiles.
   Say: "A tap opens Kitchen above the bar. A second tap opens the applet. Tap outside, Back or Escape closes it. To
   change a group, hold it: Rename, Move, Ungroup. Hold any place for Group with…."
3. **Your setup leads Settings → You** (`walkthrough/t734/03-settings-your-setup.png`). Show: "Stored in kitchen ·
   Change", the line under it, then the bar editor with the Kitchen group and its members.
   Say: "Your setup is a note in your main vault, and Settings says which vault that is. Change picks another. Below
   that, the same group changes as on the bar, with arrows."
4. **Look and applet settings, and where the note is** (`walkthrough/t734/03b-settings-look-and-applet-settings.png`).
   Show: the Look links, Applet settings, and "This setup is the note Parachute/Bundles/start in kitchen".
   Say: "The app writes that note by itself, in plain words you or your AI can read and change. Nothing in it runs
   code. Applets write their settings notes the first time too."
5. **Daylight and a desk** (`walkthrough/t734/04-daylight-panel.png`, `walkthrough/t734/05-desktop-sidebar.png`). Show:
   the panel as a plain black frame; then the sidebar with Kitchen as an open heading.
   Say: "On the Daylight the panel is a black frame with no shadow and no motion. At a desk's width there is room, so
   groups are open headings and each applet is one click."

The note's path says Bundles here because the test hub's core doesn't declare the new `parachute/setup` type yet; the
app falls back to the older name there, and writes `Parachute/Setups/start` once core does.
