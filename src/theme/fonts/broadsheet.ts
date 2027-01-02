// Per-Look font chunk: Broadsheet (Fable §4.1), loaded only when Broadsheet is drawn or previewed (`loadLookFonts`).
// Instrument Serif for its big heads (Latin, 400 roman and italic, Google Fonts v5) and Newsreader for reading (weights
// 200–800, roman and italic, v26); its sans is the carried Instrument Sans (`../fonts.css` / `FONTS_CSS`). All SIL OFL 1.1
// (public/licenses/).
import instrumentSerif from "./instrument-serif.woff2?inline";
import instrumentSerifItalic from "./instrument-serif-italic.woff2?inline";
import newsreader from "./newsreader.woff2?inline";
import newsreaderItalic from "./newsreader-italic.woff2?inline";
import type { LookFontChunk } from "../fonts";
import { chunkCss, face, notice } from "./face";

const INSTRUMENT_SERIF = notice("Instrument Serif", "Copyright 2022 The Instrument Serif Project Authors", "InstrumentSerif-OFL.txt")
  + face("Instrument Serif", instrumentSerif, "400", "normal") + face("Instrument Serif", instrumentSerifItalic, "400", "italic");
const NEWSREADER = notice("Newsreader", "Copyright 2020 The Newsreader Project Authors", "Newsreader-OFL.txt")
  + face("Newsreader", newsreader, "200 800", "normal") + face("Newsreader", newsreaderItalic, "200 800", "italic");

const slots: LookFontChunk["slots"] = [
  { family: "Instrument Serif", role: "display", license: "SIL OFL 1.1", status: "bundled", css: INSTRUMENT_SERIF },
  { family: "Newsreader", role: "serif", license: "SIL OFL 1.1", status: "bundled", css: NEWSREADER },
  // carried in every document (FONTS_CSS): no faces of its own here
  { family: "Instrument Sans", role: "sans", license: "SIL OFL 1.1", status: "bundled" },
];

export const chunk: LookFontChunk = { look: "broadsheet", slots, css: chunkCss(slots) };

export default chunk;
