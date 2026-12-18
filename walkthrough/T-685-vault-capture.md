# T-685 PR 3: Vault and Capture on Kit v2

What's being judged: Capture's composer and Vault's notes and reading screens, in Light, Dark and Daylight, on a phone
(390×844) and a computer (1280×800). Compare each `before-*` (on `next` at b7ef0cd8) with its `after-*` in
`walkthrough/t685-vault-capture/`.

## Run it

```sh
npm ci
node scripts/walkthrough-t685-pr3.mjs after walkthrough/t685-vault-capture
```

It builds the bench, opens the real Capture and Vault applets on its sample vault, and screenshots 22 cells. Each
cell is checked for page errors and horizontal overflow. The results are in `after-report.json`: 0 errors and no
overflow in every cell, before and after.

## Steps

1. **Capture, phone** (`capture-phone-light`, `capture-phone-daylight`). The composer is one raised card. Inbox is a
   pill at its head, and Say it, Long rec, Attach and Save sit on one row. Dates are out of the titles: a row reads
   "Call the plumber", with "Dec 12" beside it.
2. **Capture modes** (`capture-mode-picker-phone-light`). Folders read in plain words ("Journal (by day)", not
   `{year}/{month}-{day}`). A tag that is a type in the vault shows as that type, as #432 sends it.
3. **Capture, computer** (`capture-desktop-dark`). The composer and the captured list sit side by side.
4. **Vault, computer** (`vault-desktop-dark`). Each row has an icon for its type, and the open note is marked with a
   vermilion bar. The buttons above the list carry icons (Types and tables uses `table`), the sidebar toggle is
   `panel-left`, and Plain text is `code`. The title shows once, and its fields fold into "Fields, history, sharing";
   links sit at the note's foot.
5. **Vault, a note on a phone** (`vault-note-phone-light`, `vault-note-phone-daylight`). Plain text, Attach and Edit
   sit in one bar. Daylight keeps 2px borders in black on white.
6. **A type's table** (`vault-table-desktop-light`). Filter, Group (`layers`) and List/Table (`list`/`table`) have
   icons.
