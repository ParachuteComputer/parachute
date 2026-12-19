// Per-Look font chunk: Broadsheet (Fable §4.1).
// Plug-in slot awaiting Fable Decision #5 (~1 MB font bundle approval):
// once approved, import `instrument-serif.woff2?inline` and `newsreader.woff2?inline`
// here and expose their `@font-face` rules via `css`, putting each SIL OFL 1.1 licence in `public/licenses/`.
// Until then, Broadsheet pairs bundled Fraunces, Literata, and Instrument Sans with editorial serif system stacks.
import type { LookFontChunk } from "../fonts";

export const chunk: LookFontChunk = {
  look: "broadsheet",
  slots: [
    { family: "Instrument Serif", role: "display", license: "SIL OFL 1.1", status: "system-slot" },
    { family: "Newsreader", role: "serif", license: "SIL OFL 1.1", status: "system-slot" },
    { family: "Instrument Sans", role: "sans", license: "SIL OFL 1.1", status: "bundled" },
  ],
  css: "",
};

export default chunk;
