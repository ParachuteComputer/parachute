# The outbox: writes kept on this device until the vault is reached (T-679 Phase 1)

What a person writes while their vault can't be reached is kept on the device and sent when it can be: once, in order,
and never lost. Phase 0 (PR #384) made reads work offline; this is the writing half's foundation. Capture, long voice
recordings and the note editor move onto it next (Slice 2).

## An item

`src/vault/outbox/types.ts`. One write, kept whole:

| | |
|---|---|
| `id` | a ULID made on the device; for a create, the record's own id (core #254 takes it) |
| `vault` | `{ origin, name, key, account }`: it goes only there, and only under that account (the token's `sub`) |
| `subject` | the applet (its subject, name, and the folders its grant gave it then) or the shell |
| `kind` | `create`, `change`, `attach` (`follow-up` reserved) |
| `madeAt` | when it was written, UTC; a create's `created_at` |
| `record`, `after` | the record it makes or changes; items it waits on |
| `payload` | path, body, types, tags, fields; a change's base (`updatedAt`, `bodyRev`) |
| `blobs` | files staged beside it (25 MB in a browser, 200 MB on a device) |
| `state` | `waiting`, `sending`, `needs-sign-in`, `conflict`, `rejected`, `done` |
| `refused` | `needs-sign-in` for this item alone (a 403): it doesn't hold its vault. `read-only`: the sign-in may not write; `this-one`: something else, in the hub's words |
| `tries`, `last`, `nextAttemptAt`, `doneAt` | how it went, in plain words |

## The store

`src/vault/outbox/store.ts`. On a device, one JSON file per item (`src-tauri/src/outbox.rs`), written whole, synced and
renamed like the saved state; an item is answered only once it is on disk. In a browser, IndexedDB with strict
durability, `navigator.storage.persist()`, a BroadcastChannel so tabs see each other's writes, and a Web Lock so one tab
sends (on a device, a lock in the app). An applet's change to its own unsent create is laid on it only while nothing
is sending; otherwise it is queued on its own, behind the create, so `vault.queue` never waits on a send. Done items stay a week (the Sent list); nothing unsent is ever dropped but by the person.

## The sender

`src/vault/outbox/flusher.ts`, started with the app (`startOutbox`, `src/shell/App.tsx`). It wakes on events: an item
queued, `online`, the app shown again, any hub answering (`onHubAnswered`, `src/vault/client.ts`), a sign-in renewed (a
new token), Send now. A timer runs only for backoff: 2 s doubling to 5 min with jitter, a 429's or 503's Retry-After.

One item at a time per vault, oldest first; an item waits for its `after` and for earlier items on its record.
Consecutive unsent changes to one record fold into one (the latest body on the earliest base). Each answer:

| What happened | What it does |
|---|---|
| create: no answer came, or the app stopped mid-send | reads the id first: there → done; on a hub before #254, reads the path and compares the body |
| create: 409 `id_conflict` | reads the id: there → done; 404 → a fresh ULID (what was queued on that record follows) |
| create: 409 for the path | the name gets ` HH-MM` (then a number), the same id |
| change: moved since read, body as it was | laid on the new version |
| change: body moved too | the person's version saved beside it, `<name> (offline copy MM-DD HH-MM)`, `offline_copy_of` naming the original; theirs untouched; the item is a `conflict` |
| change: body already landed (or among its versions) | done |
| change: record gone (404) | saved as `<name> (recovered MM-DD HH-MM)` in its folder |
| 401 | one refresh; refused again → the vault's items wait for sign-in (kept) |
| 403 | that item alone waits for sign-in (`needs-sign-in`, `refused`), in the hub's words; what waits on it held; the rest go on. The sender's client never renews the sign-in on a 403 (`senderClientFor`, `src/vault/client.ts`): the new token would send it again. Sent again only when the sign-in is renewed (once for each new token) or the person taps Try again (offered where this device may write). A sign-in that only reads now gets one 403 for each write. An applet no longer allowed there → that item parked |
| 400, 413, 422 | that item parked with the hub's words; what waits on it held; the rest go on |
| 502, 503, 530 (the hub can't answer for now) | the vault waits as a whole, as for no answer (a 503's Retry-After kept where the answer carries it); any answer from its hub sends again at once; when the wait ends, items that didn't find it down go first; down again for the same item after its hub answered other calls since (or another item landed) → that item backs off alone (at least a 503's Retry-After), as any other 5xx, until it lands or the vault waits as a whole again |
| any other 5xx | the item backs off; 8 tries over a day while others land, then parked |
| attach: no answer came | each file's storage paths are kept on the item before it goes on the record, and each file once it is there: the record's files are read first, so none goes on twice; one in storage but not on the record goes on as it is, its bytes not sent again |

## Applets

`vault.queue(record, { after })`, `vault.queued()`, `onQueued(cb)`, `useQueued()` (level 18). Judged against the card
now as `createRecord` / `updateRecord` are (`src/applet/modules/vault.ts`), and again when sent (`allowedNow`: the grant
still there with the same scope it had when queued, the path in its folders). The applet never names a new record's id. `getRecord(id)` answers its own unsent
create at once. `createRecord` is unchanged: it still waits for the hub.

Slice 2 (T-679 Phase 1B): `vault.queue(record, { madeAt })` files a create by when it was written; `vault.queueAttach`
stages a file beside its item and `vault.queueAttachRecording` names one of the device's long recordings, each `after`
the create it goes onto (the sender sends a recording part by part, `hub.attachRecording`, through the recorder's own
send). `vaults.queue` / `queued` / `onQueued` / `openCompare` do the same for an applet with the `vaults` word: its
items say `vaults: true`, are judged by `canVaultsWrite` when sent (a change or attach behind such a create goes the
same way), and a type that publishes is refused when queued (offline, from the kept copy of the vault's types). A change
with no base (written on the device's own create) is laid on the version that create made.

## What the person sees

`src/shell/Outbox.tsx`. One quiet line above the bar (above any other line there) while anything waits ("2 waiting to send", "1 needs you"), counting
what the person made (`userWaiting`): a file or a change waiting on its note's own create is folded into it, two changes to
one note count once, and the app's own bookkeeping (follow-ups, `Parachute/` settings) isn't counted or listed; its
sheet, Waiting to send: Needs you (sign in, or save it as a file or discard it; one the vault refused alone: Try again too; an offline copy with both to open, what a vault refused: Save as plain note,
Save as file, Discard after a confirm), Waiting (Send now), Sent this week. Sign out of a vault, or of a whole Parachute, with
unsent work, or an unsaved draft of it (the editor's, Capture's, or Vault's kept in another vault: `src/vault/drafts.ts`),
asks first, naming each: Send now, Save as files, Sign out anyway, Cancel. Signing out clears every draft of the vault
on the device, wherever it was kept (T-700 PR 0D). Leaving a shared vault waits until what you wrote
there is sent or discarded (Settings offers Send now; the Vault applet's Leave says why). A refused sign-in drops nothing.

Slice 2: Capture's own Waiting list (one row a capture, its sound folded in) and its recordings' "Waiting to send";
removing a recording asks first while its send waits. The app's editor keeps unsaved words on the device until saved
or discarded (Back and a reload keep them), queues a save it can't make, and goes back to the note; a note with an
offline copy says so ("Your offline edit was saved as a copy, because this note changed meanwhile. Compare") in the
editor and in Vault, and Needs you links to Compare: both versions, what differs line by line (`src/vault/diff.ts`),
Keep mine (your words onto the note, the copy removed), Use theirs (the copy removed), Keep both.

## Subtract

`createRecord` stays as it is for applets that want the hub's answer. Slice 2 removed Capture's single held Save
(`saving`, PR #384, retried on `online`) for the outbox: any number of captures wait, each filed by its own moment.
The editor's tab-only draft (sessionStorage) stays only for the way back from the hub's write ask; the kept draft is
in localStorage, cleared on save, discard or signing out of the vault. Not yet on the outbox: the frame's plain note
view shows no offline-copy notice (Needs you does).
