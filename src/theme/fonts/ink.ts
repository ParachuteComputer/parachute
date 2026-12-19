// Per-Look font chunk: Ink (Fable §4.1).
// Plug-in slot awaiting Fable Decision #5 (~1 MB font bundle approval):
// once approved, import `inter.woff2?inline`, `source-serif-4.woff2?inline`, and `ibm-plex-mono.woff2?inline`
// here and expose their `@font-face` rules via `css`, putting each SIL OFL 1.1 licence in `public/licenses/`.
// Until then, Ink pairs clean curated system stacks (`ui-sans-serif`, `ui-monospace`) with bundled Literata.
import type { LookFontChunk } from "../fonts";

export const chunk: LookFontChunk = {
  look: "ink",
  slots: [
    { family: "Inter", role: "display", license: "SIL OFL 1.1", status: "system-slot" },
    { family: "Inter", role: "sans", license: "SIL OFL 1.1", status: "system-slot" },
    { family: "Source Serif 4", role: "serif", license: "SIL OFL 1.1", status: "system-slot" },
    { family: "IBM Plex Mono", role: "mono", license: "SIL OFL 1.1", status: "system-slot" },
  ],
  css: "",
};

export default chunk;
