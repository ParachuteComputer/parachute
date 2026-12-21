// The frame's runtime: built once to a script string (the `virtual:frame-kit` Vite plugin). It carries React,
// react-router and the frame's parts ("@parachute/frame", lib.ts), and mounts the frame's code: a module whose default
// export is the frame. That code is the built-in default-frame.tsx or a record in the home vault, transpiled by the
// shell; the loader (src/shell/frameDoc.ts) runs it with only these imports and calls `mount`. It reaches the shell
// only through bridge.ts.
import React, { StrictMode, type ComponentType } from "react";
import * as ReactDOM from "react-dom";
import * as ReactDOMClient from "react-dom/client";
import * as JSXRuntime from "react/jsx-runtime";
import * as ReactRouter from "react-router";
import "@openparachute/surface-render/styles.css";
import "@openparachute/surface-render/rich-notes-kit.css";
import "../styles.css";
import FrameRouter from "./FrameRouter";
import * as lib from "./lib";
import { on } from "./bridge";

// the look changed (the person's theme record, or light/dark): every token is a CSS variable on <html>
on("theme", (t) => {
  const s = document.documentElement.style;
  for (const [k, v] of Object.entries(t ?? {})) if (/^[a-z][a-z-]*$/.test(k) && k !== "scheme" && k !== "density" && k !== "motion" && k !== "look" && k !== "corners" && k !== "daylight" && k !== "hour" && typeof v === "string") s.setProperty(`--${k}`, v);
  if (t?.scheme === "light" || t?.scheme === "dark") s.setProperty("color-scheme", t.scheme);
  // still: nothing moves (theme.ts MOTION_CSS reads this mark)
  if (t?.motion === "flowing" || t?.motion === "still") document.documentElement.dataset.motion = t.motion;
  if (typeof t?.look === "string" && /^[a-z]{1,20}$/.test(t.look)) document.documentElement.dataset.look = t.look;
  if (typeof t?.corners === "string" && /^[a-z]{1,20}$/.test(t.corners)) document.documentElement.dataset.corners = t.corners;
  if (t?.daylight === "true" || t?.daylight === "false") document.documentElement.dataset.daylight = t.daylight;
});

// the person's stylesheet (checked by the shell and in its own layer, theme/sheet.ts): kept, previewed, or gone. Its
// element is kit/frameCss.ts SHEET_ID (not imported: that module carries the kit's sheets and faces)
on("sheet", (css) => {
  let el = document.getElementById("pa-sheet");
  if (!el) { el = document.createElement("style"); el.id = "pa-sheet"; document.head.appendChild(el); }
  const text = typeof css === "string" ? css : "";
  if (el.textContent !== text) el.textContent = text;
});

// the Look's own faces beyond those the document was made with (shell/FrameHost.tsx `sendFonts`): another Look's, or
// its chunk just loaded; "" when they are the document's again
// its own element, kept here (an element of the frame's own with the id is never written), ahead of every style in the
// head: a face the frame's code defines under the same name still wins, as it does over the document's own
let lookFonts: HTMLStyleElement | null = null;
on("fonts", (css) => {
  if (!lookFonts) { lookFonts = document.createElement("style"); lookFonts.id = "pa-look-fonts"; }
  if (!lookFonts.isConnected) document.head.insertBefore(lookFonts, document.head.querySelector("style"));
  const text = typeof css === "string" ? css : "";
  if (lookFonts.textContent !== text) lookFonts.textContent = text;
});

function mount(Frame: ComponentType) {
  ReactDOMClient.createRoot(document.getElementById("root")!).render(<StrictMode><FrameRouter><Frame /></FrameRouter></StrictMode>);
}

(window as unknown as { __ParachuteFrame: unknown }).__ParachuteFrame = Object.freeze({
  modules: Object.freeze({ react: React, "react-dom": ReactDOM, "react-dom/client": ReactDOMClient, "react/jsx-runtime": JSXRuntime, "react-router": ReactRouter, "@parachute/frame": lib }),
  mount,
});
