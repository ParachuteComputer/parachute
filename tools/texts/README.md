# texts: a text you practise into a Parachute vault

T-557 (its design note left the repo with Library and Languages in T-582; see git history). One JSON file and its recordings become one record,
`Texts/<title>` (type `practice-text`), for Library and Languages.

```sh
python3 -I load_text.py TEXT.json --vault library --token-file F [--hub URL] [--title NAME] [--dry] [--force]
python3 -I load_text.py TEXT.json --print        # the record as it would be written; touches no vault
python3 -I test_load_text.py                     # its tests
```

- **TEXT.json**: `title`, `language` (`sa`, `hi`, `awa`, `he`), `script`, `dir`, `tradition`, `source_refs`,
  `recording: {file, by}` (optional, the whole text), `verses: [{ref, recording?, book?: {path, verse}, lines: [{text
  or deva, translit or iast, start, end, words: [{form, text or deva, gloss, lemma, lemma_gloss, root, case, parts,
  also}]}]}]`, `renderings: {plain: [one per verse], <name>: {source: "https://…"}}` (a source becomes a link on the
  text's page). `e2e/fixtures/texts/` has two: the food prayer and the Shema.
- **Recordings** are read beside the JSON and attached; each is uploaded once (by its SHA-256). Over 1 MB is refused:
  an applet can't play it.
- **Again**: nothing changes (`unchanged`). A changed JSON updates the record, unless the record was edited since the
  loader wrote it: then it is left, and said (`--force` writes over it). Library's own fields (sitting with a verse)
  never count as an edit and are never written.
- **--token-file**: a key with write on the vault, in a 0600 file (never the key itself). It defines the types
  `practice-text` and `reflection` when the vault lacks them, as the Library pack does.
- Writes through core 0.9's record door (`/api/records`).
