// Per-Look font chunk: Paper (Fable §4.1).
// Uses Parachute's three core carried faces (Fraunces, Literata, Instrument Sans), which are always loaded
// in the shell (`../fonts.css`, imported by `src/main.tsx`) and frames (`FONTS_CSS` in `../fonts.ts`) because safety
// surfaces use them too.
import type { LookFontChunk } from "../fonts";

export const chunk: LookFontChunk = {
  look: "paper",
  slots: [
    { family: "Fraunces", role: "display", license: "SIL OFL 1.1", status: "bundled" },
    { family: "Literata", role: "serif", license: "SIL OFL 1.1", status: "bundled" },
    { family: "Instrument Sans", role: "sans", license: "SIL OFL 1.1", status: "bundled" },
  ],
  css: "",
};

export default chunk;
