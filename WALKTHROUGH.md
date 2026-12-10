# Applets keep working offline (T-679, Phase 0)

**What is judged:** what an allowed applet shows when its vault can't be reached. Look at the one quiet line at the top
of each screen and whether the applet's content is there. Every shot is the real web build in a phone-sized browser,
against a real local hub with every request to it cut off.

**Run it:** `PARACHUTE_CORE=<path to parachute-core 0.8.0> WALKTHROUGH_DIR=walkthrough npx playwright test e2e/auth.setup.ts e2e/offline.spec.ts --project=setup --project=phone`
(Journal is installed into the test vault, allowed, opened once online; then the hub is cut off.)

1. **Read before, offline now** — `walkthrough/t679-01-kept-reads.png`
   Journal opened again with the hub out of reach. The entry it read before is there, and one small line above the title
   says "Offline · as of 2:22 PM". Nothing else changes.
2. **Nothing read, still opens** — `walkthrough/t679-02-kept-release.png`
   This device kept no reads of Journal, only the version the person allowed. Before, this said "Parachute can't reach
   kitchen". Now that version opens, checked again on this device, with one line: "Offline: using the version you allowed
   on Dec 10".
3. **Running from the kept version** — `walkthrough/t679-03-kept-release-running.png`
   Journal runs. It says plainly it couldn't read the journal, because nothing was kept of it; the applet itself works.
4. **Back online** — `walkthrough/t679-04-back-online.png`
   The hub answers again: both lines are gone and the entry comes from the hub.

Not on screen, covered by tests: a Save tapped offline no longer stops earlier reads from showing; Capture files an
entry written at 23:50 offline on that day even when it goes after midnight; signing out of a vault clears Capture's and
Vault's drafts for it, and long recordings stay.
