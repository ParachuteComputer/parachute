// Source Serif 4 (Adobe), the reading serif of Ink and Gallery: one module, so the build carries its files once for
// both Looks. Latin, weights 200–900, roman and italic (Google Fonts, v15).
import roman from "./source-serif-4.woff2?inline";
import italic from "./source-serif-4-italic.woff2?inline";
import { face, notice } from "./face";

export const SOURCE_SERIF_4 = notice("Source Serif 4", "Copyright 2014 The Source Serif 4 Project Authors", "SourceSerif4-OFL.txt")
  + face("Source Serif 4", roman, "200 900", "normal") + face("Source Serif 4", italic, "200 900", "italic");
