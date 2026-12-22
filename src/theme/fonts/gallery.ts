// Per-Look font chunk: Gallery (Fable §4.1), loaded only when Gallery is drawn or previewed (`loadLookFonts`).
// Bricolage Grotesque for display (Latin, weights 200–800 with its optical-size axis 12–96, Google Fonts v10), Figtree
// for the app's words (weights 300–900, v9) and Source Serif 4 for reading (shared with Ink). All SIL OFL 1.1
// (public/licenses/).
import bricolage from "./bricolage-grotesque.woff2?inline";
import figtree from "./figtree.woff2?inline";
import type { LookFontChunk } from "../fonts";
import { chunkCss, face, notice } from "./face";
import { SOURCE_SERIF_4 } from "./source-serif-4";

const BRICOLAGE = notice("Bricolage Grotesque", "Copyright 2022 The Bricolage Grotesque Project Authors", "BricolageGrotesque-OFL.txt")
  + face("Bricolage Grotesque", bricolage, "200 800", "normal");
const FIGTREE = notice("Figtree", "Copyright 2022 The Figtree Project Authors", "Figtree-OFL.txt") + face("Figtree", figtree, "300 900", "normal");

const slots: LookFontChunk["slots"] = [
  { family: "Bricolage Grotesque", role: "display", license: "SIL OFL 1.1", status: "bundled", css: BRICOLAGE },
  { family: "Figtree", role: "sans", license: "SIL OFL 1.1", status: "bundled", css: FIGTREE },
  { family: "Source Serif 4", role: "serif", license: "SIL OFL 1.1", status: "bundled", css: SOURCE_SERIF_4 },
];

export const chunk: LookFontChunk = { look: "gallery", slots, css: chunkCss(slots) };

export default chunk;
