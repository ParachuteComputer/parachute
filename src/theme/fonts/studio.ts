// Per-Look font chunk: Studio (Fable §4.1), loaded only when Studio is drawn or previewed (`loadLookFonts`).
// Space Grotesk for display (Latin, weights 300–700, Google Fonts v22), IBM Plex Sans for the app's words and IBM Plex
// Mono for code (shared with Ink). Plex Sans is IBM's own Latin-1 files, unchanged (@ibm/plex-sans 2.0.0,
// fonts/split/woff2; "Plex" is a Reserved Font Name): Regular, Medium and SemiBold. All SIL OFL 1.1 (public/licenses/).
import spaceGrotesk from "./space-grotesk.woff2?inline";
import plexSans400 from "./ibm-plex-sans-400.woff2?inline";
import plexSans500 from "./ibm-plex-sans-500.woff2?inline";
import plexSans600 from "./ibm-plex-sans-600.woff2?inline";
import type { LookFontChunk } from "../fonts";
import { chunkCss, face, notice } from "./face";
import { IBM_PLEX_MONO } from "./ibm-plex-mono";

const SPACE_GROTESK = notice("Space Grotesk", "Copyright 2020 The Space Grotesk Project Authors", "SpaceGrotesk-OFL.txt")
  + face("Space Grotesk", spaceGrotesk, "300 700", "normal");
const IBM_PLEX_SANS = notice("IBM Plex Sans", `Copyright © 2017 IBM Corp. with Reserved Font Name "Plex"`, "IBMPlexSans-OFL.txt")
  + face("IBM Plex Sans", plexSans400, "400", "normal") + face("IBM Plex Sans", plexSans500, "500", "normal") + face("IBM Plex Sans", plexSans600, "600", "normal");

const slots: LookFontChunk["slots"] = [
  { family: "Space Grotesk", role: "display", license: "SIL OFL 1.1", status: "bundled", css: SPACE_GROTESK },
  { family: "IBM Plex Sans", role: "sans", license: "SIL OFL 1.1", status: "bundled", css: IBM_PLEX_SANS },
  { family: "IBM Plex Mono", role: "mono", license: "SIL OFL 1.1", status: "bundled", css: IBM_PLEX_MONO },
];

export const chunk: LookFontChunk = { look: "studio", slots, css: chunkCss(slots) };

export default chunk;
