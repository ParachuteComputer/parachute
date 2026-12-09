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
the background. A vault that can't be asked is read the old way this time and asked again after 30 s, but a write of
Parachute's own records is not sent until the engine says (`vault_shape_unknown`). A vault believed older is asked
again before each write of Parachute's own records, and when a read meets a record of a built-in type, so a hub that
moves to 34 while the app runs is read and written in the new shape from then on. The engine is asked at most
once per 30 s per vault, so a write in the first 30 s after a move can still go out in the old shape.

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

`reshape` and `unshape` are inverses for the fields each built-in type declares (`src/vault/builtins.test.ts`).
Three §4.3 names differ from the old blob's: settings' `notNew` and `hiddenVaults` are `not_new` and `hidden_vaults`
(its deprecated `bar`, `start` and `app` are not carried), and a carried Allow's `subject` object is one string,
`<hub>|<vault>|<record>|<applet>`. A top-level field a type doesn't declare is ignored, as the spec says (§2.5). Make it mine
compares through `reshape` on both sides, types included (`src/applet/mine.ts`). A copied release stored on 34 is
read back through `unshape` (`src/applet/approvedStore.ts`).

## What survives (§8.3)

The same applet, approval, carried Allow and grant hash identically on either shape: approval `code` and `scope`
hashes, device grants, carried Allows, approved releases and Make it mine (`src/applet/survival34.test.ts`).

## Sealed applets and types (§6.1)

A sealed applet reads and writes no `parachute/*` record except its own `parachute/applet-settings`; the vaults
module (Vault) reads none of the trust types (approval, keys, allowed) and, of the built-in types, writes only
`parachute/view`, in `Parachute/Views/`; it puts back no deleted built-in. The checks are type checks on the row,
beside the old path checks (`src/applet/tiers.ts`, `src/applet/typeTiers.security.test.ts`).

## What the app assumes of Core

Checked against a real hub on core `a5058d8c` (#247), fresh and on vaults made by 0.9.0-pre.2 and opened by it
(T-643 integration; CI runs both, `.github/workflows/ci.yml`):

- `GET /api/vault` carries `schema_version: 34` (also in vault-info over MCP); a 0.9 vault answers 34 once the newer
  engine has opened it.
- `/api/records?type=a,b` matches any; `exclude_type=` excludes.
- `PATCH` `fields` is a JSON Merge Patch (RFC 7386): `null` removes; `replace_fields: [...]` replaces those keys whole.
- `/api/types` rows on 34 have no `kind`, and list only the vault's own types (no built-ins). A type's fields are
  defined with `PUT /api/types/<name>`; `PUT /api/tags/<name>` takes only a description and refuses `fields` (422,
  `use_types_endpoint`). The app defines types only through `/types` (`src/applet/modules/packs.ts`).
- A plain `applet`, `skill`, `parachute-…` name in a write is refused (422, `old_platform_name`) unless the vault made
  its own type by that name. Working rules are `parachute/skill` there (`rulesTypeOf`, `src/vault/shape.ts`):
  "Use as working rules" adds that type (and writes nothing when the vault doesn't say its schema), and the Vault
  applet tells working rules by each record's `shape`, and a type row by the vault's (`rules`, modules/vaults.ts).
- Old `parachute-…` names in a query are not understood: `tag=parachute-settings` finds nothing on 34. The
  home-vault query signed at sign-in (`HOME_RECORDS_BODY`, `src/vault/parachute.ts` and `src-tauri/src/door.rs`)
  names both the old tags and the `parachute/*` types; each shape answers its own.
- Every built-in type is `hidden`, and a list that names nothing (no tag, type, path or neighbour) leaves out the
  records of hidden types unless it says `include_hidden=true`. The app asks such lists that way on 34 and excludes
  its own plumbing (and core's `guide` and `template`) with `exclude_type` (`queryTo34`, `src/vault/shape.ts`), so
  applets, components and working rules show among a person's notes as their plain tags did. Types the person hid
  (`GET /api/types?hidden=true`, only theirs) are excluded too, so they stay hidden. (`exclude_type` also takes a
  hidden type's `name/…` subtypes, which core's own hidden filter doesn't: a hidden `journal`'s visible `journal/work`
  is left out of such a list too.)
- `GET /api/tags/<name>` for a type is refused (`use_types_endpoint`); `recordsFetch` then reads `/api/types/<name>`
  and answers in the tag's shape, so a type's field definitions (the note editor's inputs) still come back.
- A `parachute/bundle` record is schema-checked: `contract` must be an integer and a bar entry's `screen` one of
  core's screens (`settings` is not one), so a record the app would refuse can't be written there.
- Removing or untyping a `parachute/*` record takes admin or the key that made it (403, `BUILTIN_CLASS_FORBIDDEN`).
- `parachute/allowed.subject` is the string `<hub>|<vault>|<record>|<applet>` (§4.3 says only "string"; the applet's
  name is part of what the Allow is for).

## Subtract

Phase 4 (spec §8.1) flips the app's internal shape to schema 34 and retires `unshape` and the old-shape readers once
no vault the app reads is below 34.
