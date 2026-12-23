# Links out on a record (T-1527)

What's judged: a record's links out of the vault now show under **Links to**. The safe ones open; the rest are plain words.

## Run it

```sh
PARACHUTE_CORE=<parachute-core next ≥ f854b8b>/packages/cli/bin/parachute-core E2E_PORT=4391 \
  npx playwright test e2e/externallinks.spec.ts --project=phone
```

The spec makes `Notes/Analytical Engine reading` on a real hub with core's own `links.add`
(`https:`, `mailto:`, `matrix:`, `mid:`), adds a legacy `file:` link to the hub's answer (core no longer writes one;
an older core may still send it), opens the note in Vault and takes both screenshots. All data is made up.

## Steps

1. **The record.** Open the note in Vault and scroll to **Links to**.
   *"Links out of the vault used to vanish from a record. Now each one shows, with its label and what it means."*
   ![normal](t1527-01-external-links.png)
2. **What opens.** "Reading group thread", "Menabrea's paper" and the email address are underlined links.
   *"A web page, an email address and a Matrix thread open. The Matrix one opens its matrix.to page, never a raw matrix: link."*
3. **What doesn't.** "Ada's email about it" (`mid:`) and `file:///Users/ada/notes.txt` are plain text.
   *"Anything else, like an email reference or an old file link, is shown as words. Tapping it does nothing."*
4. **Greyscale.** The same screen in monochrome.
   *"Links are underlined, so they stand apart without colour."*
   ![greyscale](t1527-02-external-links-greyscale.png)
