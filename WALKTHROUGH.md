# Wave 2: a capture is one tap from its note; Back after a link goes back (T-593)

**What is judged:** a line saved in Capture is one tap from its note, and sits at the top of Vault's notes. Following a
`[[link]]` in Vault and pressing Back returns to the note you came from, at the same place. Look at the line under
Capture's box after Save, the Sort button beside each capture, and the bar's Back after a link.

## Run it

```sh
PARACHUTE_CORE=<parachute-core binary> WALKTHROUGH_DIR=$PWD/walkthrough/t593-wave2 \
  npx playwright test --project=setup --project=phone e2e/continuity.spec.ts e2e/capture.spec.ts
```

(The test hub, at Pixel 7 size; each spec seeds its own notes and removes them.)

## Steps

1. **Saved, with Open** (`walkthrough/t593-wave2/01-saved-open.png`). "Write a line and Save. Under the box: Saved to
   Inbox, and Open."
2. **Straight to the note** (`02-capture-in-vault.png`). "Open goes to the note in Vault. Its first line is said once,
   not as a heading and again under it."
3. **Top of Vault's notes** (`03-vault-today.png`). "In Vault's notes it is first, under Today, marked Inbox. Inbox is
   no longer a folder to open."
4. **Sort, beside the row** (`04-sort.png`). "In Capture's list a tap opens the capture. Sort, beside it, moves it or
   gives it a type. More shows past twelve."
5. **A link to no note** (`05-unresolved.png`). "In a note, a link to a note that isn't there is dashed, and a tap says
   so." Then: "Follow a real link, press Back, and you are back in the first note where you were reading."
6. **Rename, and offline** (`06-rename.png`, `06-offline.png`). "Move or rename gives a note a new name. In Capture
   offline, it says so in plain words and keeps your words; back online, it saves them."
