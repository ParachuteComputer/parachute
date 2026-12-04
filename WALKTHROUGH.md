# A calmer Allow card, applets that say when they stop, and `type` in queryRecords (T-476 gptsim)

**What is judged:** in a browser the Allow card leads with what the applet does and says the network truth quietly,
for a browser (not Android); an applet that fails shows why and what to do instead of a blank frame or "Reading…"
forever; `vault.queryRecords({ type: "book" })` works, inside the applet's folders only.

Run: the web build against the e2e hub, with screenshots
(`PARACHUTE_CORE=<parachute-core> WALKTHROUGH_DIR=$PWD/walkthrough/stops npx playwright test e2e/stops.spec.ts --project=phone`).
Phone shots, 412 px.

1. `walkthrough/stops/01-allow-card.png`: the Allow card in a browser. "The card says what the applet reads. The
   line about the internet is still there, but quiet, and it says browser, because that's where you are."
2. `walkthrough/stops/02-refused-call.png`: an applet whose vault read was refused, with a note at its foot.
   "When something the applet asks for is refused, you see it: what went wrong in plain words, and to tell the AI.
   Before, this applet said Reading… forever."
3. `walkthrough/stops/03-stopped.png`: an applet that crashed after it drew. "If an applet crashes, it says it
   stopped, and why. Before, the frame went blank."
4. `walkthrough/stops/04-by-type.png`: a list by type. "An AI can ask for records of one type, as it does over MCP.
   You only get records from the folders the card allowed."
