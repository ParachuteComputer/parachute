// Per-Look font chunk: Studio (Fable §4.1).
// Plug-in slot awaiting Fable Decision #5 (~1 MB font bundle approval):
// once approved, import `space-grotesk.woff2?inline`, `ibm-plex-sans.woff2?inline`, and `ibm-plex-mono.woff2?inline`
// here and expose their `@font-face` rules via `css`, putting each SIL OFL 1.1 licence in `public/licenses/`.
// Until then, Studio pairs bundled Instrument Sans with clean technical system stacks (`ui-sans-serif`, `ui-monospace`).
import type { LookFontChunk } from "../fonts";

export const chunk: LookFontChunk = {
  look: "studio",
  slots: [
    { family: "Space Grotesk", role: "display", license: "SIL OFL 1.1", status: "system-slot" },
    { family: "IBM Plex Sans", role: "sans", license: "SIL OFL 1.1", status: "system-slot" },
    { family: "IBM Plex Mono", role: "mono", license: "SIL OFL 1.1", status: "system-slot" },
  ],
  css: "",
};

export default chunk;
