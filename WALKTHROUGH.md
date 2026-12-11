# Folders kept on this device: applets that read offline (T-679, Phase 2 slice 1)

**What is judged:** an applet asking to keep a folder offline, that folder answering while the hub can't be reached,
and the person's control over it. Look at the card's "Keeps … on this device" line, the applet's search answered with
the hub cut off, the toggle in Settings → Applets, and Settings → Storage. Every shot is the real web build in a
phone-sized browser, against a real local hub (core 0.8.0), with the hub cut off by the test and the read cache
deleted, so only the kept folder can answer.

**Run it:** `PARACHUTE_CORE=<path to parachute-core> WALKTHROUGH_DIR=walkthrough npx playwright test e2e/keptfolders.spec.ts --project=phone`

1. **The card says it** — `walkthrough/t679-30-card-keeps.png`
   An applet that declares `offline.keep` for its books folder. Its card says, in a row of its own, that it keeps
   that folder on this device, with its files.
2. **Offline, it still finds things** — `walkthrough/t679-31-offline-search.png`
   The hub is cut off and the earlier read copies are gone. A search for "herbert mind-killer" still finds Dune, from
   the folder kept here. A note queued offline shows in the list at once.
3. **The person's switch** — `walkthrough/t679-32-applet-toggle.png`
   Settings → Applets lists the folder under the applet, with its size and item count. Turned off, it stays off: the
   applet can't turn it back on by itself.
4. **What it takes** — `walkthrough/t679-33-storage.png`
   Settings → Storage: per vault, how much is kept against its limit (200 MB on the web, 1 GB in the app, changeable),
   each folder with items, size, when synced and any file skipped, and Remove from this device.
