// IBM Plex Mono, the code face of Ink and Studio: one module, so the build carries its files once for both Looks.
// IBM's own Latin-1 files, unchanged (@ibm/plex-mono 2.5.0, fonts/split/woff2): "Plex" is a Reserved Font Name, so
// we ship IBM's subset rather than make our own. Regular (400) and SemiBold (600, also drawn for bold).
import regular from "./ibm-plex-mono-400.woff2?inline";
import semibold from "./ibm-plex-mono-600.woff2?inline";
import { face, notice } from "./face";

export const IBM_PLEX_MONO = notice("IBM Plex Mono", `Copyright © 2017 IBM Corp. with Reserved Font Name "Plex"`, "IBMPlexMono-OFL.txt")
  + face("IBM Plex Mono", regular, "400", "normal") + face("IBM Plex Mono", semibold, "600", "normal");
