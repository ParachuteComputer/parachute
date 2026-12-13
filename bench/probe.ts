// What the bench puts first in the frame (before the kit and the applet), to see what the person would: whether it
// drew, what went wrong (errors, a rejected promise, the kit's "This applet stopped", the frame's content policy
// refusing something), and how it lays out (sideways overflow, a part pinned to the foot that stops short of it).
// It reports to the bench page with postMessage, marked `__bench`: at once on an error or a refusal (a frame may navigate
// away a moment later), and once the frame has been still for a moment and again after each later change. It runs in the applet's own realm, so a hostile applet could lie to it: the bench is a render
// test, not a security boundary (the seal is the frame's sandbox and content policy, which the bench runs as the app does).

/** How long the frame must go without a change in what it draws to count as settled. */
export const SETTLE_MS = 400;
/** How long after it drew the bench waits for that at most: an applet that never stops changing (a clock) is measured then. */
export const SETTLE_MAX_MS = 8000;
/** How long the bench waits for an applet that draws nothing at all: past the kit's own 20 seconds (code.ts). */
export const NEVER_MS = 22_000;

export type ProbeReport = {
  mounted: boolean;
  settled: boolean;
  failure: string | null;
  errors: string[];
  cspViolations: string[];
  consoleErrors: string[];
  scrollWidth: number;
  clientWidth: number;
  bodyHeight: number;
  viewportHeight: number;
  /** The most a bar pinned to the frame's foot (position: fixed, bottom set, wider than half the frame, in its lower half)
   *  stops above it, in px; 0 when none. A narrow floating button is not a bar. */
  pinnedGap: number;
  textLength: number;
  media: number;
};

export const PROBE_JS = String.raw`(function () {
  var errors = [], csp = [], logs = [], start = Date.now(), last = Date.now(), timer = 0, settled = false;
  var cut = function (s) { s = String(s); return s.length > 300 ? s.slice(0, 299) + "…" : s; };
  addEventListener("error", function (e) {
    var t = e.target;
    if (t && t !== window && t.tagName) errors.push("couldn't load " + t.tagName.toLowerCase() + " " + cut(t.src || t.href || ""));
    else errors.push(cut((e.error && e.error.message) || e.message || "error"));
    report(); changed();
  }, true);
  addEventListener("unhandledrejection", function (e) { var r = e.reason; errors.push("unhandled rejection: " + cut(r && r.message ? r.message : r)); report(); changed(); });
  document.addEventListener("securitypolicyviolation", function (e) { csp.push(cut((e.effectiveDirective || e.violatedDirective) + " " + (e.blockedURI || ""))); report(); changed(); });
  var ce = console.error;
  console.error = function () { try { logs.push(cut(Array.prototype.map.call(arguments, String).join(" "))); } catch (x) {} return ce.apply(console, arguments); };
  function measure() {
    var de = document.documentElement, body = document.body, root = document.getElementById("root");
    var fail = document.querySelector(".parachute-error, .parachute-update");
    var gap = 0, h = innerHeight;
    if (body) {
      var all = body.getElementsByTagName("*");
      for (var i = 0; i < all.length && i < 5000; i++) {
        var el = all[i], cs = getComputedStyle(el);
        if (cs.position !== "fixed" || cs.bottom === "auto" || cs.display === "none" || cs.visibility === "hidden") continue;
        var r = el.getBoundingClientRect();
        if (r.height > 0 && r.width > innerWidth / 2 && r.top > h / 2) gap = Math.max(gap, Math.round(h - r.bottom));
      }
    }
    return { mounted: !!(root ? root.firstChild : body && body.firstElementChild), settled: settled, failure: fail ? cut((fail.innerText || fail.textContent || "").trim()) : null,
      errors: errors.slice(0, 50), cspViolations: csp.slice(0, 50), consoleErrors: logs.slice(0, 50),
      scrollWidth: de.scrollWidth, clientWidth: de.clientWidth, bodyHeight: Math.max(de.scrollHeight, body ? body.scrollHeight : 0), viewportHeight: h,
      pinnedGap: gap, textLength: body ? (body.innerText || "").trim().length : 0, media: body ? body.querySelectorAll("img, svg, canvas, video").length : 0 };
  }
  function report() { try { parent.postMessage({ __bench: 1, report: measure() }, "*"); } catch (x) {} }
  function changed() {
    last = Date.now();
    if (timer) return;
    timer = setTimeout(function tick() {
      timer = 0;
      // settled: still for a moment once it drew, or still changing long after it drew; one that never draws is judged
      // once the kit's own start limit has passed (code.ts: "still starting after 20 seconds")
      var root = document.getElementById("root"), drew = !!(root ? root.firstChild : document.body && document.body.firstElementChild);
      var since = Date.now() - start, quiet = Date.now() - last >= ${SETTLE_MS};
      if (!(drew && (quiet || since >= ${SETTLE_MAX_MS})) && since < ${NEVER_MS}) { timer = setTimeout(tick, ${SETTLE_MS}); return; }
      settled = true;
      report();
    }, ${SETTLE_MS});
  }
  addEventListener("message", function (e) { if (e.source === parent && e.data && e.data.__bench === "measure") report(); });
  new MutationObserver(changed).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  addEventListener("resize", changed);
  changed();
})();`;
