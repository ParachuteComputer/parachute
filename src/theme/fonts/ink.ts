// Per-Look font chunk: Ink (Fable §4.1), loaded only when Ink is drawn or previewed (`loadLookFonts`).
// Inter for display and the app's words (Latin, weights 100–900, Google Fonts v21), Source Serif 4 for reading and
// IBM Plex Mono for code (both shared with another Look). All SIL OFL 1.1 (public/licenses/).
import inter from "./inter.woff2?inline";
import type { LookFontChunk } from "../fonts";
import { chunkCss, face, notice } from "./face";
import { SOURCE_SERIF_4 } from "./source-serif-4";
import { IBM_PLEX_MONO } from "./ibm-plex-mono";

const INTER = notice("Inter", "Copyright 2020 The Inter Project Authors", "Inter-OFL.txt") + face("Inter", inter, "100 900", "normal");

const slots: LookFontChunk["slots"] = [
  { family: "Inter", role: "display", license: "SIL OFL 1.1", status: "bundled", css: INTER },
  { family: "Inter", role: "sans", license: "SIL OFL 1.1", status: "bundled", css: INTER },
  { family: "Source Serif 4", role: "serif", license: "SIL OFL 1.1", status: "bundled", css: SOURCE_SERIF_4 },
  { family: "IBM Plex Mono", role: "mono", license: "SIL OFL 1.1", status: "bundled", css: IBM_PLEX_MONO },
];

export const chunk: LookFontChunk = { look: "ink", slots, css: chunkCss(slots) };

export default chunk;
