# T-625: CSV, YAML and JSON records in Vault

What is judged: a `.csv`, `.yaml` or `.json` record reads as what it is, and a broken edit is never saved.

**Run it:** `npm run build`, then
`WALKTHROUGH_DIR=$PWD/walkthrough/t625-structured PARACHUTE_CORE=<parachute-core 0.8.0> npx playwright test e2e/structured.spec.ts --project=phone`.
The spec makes four records on the e2e hub (Expenses.csv, Greenhouse.yaml, Inventory.json, a broken Broken.json),
opens each in Vault and takes these shots. The shots are at phone width.

1. **The list** (`01-list-badges.png`). Each structured record has a small CSV, YAML or JSON label. Markdown notes have none.
   *"Data files say what they are, quietly. Notes look the same as before."*
2. **A CSV as a table** (`02-csv-table.png`). It shows "3 rows · 2 columns", and Cost is sorted as numbers. A quoted cell with a comma stays one cell, and `12" cedar stakes` reads as written.
   *"A spreadsheet export opens as a table. Tap a header to sort it."*
3. **Source** (`03-csv-source.png`). The file as it was written, with Copy beside it.
   *"The raw file is one tap away."*
4. **YAML** (`04-yaml.png`). Keys and values, with the list indented under its key.
   *"Config files read as their keys and values."*
5. **Broken JSON** (`05-json-broken.png`). A line names the problem, and the text is shown as it is.
   *"If a file doesn't parse, you see why and what's in it."*
6. **Editing** (`06-json-save-refused.png`). The edit box is plain monospace. Save is refused with the problem named, and the text you typed stays. Format tidies valid JSON, then Save writes it.
   *"You can't save broken data by accident."*
