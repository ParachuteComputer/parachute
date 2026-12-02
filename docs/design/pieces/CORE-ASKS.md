# What Pieces needs from the shell (T-562)

Each is worked around in `applets/pieces.tsx` today; none was built into the shell for this slice.

## 1. A record added in a folder two types claim gets both types

`opens` claims `piece` and `artifact`, both in `Pieces/` (an artifact lives under its piece, `Pieces/<piece>/…`). The
shell gives a record the applet adds there every type it opens over that path (`src/applet/opens.ts` `tagsFor`, used in
`src/applet/modules/vault.ts` `create`), whatever types the call names. So a new piece is tagged `piece` and
`artifact`, and so is a new response.

- **Stub:** right after creating, the applet takes the other type off (`onlyType`: one `updateRecord` with
  `tags: { remove }`, or `types` when the vault holds it as a type), and tells pieces from artifacts by place (one level
  under `Pieces/` is a piece), not by tag. For a moment the record carries both, and a watcher may see that.
- **Smallest change:** when a create names types or tags, all from the folder's claimed set, give exactly those; with
  none named, keep today's rule (every claimed type).

## 2. A link opens the piece, not a place on it

The message links the piece's hub address (`link.to`); opening it hands the applet `onOpen({ note })`. There is no way
to open it at a round (`#round-2`), so the reader lands at the top of the page.

- **Stub:** none needed for slice 1 (the newest round is open, older ones folded).
- **Smallest change:** carry a link's fragment through to `onOpen` (`{ note, at: "round-2" }`).
