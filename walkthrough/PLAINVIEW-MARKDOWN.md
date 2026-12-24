# Pages from Prism, read in Parachute

**What is judged:** whether a page another editor wrote reads whole here. Look at the callout and the wide table.

Pictures are in `walkthrough/plainview-markdown/`, from the real build on a throwaway hub. To make them again:

```sh
WALKTHROUGH_DIR=walkthrough/plainview-markdown WALK_PREFIX=after- PARACHUTE_CORE=<parachute-core> npx playwright test pagemarkdown --project=phone
```

1. **Before** (`before-plain-words-light.png`). *"On a phone, a table of words broke in the middle of names, and a
   callout from Prism showed as raw tags."*
2. **After** (`after-plain-words-light.png`, `after-plain-words-dark.png`). *"The table keeps its words whole and
   scrolls in its own frame. The callout is a box with its emoji. Unsafe code inside one is only text."*
3. **The Prism page** (`after-plain-callout-light.png`, `after-vault-callout-dark.png`). *"The same page Prism saved, in
   the plain view and in Vault: links, checkboxes, table and callout."*

Not here: the wikilink that swallows the next link is on the hub's own web page (`/vault/<name>/view/<id>`), which
`parachute-core` draws. This app always drew the two links apart.
