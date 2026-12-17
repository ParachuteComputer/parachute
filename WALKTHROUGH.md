# Attach out of the box, and calmer offline (T-601 / T-679)

**What is judged:** that Capture, Vault's note and the editor each have an **Attach** button that puts a photo or file on
the note (kept in the outbox while offline); that Vault's Fields no longer show the raw `upload` record; that
Settings → Storage lets you keep a folder offline right where kept folders are explained; and that an offline reload
shows cached notes with a calm line, not a red error over the empty-vault welcome.

**Run it:** `PARACHUTE_CORE=<parachute-core 0.9> WALKTHROUGH_DIR=$PWD/walkthrough/t601 npx playwright test e2e/attachbutton.spec.ts`
(a throwaway hub on loopback; the screenshots below come from that run, phone size).

1. **Capture** (`walkthrough/t601/t601-01-capture-attach.png`). Type a line, tap Attach, pick a picture: it waits under
   the box with an × to drop it. Save. *"Capture has its own Attach now. Pick a photo, it waits under what you wrote, and
   one Save sends both."*
2. **Vault** (`t601-02-vault-attach.png`). Open the note: Attach sits beside Edit. *"In Vault, Attach is next to Edit. The
   pictures show on the note, and the upload's bookkeeping no longer shows as a field."*
3. **The editor** (`t601-03-editor-attach.png`). Attach under the words; the note's files list beneath. *"The editor
   attaches too. Offline, the file is kept and says Waiting to send."*
4. **Settings → Storage** (`t601-04-storage-keep.png`). Tick a folder to keep it offline; untick to let it go. *"Keeping a
   folder offline is now a tick, right where Storage explains it."*
5. **Offline reload** (no screenshot: shown in `src/frame/views/NotesHome.test.tsx`). Offline, the notes list shows what
   the device kept with "Offline · showing cached notes", never the red "Couldn't read" over the welcome.
   The outbox line counts what you made: two captures say "2 waiting to send".
