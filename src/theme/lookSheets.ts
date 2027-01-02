// Each bundled Look's own faces in the shell's document: one stylesheet per Look from the app's own origin
// (`fonts/<look>.css`, its faces inside it: fonts.css says why), linked when the Look is drawn or shown in Settings →
// Look. Paper has none: its faces are the three the app always carries (`fonts.css`, src/main.tsx). Sealed frames get the
// same faces by another way (fonts.ts `loadLookFonts`).
//
// The link is made here, not by `import("./fonts/<look>.css")`: Vite marks an imported sheet as loaded before it
// arrives and never asks again for one that failed, which would leave the Look without its faces until a reload.
import { postToServiceWorker } from "../services/swRegister";
import type { PaletteName } from "./derive";
import broadsheet from "./fonts/broadsheet.css?url";
import gallery from "./fonts/gallery.css?url";
import ink from "./fonts/ink.css?url";
import studio from "./fonts/studio.css?url";

const SHEETS: Partial<Record<PaletteName, string>> = { ink, studio, gallery, broadsheet };

/** Link the Look's sheet, once. One that fails to load is taken out again, so the next call asks for it anew. */
export function linkLookSheet(look: PaletteName): void {
  const href = SHEETS[look];
  if (!href || document.querySelector(`link[data-look-sheet="${look}"]`)) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = href;
  link.dataset.lookSheet = look;
  link.addEventListener("error", () => link.remove());
  // a sheet that loaded before the service worker took the page misses both of its caches: hand it over once loaded
  link.addEventListener("load", () => warmSheet(href));
  document.head.appendChild(link);
}

function warmSheet(href: string): void {
  try {
    const u = new URL(href, location.href);
    if (u.origin !== location.origin || !u.pathname.startsWith("/assets/")) return;
    void navigator.serviceWorker?.ready
      .then((reg) => postToServiceWorker(reg, { type: "WARM_ASSETS", urls: [`${u.pathname}${u.search}`] }))
      .catch(() => {});
  } catch { /* no worker here: nothing to warm */ }
}
