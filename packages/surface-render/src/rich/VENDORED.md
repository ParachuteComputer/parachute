# rich-notes-kit, vendored

Kit commit: `fb610ab8e18eadef67f71dc19e1f412093c20967`

rich-notes-kit 0.4.0 (MIT, implements PATTERNS v0.3) draws a note richly:
recipes, minutes, session notes, chant charts, and for every note tasks, dated
logs, callouts, `<details>` and charts from number tables. It is framework-free
and loads nothing.

**Why vendored, not a dependency:** the kit is not on npm, and a publishable
package here may only depend on concrete semver (a `workspace:`/`link:`/git dep
leaks into the published manifest). Vendoring the kit's source keeps
surface-render self-contained: it builds, tests and publishes exactly as before,
with no new package to release first.

**Rules for this folder:**

- `kit/` and `vendor/` are the kit's `src/` (its `.js` files and the one type
  file, `index.d.ts`) and `vendor/markdown-it.mjs`, byte for byte; `../../rich-notes-kit.css` is its `src/kit.css`. Don't edit
  them here: change the kit, run its tests there, then
  `bun scripts/sync-rich-notes-kit.ts <kit checkout>` (`--check` to compare).
- `tsc` compiles them with `allowJs` (`checkJs` off); biome ignores them.
- Everything else in surface-render reaches the kit through `../kit-api.ts`,
  which re-exports the kit's own types (`Note`, `Doc`, `Host`, `Patch`,
  `Handle` as `RichNote`, `RichDoc`, …) and its `needsRich` rule.
- Licences: `THIRD_PARTY.md` at the package root.

**Local changes not yet in the kit** (carry them over at the next sync, or
upstream them first):

- `mount.js`: attachments' pictures say why they don't show (T-684, #391).
- `parse.js` + `mount.js` (T-601, 0.9.1): a note with no `# ` heading whose path
  is only an id (a ULID, a UUID, a long hex), or whose name is its first line,
  takes that short first line as its title, drawn once; a path that is only an
  id with no such line draws no title, never the id.
- `callout.js` + `callout.d.ts` (new), `parse.js`, `mount.js`: a callout another editor (Prism) keeps as one line of
  HTML is drawn as one, from plain nodes (`.sr-callout`, in `../../styles.css`); `MarkdownView` uses the same parser.
- `mount.js`: a wikilink inside a link is the link's words, not a second link.
