// What the kit's CSS would read with :has() is marked as classes in the frame, for HTML the kit's parts didn't draw:
// <html> holding a .pa-page (no frame column), and on a WebView without :has() (the Daylight DC-1, jsdom here) a row
// with a mark and its list. Kept as the page changes, as :has() was.
import { describe, expect, it } from "vitest";
// @ts-expect-error jsdom ships no types; vitest's own environment uses it the same way
import { JSDOM } from "jsdom";
import { FRAME_KIT } from "./frameKit";

function frame(body = "") {
  const dom = new JSDOM(`<!doctype html><body>${body}</body>`, { runScripts: "outside-only" });
  const w = dom.window as unknown as Window & typeof globalThis & { eval(s: string): unknown };
  Object.defineProperty(w, "parent", { value: { postMessage: () => {} }, configurable: true });
  Object.assign(w, { TextEncoder, TextDecoder });
  w.eval(FRAME_KIT);
  return w.document;
}
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("the frame marks what :has() would read", () => {
  it("marks <html> while it holds a .pa-page drawn after load, and lets go when it's gone", async () => {
    const doc = frame();
    expect(doc.documentElement.classList.contains("pa-has-page")).toBe(false);
    doc.body.innerHTML = `<main class="pa-page"><p>hi</p></main>`;
    await settle();
    expect(doc.documentElement.classList.contains("pa-has-page")).toBe(true);
    doc.body.innerHTML = `<p>plain</p>`;
    await settle();
    expect(doc.documentElement.classList.contains("pa-has-page")).toBe(false);
  });

  it("gives a hand-written row with a mark, and its list, the marks' columns", async () => {
    const doc = frame(`<div class="pa-list"><ul><li><div class="pa-row"><span class="pa-row-title">Plain</span></div></li></ul></div>`);
    expect(doc.querySelector(".pa-row")!.classList.contains("pa-has-mark")).toBe(false);
    expect(doc.querySelector(".pa-list")!.classList.contains("pa-has-marks")).toBe(false);
    doc.querySelector("ul")!.insertAdjacentHTML("beforeend", `<li><div class="pa-row"><span class="pa-row-mark">✓</span><span class="pa-row-title">Milk</span></div></li>`);
    await settle();
    const rows = doc.querySelectorAll(".pa-row");
    expect(rows[0].classList.contains("pa-has-mark")).toBe(false);
    expect(rows[1].classList.contains("pa-has-mark")).toBe(true);
    expect(doc.querySelector(".pa-list")!.classList.contains("pa-has-marks")).toBe(true);
    // an applet's render that rewrites the row's class gets it back
    rows[1].className = "pa-row pa-strong";
    await settle();
    expect(rows[1].classList.contains("pa-has-mark")).toBe(true);
    // a mark that stops being one (its class rewritten, no node removed) lets go too
    const m = rows[1].querySelector(".pa-row-mark")!;
    m.className = "pa-row-done";
    await settle();
    expect(rows[1].classList.contains("pa-has-mark")).toBe(false);
    m.className = "pa-row-mark";
    await settle();
    expect(rows[1].classList.contains("pa-has-mark")).toBe(true);
    // the mark gone, its row and its list let go, as :has() would
    rows[1].querySelector(".pa-row-mark")!.remove();
    await settle();
    expect(rows[1].classList.contains("pa-has-mark")).toBe(false);
    expect(doc.querySelector(".pa-list")!.classList.contains("pa-has-marks")).toBe(false);
  });

  it("leaves a class the applet set itself, and settles on a row that is its own mark", async () => {
    const doc = frame(`<div class="pa-list pa-has-marks"><div class="pa-row pa-row-mark">✓</div></div>`);
    await settle();
    const row = doc.querySelector(".pa-row")!;
    expect(row.classList.contains("pa-has-mark")).toBe(true);
    row.remove();
    await settle();
    // the list's class was the applet's: it stays, marks or no marks
    expect(doc.querySelector(".pa-list")!.classList.contains("pa-has-marks")).toBe(true);
  });
});
