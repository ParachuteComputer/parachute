# surface-render, copied into this repo

From `ParachuteComputer/parachute-surface`, `packages/surface-render` at `next` 4600e80 (2026-11-14): version 0.3.1
plus the unreleased rich notes (`./rich`, rich-notes-kit 0.4, #247–#250). Copied so that this app's note view and the
applets' `Note` part draw rich notes now, from one copy (AUDIT.md, section 3).

- `src/`, `styles.css`, `rich-notes-kit.css`, `LICENSE`, `THIRD_PARTY.md` and `package.json` are as they were, except
  for two type casts in `src/markdown/remark-wikilinks.ts` (marked `parachute:`) so it type-checks against this
  repo's mdast types, and one change of behaviour there (marked `parachute (T-476)`): a link with no alias reads as
  its note's name, not its folders. `src/markdown/MarkdownView.tsx` adds one rehype step (marked `parachute (T-593)`):
  each top-level block, list item and table row carries `data-line`, its source line, as rich-notes-kit's view already does. `src/markdown/remark-html-callouts.ts` is this repo's: a callout kept as HTML (Prism's) is drawn, not shown as tags
  (`.sr-callout` in `styles.css`). In `remark-wikilinks.ts` a wikilink inside a link is the link's words. Its own tests stayed upstream (`src/__tests__`). The two sheets are wrapped in the app's
  `parachute.parts` cascade layer (src/kit/base.css), and `rich-notes-kit.css` draws its focus ring in the app's accent
  (both marked `Parachute:`).
- The app imports it by its published name, `@openparachute/surface-render`, which `vite.config.ts` and
  `tsconfig.json` point here.
- Licences: surface-render is AGPL-3.0 (`LICENSE`), as this app is. rich-notes-kit and its markdown-it are MIT
  (`THIRD_PARTY.md`).
- Changes from here on are made in this repo. If parachute-surface releases a newer renderer, compare it with this copy
  before taking it.
