// The one way a carried face becomes CSS: an `@font-face` with the file as a `data:` URL (the only fonts a frame's
// content policy lets in, srcdoc.ts FRAME_CSP), for the letters the files hold. Shared by `../fonts.ts` (the core faces)
// and each Look's chunk, so neither imports the other's values.
import type { LookFontSlot } from "../fonts";

/** The letters the files hold (Latin, punctuation, € and ™): any other letter goes on down the stack. */
export const LATIN = "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD";

export const face = (family: string, src: string, weight: string, style: string) =>
  `@font-face{font-family:"${family}";src:url(${src}) format("woff2");font-weight:${weight};font-style:${style};font-display:swap;unicode-range:${LATIN};}`;

/** A family's notice, ahead of its faces: whose it is and its licence (public/licenses/<file>). */
export const notice = (family: string, copyright: string, file: string) =>
  `/* ${family}: ${copyright}. SIL Open Font License 1.1 (licenses/${file}). */`;

/** A Look's faces as one sheet: each family's once (Ink names Inter for two roles). */
export const chunkCss = (slots: readonly LookFontSlot[]): string => [...new Set(slots.map((s) => s.css ?? ""))].join("");
