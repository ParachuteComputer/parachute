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

## Links from schema 35 (T-655 Phase 1)

Core's schema 35 (DESIGN-LINKS-AND-RELATIONSHIPS §3.2, §4.1; CROSS-CRITIQUE D11) changes two things the app reads.
The app reads both before any vault moves, by the same rule: the engine's `schema_version`, never the records.

**A reference value** comes as `[[People/ada|Ada Lovelace]]` (the target's path, its title after `|` when the path's
last part isn't it) or `[[Ada Lovelace]]` (the words as written, for a target the reader can't see or that isn't
there), alone or in a list, at any depth of a person's own fields. On 34 and before a reference field holds the bare
path, title or id. `parseRef` (`src/vault/links.ts`) reads all three forms to `{target, label, bracketed}`; only a
whole value is a link (`see [[Foo]] later` is text). The Vault applet keeps a copy of `parseRef` and `refName` in
`applets/vault/helpers.tsx` (an applet can't import app code; `src/vault/links.test.ts` holds the two equal).

- Shown, a reference is its label, else its target's last part, never `[[ ]]` or folders (`shownAs`); a value that
  is all `[[…]]` links reads the same way in any field.
- Edited, a list is split at commas outside `[[ ]]` (the kit's `listItems`), and in a reference list an entry whose
  path holds a comma is put in the box as `[[…]]` and written back exactly as it was (D14); one that also holds `|`,
  `[` or `]`, or holds `[[` or `]]` without being one whole link, can't be kept whole, so that list is shown, not
  edited. A reference to many held as a single string is edited as a list of one, unless it holds a comma and is
  not one whole `[[…]]` (two paths, or one path holding a comma? not known): then it is shown as written, not
  edited. On a vault before 35 every `[[path]]` typed into a
  reference list is written as its bare path, which is what a reference holds there. On 35 a value sent back as read
  is unchanged (§3.2).

**`include_links`** on one record comes grouped on 35 (`GET /api/records/<id>?include_links=true`):

```jsonc
"links": {
  "out": [ { "relationship": "author", "via": "field", "label": "…", "count": 1, "more": false,
             "items": [ { "id": "01J…", "path": "People/ada", "title": "Ada Lovelace", "written": "Ada Lovelace",
                          "state": "bound", "metadata": { … } } ] } ],   // ≤ 5 items, ≤ 12 groups each way
  "in":  [ … ],
  "also": { "out": { "relationships": 0 }, "in": { "relationships": 3 } } }
```

An item with no `id` is a link by its words alone (no record, or none the reader sees); §4.1's separate
`unresolved: [{relationship, written, via}]` is read too, and so is `also` given once. Below 35 `links` is the list
of every link, each with `sourceNote` and `targetNote` summaries.

- **Which shape.** `shape.ts` keeps each engine's `schema_version` (and this device remembers the number for a vault
  on 34 or later). The record door marks each answered record that carries links `links_shape: "v35"` on a vault at
  35 or later and strips that key on any other (`linksMarked`, `src/vault/records.ts`), so a row can't mark itself.
  `linksOf(raw, shape)` reads one shape or the other and answers null for the wrong one. Links that arrive in the
  other shape than the one the vault was last known in (it moved to 35, or was restored below it) make the door ask
  the engine again before marking, as a built-in type on a vault believed older does; its answer decides.
- **Vault** (`recOf`, `modules/vaults.ts`) hands on `links` (`{dir, id, path, relationship, title?, via?,
  written?}`), and on 35 `unresolved` and `linkGroups` (`{dir, relationship, via?, label?, count, more}`). The
  record screen says each link's relationship ("author", "mention"), keys each row by the link (`dir`,
  relationship, `via`, record and words; A1), lists links by their words as "no record by this name", and says
  what the groups counted past the five sent ("And 8 more by mention.").
- **A far end the caller may not read is left out (A5).** `recOf` judges each link's far end as `get` judges a
  record (`canVaultsReadRecord`: no Tier 0/1 path, no trust type), and drops a link whose far end the engine didn't
  describe: below 35 one with no summary, on 35 an item without its path or its `types` (a trust type can sit at
  any path, so an item that doesn't say its types can't be judged). So Core's 35 must send `id`, `types` and the far
  end's path on each item: as `path` (D11's wording), or as §4.1's `to` (outbound) / `from` (inbound), which the
  app reads the same. `tags` are read when sent. Below 35 a summary is judged by its path and whatever types and
  tags it carries (a 0.8 hub's notes carry no types; its trust records sit at Tier 1 paths). Its id, path and title never reach the applet, and a group's count no longer counts it
  (`src/applet/linkEnds.security.test.ts`). The links past the five sent are counted by the engine, unjudged.
- **Sealed applets** (`modules/vault.ts`) keep the hydrated shape they always had: on 35 each item becomes a link
  with brief ends (`id`, `path`, `tags`), judged on its folders and types as before; links by their words alone are
  left out.

Phase 4 (§9.1) puts chips, the picker and Connections on these; the hydrated reader goes when no vault the app reads
is below 35.

## Subtract

Phase 4 (spec §8.1) flips the app's internal shape to schema 34 and retires `unshape` and the old-shape readers once
no vault the app reads is below 34.
