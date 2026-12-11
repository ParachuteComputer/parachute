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
new token), Send now. A timer runs only for backoff: 2 s doubling to 5 min with jitter, a 429's Retry-After.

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
| 403 | waits for sign-in (only read is held); an applet no longer allowed there → that item parked |
| 400, 413, 422 | that item parked with the hub's words; what waits on it held; the rest go on |
| 5xx | the item backs off; 8 tries over a day while others land, then parked |

## Applets

`vault.queue(record, { after })`, `vault.queued()`, `onQueued(cb)`, `useQueued()` (level 18). Judged against the card
now as `createRecord` / `updateRecord` are (`src/applet/modules/vault.ts`), and again when sent (`allowedNow`: the grant
still there with the same scope it had when queued, the path in its folders). The applet never names a new record's id. `getRecord(id)` answers its own unsent
create at once. `createRecord` is unchanged: it still waits for the hub.

## What the person sees

`src/shell/Outbox.tsx`. One quiet line above the bar while anything waits ("2 waiting to send", "1 needs you"); its
sheet, Waiting to send: Needs you (sign in, or save it as a file or discard it; an offline copy with both to open, what a vault refused: Save as plain note,
Save as file, Discard after a confirm), Waiting (Send now), Sent this week. Sign out of a vault, or of a whole Parachute, with
unsent work asks first: Send now, Save as files, Sign out and discard unsent. Leaving a shared vault says what is unsent
and offers Send now (in Settings); the Vault applet's Leave refuses until it is sent or discarded. A refused sign-in drops nothing.

## Subtract

Nothing old is replaced yet: `createRecord` stays as it is for applets that want the hub's answer. Slice 2 moves
Capture's own kept moment (`src/shell/saved.ts` drafts, PR #384) and the editor's kept words onto the outbox, and
removes those paths then.
