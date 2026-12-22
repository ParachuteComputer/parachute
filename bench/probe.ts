// What the bench puts first in the frame (before the kit and the applet), to see what the person would: whether it
// drew, what went wrong (errors, a rejected promise, the kit's "This applet stopped", the frame's content policy
// refusing something), and how it lays out (sideways overflow, a part pinned to the foot that stops short of it).
// Once it has settled it also reads the rubric's three checks off what the frame draws: each text's contrast with what
// is behind it, each control's hit box (on a touch screen), and the animations still running (judged in a still look).
// It reads styles and boxes only and sends back short snippets of what it measured: a render test, not a recorder.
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
  /** Whether the frame's pointer is coarse (a touch screen): where the 44px rule is judged. */
  coarse: boolean;
  /** Each visible text against what is behind it: how many were measured, and the ones under WCAG's ratio (the first
   *  LISTED of `total`). */
  contrast: { checked: number; total: number; failing: LowContrast[] };
  /** Each control's hit box (its box, its positioned ::before/::after, its labels): the ones under 44px either way. */
  targets: { checked: number; total: number; small: SmallTarget[] };
  /** Animations and transitions running when it settled, with a duration above 0. */
  animations: { total: number; running: Running[] };
};

/** A text under its contrast ratio: `need` is 4.5, or 3 for large text (24px, or 18.66px bold). `fg`, `bg`: hex. */
export type LowContrast = { text: string; ratio: number; need: number; fg: string; bg: string; at: string };
export type SmallTarget = { at: string; name: string; width: number; height: number };
export type Running = { name: string; at: string; duration: number; iterations: number | null };
/** How many of each the probe lists (the totals count them all). */
export const LISTED = 20;
/** The hit box a control needs on a touch screen (px, each way). */
export const TARGET_PX = 44;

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
      pinnedGap: gap, textLength: body ? (body.innerText || "").trim().length : 0, media: body ? body.querySelectorAll("img, svg, canvas, video").length : 0,
      coarse: matchMedia("(pointer: coarse)").matches,
      // the rubric's checks read every text and control: once it has settled (and again when asked), not on every change
      contrast: settled && body ? contrastOf(body) : { checked: 0, total: 0, failing: [] },
      targets: settled && body ? targetsOf(body) : { checked: 0, total: 0, small: [] },
      animations: settled ? animationsOf() : { total: 0, running: [] } };
  }
  // what an element is, for a report line: its tag and first class (no text, no ids)
  function nameOf(el) { var c = typeof el.className === "string" ? el.className.trim().split(/\s+/)[0] : ""; return el.tagName.toLowerCase() + (c ? "." + c : ""); }
  function snippet(s) { s = String(s || "").replace(/\s+/g, " ").trim(); return s.length > 30 ? s.slice(0, 29) + "…" : s; }
  // any CSS colour as sRGB [r, g, b, alpha 0–1]: rgb() read directly, anything else (oklab(), color(), a color-mix())
  // painted on a 1px canvas and read back
  var paint = null, colours = new Map();
  function rgba(s) {
    if (colours.has(s)) return colours.get(s);
    var c = null, m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,\/]\s*([\d.]+)(%?))?\s*\)$/.exec(s);
    if (m) c = [+m[1], +m[2], +m[3], m[4] == null ? 1 : m[5] ? m[4] / 100 : +m[4]];
    else if (s === "transparent") c = [0, 0, 0, 0];
    else if (s && CSS.supports("color", s)) try {
      if (!paint) { var cv = document.createElement("canvas"); cv.width = cv.height = 1; paint = cv.getContext("2d", { willReadFrequently: true }); }
      // a string the canvas refuses (an unresolved var(), light-dark()) leaves the sentinel: not a colour it can tell
      paint.clearRect(0, 0, 1, 1); paint.fillStyle = "#010203"; paint.fillStyle = s;
      if (paint.fillStyle !== "#010203") { paint.fillRect(0, 0, 1, 1); var d = paint.getImageData(0, 0, 1, 1).data; c = [d[0], d[1], d[2], d[3] / 255]; }
    } catch (x) { c = null; }
    colours.set(s, c);
    return c;
  }
  function over(f, b) { var a = f[3]; return [f[0] * a + b[0] * (1 - a), f[1] * a + b[1] * (1 - a), f[2] * a + b[2] * (1 - a), 1]; }
  function lum(c) { var v = [c[0], c[1], c[2]].map(function (x) { x /= 255; return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; }
  function hex(c) {
    var h = c.slice(0, 3).map(function (x) { var s = Math.round(x).toString(16); return s.length < 2 ? "0" + s : s; });
    return "#" + (h.every(function (p) { return p[0] === p[1]; }) ? h.map(function (p) { return p[0]; }).join("") : h.join(""));
  }
  // the colour behind an element's text and the opacity its text is drawn at: its own background and its ancestors',
  // composited down to the first opaque one (the page's --bg when none is: the frame is transparent over the app's
  // screen). null when it can't be told simply: an image or gradient behind it, a blend mode or filter, a faded
  // layer that has a background of its own, or something on the way still animating (a fade-in caught halfway).
  var behind = new Map();
  // an element's own animation still running (one that has finished and holds its end, fill: both, doesn't count)
  function moving(e) {
    var list = e.getAnimations ? e.getAnimations() : [];
    for (var i = 0; i < list.length; i++) if (list[i].playState === "running") return true;
    return false;
  }
  function backdropOf(el) {
    if (behind.has(el)) return behind.get(el);
    var layers = [], fade = 1, out = null, e = el, base = null;
    for (; e && e.nodeType === 1; e = e.parentElement) {
      var cs = getComputedStyle(e), c = rgba(cs.backgroundColor), o = +cs.opacity;
      if (cs.backgroundImage !== "none" || cs.mixBlendMode !== "normal" || cs.filter !== "none" || !c || moving(e)) { behind.set(el, null); return null; }
      // an inset shadow that fills the box paints over its background (the kit's current table row does so)
      var fill = cs.boxShadow.indexOf("inset") >= 0 ? filledBy(cs.boxShadow, e) : null;
      if (fill === false) { behind.set(el, null); return null; }
      if (fill && fill[3] > 0) {
        if (fill[3] < 1 && c[3] > 0) { behind.set(el, null); return null; }
        c = fill;
      }
      if (c[3] > 0) {
        if (o < 1) { behind.set(el, null); return null; }
        if (c[3] >= 1) { base = c; break; }
        layers.push(c);
      } else fade *= o;
    }
    if (!base) { base = rgba(getComputedStyle(document.documentElement).getPropertyValue("--bg").trim()) || [255, 255, 255, 1]; if (base[3] < 1) base = over(base, [255, 255, 255, 1]); }
    for (var i = layers.length - 1; i >= 0; i--) base = over(layers[i], base);
    out = { bg: base, fade: fade };
    behind.set(el, out);
    return out;
  }
  // the colour an inset box-shadow fills its box with (its spread reaches the middle), null when none does, false when
  // one can't be read
  function filledBy(shadow, e) {
    var parts = shadow.split(/,(?![^(]*\))/), half = Math.min(e.offsetWidth, e.offsetHeight) / 2;
    for (var i = 0; i < parts.length; i++) {
      if (parts[i].indexOf("inset") < 0) continue;
      var m = /^\s*(\w+\([^)]*\)|#\w+|\w+)\s+(-?[\d.]+)px\s+(-?[\d.]+)px\s+([\d.]+)px\s+(-?[\d.]+)px\s+inset\s*$/.exec(parts[i]);
      if (!m) return false;
      if (+m[5] >= half) return rgba(m[1]) || false;
    }
    return null;
  }
  // hidden from sight or from everyone: aria-hidden, inert, clipped away (the visually-hidden pattern)
  function unseen(el) {
    for (var e = el; e && e.nodeType === 1; e = e.parentElement) {
      if (e.getAttribute("aria-hidden") === "true" || e.hasAttribute("inert")) return true;
      var cs = getComputedStyle(e);
      if (cs.visibility !== "visible" && e === el) return true;
      if (cs.clip !== "auto" && (cs.position === "absolute" || cs.position === "fixed")) return true;
      if (/inset\(\s*50%/.test(cs.clipPath)) return true;
      if (cs.overflow !== "visible" && (e.offsetWidth <= 1 || e.offsetHeight <= 1) && cs.display !== "contents") return true;
    }
    return false;
  }
  var OFF = "button:disabled, input:disabled, select:disabled, textarea:disabled, fieldset:disabled, optgroup:disabled, option:disabled, [aria-disabled=true]";
  function contrastOf(body) {
    behind = new Map();
    var walk = document.createTreeWalker(body, NodeFilter.SHOW_TEXT), n, checked = 0, total = 0, failing = [], seen = new Map(), lines = {};
    while ((n = walk.nextNode()) && checked < 3000) {
      if (!/\S/.test(n.nodeValue)) continue;
      var el = n.parentElement;
      if (!el || seen.has(el)) continue;
      seen.set(el, 1);
      if (el.closest("svg, script, style, noscript, template, select, option, textarea") || el.closest(OFF)) continue;
      var r = document.createRange(); r.selectNodeContents(n);
      var box = r.getBoundingClientRect();
      if (box.width < 2 || box.height < 2 || unseen(el)) continue;
      var cs = getComputedStyle(el), fill = cs.webkitTextFillColor || cs.color;
      var fg = rgba(fill), back = backdropOf(el);
      if (!fg || !back || back.fade === 0 || cs.backgroundClip === "text") continue;
      fg = fg.slice(); fg[3] *= back.fade;
      if (fg[3] === 0) continue;
      checked++;
      var shown = over(fg, back.bg), a = lum(shown), b = lum(back.bg), ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      var size = parseFloat(cs.fontSize), large = size >= 24 || (size >= 18.66 && +cs.fontWeight >= 700), need = large ? 3 : 4.5;
      if (ratio >= need) continue;
      var item = { text: snippet(n.nodeValue), ratio: Math.floor(ratio * 10) / 10, need: need, fg: hex(shown), bg: hex(back.bg), at: nameOf(el) };
      var key = item.text + item.fg + item.bg;
      if (lines[key]) continue;
      lines[key] = 1; total++;
      if (failing.length < ${LISTED}) failing.push(item);
    }
    return { checked: checked, total: total, failing: failing };
  }
  // a control's hit box: its own box, joined with what else takes its taps: a ::before or ::after it positions over
  // itself (the kit's 44px hit extension on a coarse pointer) and its labels. A visually hidden input is reached
  // through its labels alone. Inline links in a run of text are exempt (WCAG 2.5.8), as are disabled controls.
  var CONTROLS = "button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=switch], [role=radio], [role=checkbox], [role=tab]";
  function join(box, r) {
    if (r.width <= 0 || r.height <= 0) return box;
    if (!box) return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    return { left: Math.min(box.left, r.left), top: Math.min(box.top, r.top), right: Math.max(box.right, r.right), bottom: Math.max(box.bottom, r.bottom) };
  }
  function hitBoxOf(el) {
    var box = null, own = el.getBoundingClientRect(), cs = getComputedStyle(el);
    var hidden = unseen(el) || +cs.opacity === 0;
    if (!hidden) {
      box = join(box, own);
      ["::before", "::after"].forEach(function (p) {
        var ps = getComputedStyle(el, p);
        if (ps.content === "none" || ps.content === "normal" || ps.display === "none" || ps.pointerEvents === "none" || ps.position !== "absolute") return;
        var w = parseFloat(ps.width), h = parseFloat(ps.height), l = parseFloat(ps.left), t = parseFloat(ps.top);
        if (isNaN(w) || isNaN(h) || isNaN(l) || isNaN(t)) return;
        // placed in its containing block's padding box: the control itself when positioned, else the nearest positioned
        // (or transformed) parent, as a card's whole-card button is (the kit's .pa-card-hit)
        var cb = el, o = cs;
        while (cb && o.position === "static" && o.transform === "none") { cb = cb.parentElement; o = cb ? getComputedStyle(cb) : null; }
        var at = cb ? cb.getBoundingClientRect() : document.documentElement.getBoundingClientRect();
        var x = at.left + (cb ? cb.clientLeft : 0) + l, y = at.top + (cb ? cb.clientTop : 0) + t;
        box = join(box, { left: x, top: y, right: x + w, bottom: y + h, width: w, height: h });
      });
    }
    var labels = el.labels || [];
    for (var i = 0; i < labels.length; i++) if (!unseen(labels[i])) box = join(box, labels[i].getBoundingClientRect());
    return box;
  }
  function targetsOf(body) {
    var all = body.querySelectorAll(CONTROLS), checked = 0, total = 0, small = [];
    for (var i = 0; i < all.length && i < 3000; i++) {
      var el = all[i];
      if (el.matches(OFF) || !el.getClientRects().length || getComputedStyle(el).visibility !== "visible" || el.closest("[aria-hidden=true], [inert]")) continue;
      if (el.tagName === "A" && getComputedStyle(el).display === "inline" && el.parentElement && (el.parentElement.textContent || "").trim().length > (el.textContent || "").trim().length) continue;
      var box = hitBoxOf(el);
      if (!box) continue;
      checked++;
      var w = Math.round(box.right - box.left), h = Math.round(box.bottom - box.top);
      if (w >= ${TARGET_PX} && h >= ${TARGET_PX}) continue;
      total++;
      if (small.length < ${LISTED}) small.push({ at: nameOf(el), name: snippet(el.getAttribute("aria-label") || el.innerText || el.value || el.getAttribute("placeholder") || el.getAttribute("title") || ""), width: w, height: h });
    }
    return { checked: checked, total: total, small: small };
  }
  // what is moving now: running animations and transitions with a duration (a still look's are all 0ms)
  function animationsOf() {
    var list = document.getAnimations ? document.getAnimations() : [], total = 0, running = [];
    for (var i = 0; i < list.length; i++) {
      var a = list[i], t = a.effect && a.effect.getComputedTiming ? a.effect.getComputedTiming() : null;
      if (a.playState !== "running" || !t || !(+t.duration > 0)) continue;
      total++;
      var target = a.effect.target;
      if (running.length < ${LISTED}) running.push({ name: a.animationName || a.transitionProperty || a.id || "an animation", at: target && target.tagName ? nameOf(target) : "",
        duration: Math.round(+t.duration), iterations: t.iterations === Infinity ? null : t.iterations });
    }
    return { total: total, running: running };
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
