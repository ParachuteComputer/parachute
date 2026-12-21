// The kit's styles for a sealed frame: the base (plain HTML in the theme, base.css) and the parts (parts.css), in their
// cascade layers, so an applet's own CSS, in no layer, wins over both (docs/THEME.md "The order of styles"). Every
// applet's frame gets them, HTML or TSX, and so does an embed; the React kits carry no second copy (vite.config.ts).
import BASE_CSS from "./base.css?inline";
import PARTS_CSS from "./parts.css?inline";
import { fontsFor } from "../theme/fonts";

/** The order of the layers, written first in every frame (the first statement to name a layer fixes its place): the
 *  guard, the base, the parts (the note renderer's sheet first in it), the app's own screens, then the person's
 *  stylesheet (`parachute.theme`, theme/sheet.ts), so it wins over the kit and the frame's screens. An applet's CSS is in
 *  none: it wins over every layer, the theme's too, but where the theme says `!important`. The guard is first, so its
 *  `!important` wins over every other: it holds still to still (GUARD_CSS). */
export const LAYERS = "@layer parachute.guard, parachute.base, parachute.parts, parachute.app, parachute.theme;";

// Still means still (docs/DESIGN-RULES.md), for stylesheets as well as the tokens: under the four asks that zero the
// times (theme.ts MOTION_CSS: reduce motion, an e-paper screen, a still theme, Daylight) no animation or transition
// runs, none is scroll-driven and no scroll is smooth, whatever a theme's sheet or an applet's own CSS says (a plain
// inline `style` animation too: the guard's `!important` wins over it; an inline `!important` doesn't lose). A script's own motion (`element.animate`, a
// requestAnimationFrame loop) is the applet's, held by `still()` and its card; the bench's still check catches it.
const STILL_RULES = "animation-duration:0s!important;animation-delay:0s!important;transition-duration:0s!important;transition-delay:0s!important;animation-timeline:auto!important;scroll-behavior:auto!important;";
const everything = (root: string) => [root, `${root} *`, `${root}::before`, `${root}::after`, `${root} *::before`, `${root} *::after`].join(",");
/** The guard layer: one thing, still. In every frame, with the layers' order (`frameHead`, shell/frameDoc.ts). */
export const GUARD_CSS = `@layer parachute.guard{@media (prefers-reduced-motion: reduce),(update: slow){${everything(":root")}{${STILL_RULES}}}`
  + `${everything(':root[data-motion="still"]')}{${STILL_RULES}}${everything(':root[data-daylight="true"]')}{${STILL_RULES}}}`;

/** The element a frame's stylesheet goes in (set again on each `sheet` event: frame/entry.tsx, applet/kits/frameKit.ts). */
export const SHEET_ID = "pa-sheet";
/** The person's stylesheet as a frame's `<style>`: already checked and wrapped (theme/sheet.ts); a `</` is spaced all the
 *  same, so nothing can close the element. */
export const sheetStyle = (sheetCss: string) => `<style id="${SHEET_ID}">${sheetCss.replace(/<\//g, "< /")}</style>`;

/** An applet's frame is a page: what it draws sits in the kit's column, as a `Page`'s content does (the same width and
 *  margins), unless it draws a `Page` itself. The column is the body's margin, nothing else: it takes the place of the
 *  browser's own 8px, so an applet that sets its body's margin (a reset to 0, a centred column of its own, a full-height
 *  or full-bleed layout) lays out exactly as it would in any page, and one that sets nothing gets the kit's page. An
 *  embed's frame is not a page (it is sized to what it draws, inside someone's page), nor is a page with embeds. */
// The column is there only once the frame holds what it is for, and never under a `Page`: before a TSX applet's first
// render the body is empty (its #root too, marked `pa-empty-root` by code.ts; a Page marks `<html>` `pa-has-page` in
// screen.tsx, and frameKit.ts marks raw HTML `.pa-page`), so the switch to a Page moves nothing already on the screen,
// without relying on `:has()` (dropped by Chromium <105 / Daylight DC-1).
const COLUMN = ":where(html:not(.pa-has-page):not(.pa-empty-root)) > :where(body)";
const FRAME_PAGE = `@layer parachute.base{${COLUMN}{margin:calc(var(--pad) * .5) max(var(--pad), calc((100% - max(var(--measure, 760px), 20em)) / 2 + var(--pad))) calc(var(--pad) * 4);}}`;

/** An embed's body shows the page it sits in through it, as it always did. */
const EMBED_PAGE = "@layer parachute.base{:where(body){background:transparent;}}";

/** The kit's sheets as one string (ours: never holds `<`). */
export const KIT_CSS = `${LAYERS}${BASE_CSS}${PARTS_CSS}`;

/** What goes in a frame's head after the kits' scripts: the layers' order first, the guard, the faces, the look's tokens
 *  as they are now (`tokensCss`, theme.ts cssOf: its values are held to the theme's grammar; a `<` is dropped all the
 *  same), then the kit's sheets. The faces are only those the tokens name (a look in system fonts carries none), and
 *  `fonts: false` leaves out their files (an embed's frame: it draws in the sized local fonts, so a page of embeds doesn't
 *  carry 310 KB or more of faces in each: the carried ones, and a Look's own). `sheet`: the person's stylesheet (theme/store.ts `sheetCssNow`), for an applet's own
 *  screen only: an embed, an applet's section in Settings and the self-test's frames get none (no element at all). */
export const frameHead = (tokensCss: string, { page = true, fonts = true, sheet }: { page?: boolean; fonts?: boolean; sheet?: string } = {}) =>
  `<style>${LAYERS}${GUARD_CSS}${fontsFor(tokensCss, { files: fonts })}${tokensCss.replace(/</g, "")}</style><style>${KIT_CSS}${page ? FRAME_PAGE : EMBED_PAGE}</style>${sheet === undefined ? "" : sheetStyle(sheet)}`;
