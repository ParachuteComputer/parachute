// Per-Look font chunk: Gallery (Fable §4.1).
// Plug-in slot awaiting Fable Decision #5 (~1 MB font bundle approval):
// once approved, import `bricolage-grotesque.woff2?inline`, `figtree.woff2?inline`, and `source-serif-4.woff2?inline`
// here and expose their `@font-face` rules via `css`, putting each SIL OFL 1.1 licence in `public/licenses/`.
// Until then, Gallery pairs rounded/humanist system stacks (`ui-rounded`, `ui-sans-serif`) with bundled Literata.
import type { LookFontChunk } from "../fonts";

export const chunk: LookFontChunk = {
  look: "gallery",
  slots: [
    { family: "Bricolage Grotesque", role: "display", license: "SIL OFL 1.1", status: "system-slot" },
    { family: "Figtree", role: "sans", license: "SIL OFL 1.1", status: "system-slot" },
    { family: "Source Serif 4", role: "serif", license: "SIL OFL 1.1", status: "system-slot" },
  ],
  css: "",
};

export default chunk;
