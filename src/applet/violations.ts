// Which frame tried to leave (docs/design/EMBED.md, "A frame that tries to leave"). The shell's CSP stops a frame's
// navigation, and the violation event can't say which frame tried. A frame element that loads again after its first
// load is the one that navigated (checked in Chromium, the engine of Android's WebView). On a violation each frame
// waits a moment for that: the one that loaded again stops; if no single frame can be named (a webview that fires no
// second load), every frame stops, which is safe at the cost of the page.

export const NAME_WAIT_MS = 400;
// is the self-test probing now (selftest/run.tsx says so): its navigation probe's refusal is then its own, not a frame's
let probingNow = false;
export const setProbing = (on: boolean) => { probingNow = on; };
export const probing = () => probingNow;
const loads: { id: string; at: number }[] = [];
const now = () => (typeof performance === "undefined" ? Date.now() : performance.now());

/** A frame's element loaded again after its first load: it navigated. */
export function loadedAgain(id: string) { loads.push({ id, at: now() }); while (loads.length > 50) loads.shift(); }

type Who = "mine" | "other" | "unnamed";
/** Called by every frame on a frame-src violation: after a moment, whether it was this frame ("mine": stop it), another
 *  one ("other": carry on), or no one frame can be named, none or several having loaded again ("unnamed": every frame
 *  stops). The only place that names a frame: before the moment is over another may still load. */
export function judge(id: string, at = now()): Promise<Who> {
  return new Promise((res) => setTimeout(() => {
    const who = new Set(loads.filter((l) => l.at >= at - 1500).map((l) => l.id));
    res(who.size !== 1 ? "unnamed" : who.has(id) ? "mine" : "other");
  }, NAME_WAIT_MS));
}

// ── frames stopped for trying to leave, by which frame each is (its opening, its code), for this window's life: the screen
// that holds one takes it off the page while the self-test hasn't passed and draws it again once it has, and it is still
// the one that was stopped. Only the person opening it again forgets it ──
export type Stop = "named" | "unnamed";
const stops = new Map<string, Stop>();
const stopListeners = new Set<() => void>();
/** How this frame was stopped, or false. */
export const stoppedAs = (frame: string): Stop | false => stops.get(frame) ?? false;
/** Stop it. How it was stopped first stays. */
export const stopFrame = (frame: string, how: Stop) => { if (stops.has(frame)) return; stops.set(frame, how); stopListeners.forEach((f) => f()); };
// judged now, a moment after the refusal: opened again meanwhile, it isn't the one that was refused
type Judging = { frame: string; page?: string };
const judging = new Set<Judging>();
/** A judgement ends, judged or left before it was ("unnamed"): its page is held when no one frame could be named. False:
 *  it had ended already. */
function endJudging(j: Judging, who: Who): boolean {
  if (!judging.delete(j)) return false;
  if (who === "unnamed" && j.page) holdPage(j.page);
  return true;
}
/** Stop this frame unless another one navigated (`judge`, by its `id`), also when it has left the screen meanwhile. `page`:
 *  the page it is on, held (`holdPage`) when no one frame could be named. */
export async function stopIfIts(frame: string, id: string, page?: string): Promise<boolean> {
  const mine = { frame, page };
  judging.add(mine);
  const who = await judge(id);
  if (!endJudging(mine, who) || who === "other") return false;
  stopFrame(frame, who === "mine" ? "named" : "unnamed");
  return true;
}
/** Forget the stop of the frame named `under`, and of each named under it (`under|…`). One still being judged
 *  never will be, so no one frame is named, whichever have loaded again by now: leaving at once isn't a way out. */
export const forgetStops = (under: string) => {
  const its = (k: string) => k === under || k.startsWith(`${under}|`);
  for (const k of [...stops.keys()]) if (its(k)) stops.delete(k);
  for (const j of [...judging]) if (its(j.frame)) endJudging(j, "unnamed");
  stopListeners.forEach((f) => f());
};
export const subscribeStops = (cb: () => void) => { stopListeners.add(cb); return () => { stopListeners.delete(cb); }; };

// ── pages stopped when no one frame could be named: when they open again, what came from someone else's vaults waits ──
const heldPages = new Map<string, Set<string>>();
/** Every embed of this page from someone else's vault waits at Review until the person allows it again, also one allowed
 *  since an earlier stop. */
export const holdPage = (page: string) => { heldPages.set(page, new Set()); stopListeners.forEach((f) => f()); };
/** Is this embed waiting (the page was stopped and the person hasn't allowed it again since)? */
export const pageHeld = (page: string, name: string) => !!heldPages.get(page) && !heldPages.get(page)!.has(name);
/** The person allowed it again. */
export const releaseFromPage = (page: string, name: string) => { heldPages.get(page)?.add(name); stopListeners.forEach((f) => f()); };
