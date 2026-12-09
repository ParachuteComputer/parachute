# Two shapes of Parachute's own records (T-643 Phase 1)

Parachute core 0.9.2 (schema 34) stores the platform's own records differently. Old shape: a tag
(`parachute-applet`, `applet`, `parachute-approval`, …) and the record's data nested under one key in `fields`
(`fields.applet`, `fields.approval`, …). Schema 34: a built-in type (`parachute/applet`, `parachute/approval`, …) and
the data flat in `fields`, with `slug` for the old `id`. The 15 built-in types and their old names are in
`src/vault/builtins.ts` (`BUILTINS`).

## One shape per vault, never sniffed

The app reads one shape per vault, chosen by what the vault's engine says: `GET <vault>/api/vault` answers
`{ …, schema_version: 34 }` on 0.9.2 and later (`src/vault/shape.ts`). A number 34 or above means the new shape;
absent or lower means the old. A vault on 34 is remembered on this device (`parachute.shapes.v1`) and asked again in
the background; a vault that can't be asked is read the old way this time and asked again after 30 s.

On a schema-34 vault the old shape is never honoured: a record tagged `parachute-applet` with a nested blob, planted
by anyone with a write key, is not an applet, not an approval, not a bundle. On an older vault a `parachute/applet`
is no applet. `marked(row, legacy)` and `typedFor(row, legacy)` (`src/vault/builtins.ts`) judge each row by its
vault's shape.

## Where the translation happens

The app's own code keeps reading the old shape. One boundary translates on a schema-34 vault: `recordsFetch` in
`src/vault/records.ts` (and the live subscribe in `src/vault/client.ts`):

- reads: a row's built-in type is turned back into the old tag and nested blob (`unshape`), marked `shape: "v34"`;
- queries: a platform name asked for as a tag is asked for as its type (`type=` / `exclude_type=`);
- writes: the old shape is reshaped (`reshape`); a whole-blob change clears keys the blob no longer holds (merge
  patch nulls) and names object keys in `replace_fields`, so nothing is deep-merged or left behind.

`reshape` and `unshape` are exact inverses for every built-in type (`src/vault/builtins.test.ts`). Make it mine
compares through `reshape` on both sides, types included (`src/applet/mine.ts`). A copied release stored on 34 is
read back through `unshape` (`src/applet/approvedStore.ts`).

## What survives (§8.3)

The same applet, approval, carried Allow and grant hash identically on either shape: approval `code` and `scope`
hashes, device grants, carried Allows, approved releases and Make it mine (`src/applet/survival34.test.ts`).

## Sealed applets and types (§6.1)

A sealed applet reads and writes no `parachute/*` record except its own `parachute/applet-settings`; the vaults
module (Vault) reads none of the trust types (approval, keys, allowed) and, of the built-in types, writes only
`parachute/view`. The checks are type checks on the row,
beside the old path checks (`src/applet/tiers.ts`, `src/applet/typeTiers.security.test.ts`).

## What the app assumes of Core

- `GET /api/vault` carries `schema_version: 34` (also in vault-info over MCP).
- `/api/records?type=a,b` matches any; `exclude_type=` excludes.
- `PATCH` `fields` is a JSON Merge Patch (RFC 7386): `null` removes; `replace_fields: [...]` replaces those keys whole.
- `/api/types` rows on 34 have no `kind`.
- Old `parachute-…` names in a query (the home-vault query signed at sign-in, `src/vault/parachute.ts` and
  `src-tauri/src/door.rs`) are still understood through 0.9.x.
- `parachute/allowed.subject` holds the carried subject object `{ hub, vault, record, applet }`, not a string.

## Subtract

Phase 4 (spec §8.1) flips the app's internal shape to schema 34 and retires `unshape` and the old-shape readers once
no vault the app reads is below 34.
