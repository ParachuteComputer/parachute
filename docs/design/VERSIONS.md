# Older and newer: any build with any record, in any order

Records live in vaults, the app on each device updates on its own time, and a push gateway updates when its operator
gets to it. So a build meets records written for an older or a newer one, and an app meets an older or a newer gateway.
Installing the app before or after the records or the gateway must not matter. Aaron, 11-20: "it shouldn't matter
whether I install the apk/dmg before or after you do the home thing".

## The rule

1. **What a reader doesn't know, it leaves out.** A field, a key or a kit part an older reader doesn't know is ignored.
   The reader uses what it does know and doesn't refuse the rest:
   - Bundle records (`src/shell/bundles.ts`): unknown keys at the top, and in a place on the bar, the home or `hide`, are
     left out. A `source` or an `opens` choice with a key it doesn't know is left out whole, because the key might
     narrow it, and that leaves a smaller app.
   - The push gateway (`services/push-gateway`): unknown fields in a registration, an unregistration or a set of counts
     are left out. Only the fields it read are kept.
   - The People CardDAV bridge (`services/carddav`): a record field it doesn't know never reaches a card (an
     allowlist), and a phone edit leaves it as it is.
   - The kit: a part or call the app doesn't have reads as `undefined`. An applet can fall back for it
     (docs/WRITE-AN-APPLET.md "Older apps"), as #60 did for `Link`.
2. **What can't be left out is declared.** Each build has a level (`APP_LEVEL` in `src/applet/level.ts`; this one is 26: level 3 brought the kit's `Table` and `Fields` and the
   `vaults` and `sharing` words, [VAULT.md](../VAULT.md); level 4 its `Drawer`, [DESIGN-RULES.md](../DESIGN-RULES.md); level 5
   `vaults.changes`, `compare`, `restore` and `remove`, and the `changes` word, [VAULT.md](../VAULT.md) "Changes"; level 6
   `vaults.reach`, `manage`, `giveKey`, `endReach` and `stopManaging`, who reaches a vault, [VAULT.md](../VAULT.md) "Sharing"; level 7
   the kit's `still`, [LOOK.md](../LOOK.md); level 8 `fields.techne` and the kit's `techne`, [TECHNE.md](TECHNE.md); levels 10 to 16, [WRITE-AN-APPLET.md](../WRITE-AN-APPLET.md) "Older apps";
   level 17 `methods` and `notify` on an http service, which an older build refuses with every service the applet declares,
   [SERVICES.md](SERVICES.md); level 18 the kit's `useQueued`, writes kept for later, [OUTBOX.md](OUTBOX.md); level 19 the kit's attachment parts,
   [WRITE-AN-APPLET.md](../WRITE-AN-APPLET.md) "Older apps"; level 20 room admin (NIP-29 9000, 9002, 9007) in a relay
   service's `publish`, which an older build refuses with every service the applet declares, [SERVICES.md](SERVICES.md); level 21
   the kit's `Markdown`, [WRITE-AN-APPLET.md](../WRITE-AN-APPLET.md) "Older apps"; level 22 a setup's groups past the bar
   (members not pinned, more than 8 groups or 12 in one), which an older build drops on its next change to the bar,
   [NAVIGATION.md](../NAVIGATION.md#groups); level 23 the kit's `Icon`, `StatGrid`, `Switch`, `ChipGroup`, `Split` and
   `Mark`, and `icon` on its parts, [WRITE-AN-APPLET.md](../WRITE-AN-APPLET.md) "Older apps"; level 24 the kit's
   `Section`, `Lead`, `Callout`, `Facts`, `Spark`, `Bars`, `Ring` and `num`, newer props on `Card`, `Empty`, `Meter` and
   others, and the layout and type classes, [SCREENS.md](../SCREENS.md) and [WRITE-AN-APPLET.md](../WRITE-AN-APPLET.md) "Older apps";
   level 25 the kit's `Trend`, `Board`, `Timeline` and `Month`, and 85 more icons by domain, which an older app draws as
   nothing, [PARTS.md](../PARTS.md); level 26 `auth: oauth2` on an http service, which an older build refuses with every
   service the applet declares, [SERVICES.md](SERVICES.md)).
   A record can say the oldest level it runs on with `needs`. On an applet it goes beside `applet` in the fields; on an
   bundle record it goes inside `bundle`. A record with no `needs` needs level 1: the kit and records of 11-20, the floor.
   - An applet whose `needs` is above the build's level is still listed by its name and glyph, and keeps its place on
     the bar. Nothing of it is asked, allowed, compiled or run. Its screen says **Update Parachute to open Home.**, with
     the reason in a quieter line under it. The same applies to a manifest with a top-level key or a contract the build doesn't
     know, because the manifest is the card and stays strict. The reason names the key, so an author can tell a typo
     from something newer.
   - A component (`needs` beside `component`, or a key or contract the build doesn't know) is listed by its id and
     name, with no props and no access, and never runs. An applet that imports it says **Update Parachute to open**
     *the applet*, and an embed of it says the same for the component.
   - A bundle record that needs more (or has a later `contract`) isn't read at all. The device opens the next app it can,
     and the list says **Update Parachute to open Uni.**
   - A `needs` that isn't a whole number is treated as a newer way of writing it, so it counts as more than any build
     knows.
3. **A missing part says what is true.** Each kit part has the level it came in (`PART_LEVEL` in
   `src/applet/kits/partLevel.ts`), and a build has every part up to its own level, so a build can't tell a misspelled or
   invented part (`Modal`) from a newer one it has never heard of. When an applet that touched a part's name (a
   capitalised one, or a hook: `useX`) this build doesn't have then stops, the frame says **This applet stopped**, "This
   Parachute has no part called Modal.", and in a quieter line to tell the AI that made it, and that updating opens a
   part from a newer Parachute: true either way (an applet that says `needs` never runs on an older build, point 2).
   The applet's own error shows under it, unless it is React's for drawing the part that isn't there: it may have
   looked for the part, fallen back, and stopped for another reason. Any other name it missed (a call of a newer kit,
   such as `reach`) says **Update Parachute to open Rooms.**, with "It uses reach, which this Parachute doesn't have."
   in a quieter line under it (and under the part's line, when it missed both). There the error itself goes to the
   console, not the screen; on an updated Parachute nothing is missing, so any other reason then shows.
4. **One wording, one look.** Every screen says it with `updateLine` (`src/applet/level.ts`): the applet's screen, its
   frame, an embed and the list. On the applet's screen, in its frame and in an embed the line is a little heavier,
   with the reason quieter under it, as the shell's card draws it (`.card`, `.quiet`); the frame draws its line on
   the same tokens (`FAILURE_STYLE` in `src/applet/code.ts`). The list says it in its own quiet notice line. Any other failure in the frame says **This applet stopped**, why in plain words, the first line of
   the error (never a stack), and to tell the AI that made it (`window.__parachuteWhy`, `src/applet/kits/frameKit.ts`).

## Adding something

- **A kit part:** give it `APP_LEVEL + 1` in `PART_LEVEL` and raise `APP_LEVEL`. A shipped applet that uses it either
  falls back for it or sets `needs` in `applets/<name>.json` (`src/kit/olderApp.test.ts` checks every one).
- **A record field older builds can do without:** nothing to do. Older builds leave it out. `settings` (an applet's
  section of Settings, 11-22, [WRITE-AN-APPLET.md](../WRITE-AN-APPLET.md)) is one: an older build shows no section and
  runs the applet as before; no `needs`, no new level.
- **A record field older builds must not ignore** (one that narrows what is allowed, or changes what a place means):
  raise `APP_LEVEL` and have records that use the field say `needs`.
- **A gateway field:** the app sends it, and an older gateway leaves it out. Gateways from before 11-20 refused any
  field they didn't know. For those, the app registers again without `signals`, but only when the 400 is that
  gateway's own words for an unknown field (`refused_for_signals` in `src-tauri/src/notify.rs`). Messages still
  arrive, and any other refusal is shown.

## What stays

- **Builds from before level 2 don't read `needs`.** On those, a record that needs more still runs and stops with one
  line, as before. Every device needs one update to a level-2 build; after that, install order no longer matters.
- **The manifest stays strict.** It is what the card shows and what is allowed, so a key it doesn't know is never
  guessed at. The applet is shown as newer instead.
- **A newer applet asks for nothing on an older app**, its notifications and counts included. Raising `needs` on Rooms
  stops its notifications on devices that haven't updated, and its screen there says to update.

An engine's version is the same rule's other side: a vault on schema 34 holds Parachute's own records in another
shape, read one shape per vault (docs/design/SHAPES.md).

Tests: `src/applet/level.test.ts` (an older app opening Aaron's records made newer, components and a followed org's
app included), `e2e/versions.spec.ts` (the same in the real build: listed, update line, no card, no frame; a missing
part: the short line in the app's look, no React error; any other failure in one line, no stack; an
imported newer component), `e2e/thinshell.spec.ts` (a bundle record made for a newer Parachute), `src/kit/olderApp.test.ts` (levels and
fallbacks), and the gateway's "a registration from a newer app".

## Subtract

The order notes go: "apply only after his devices run a build from 11-20" (`KIT_FLOOR` in `olderApp.test.ts` became
`PART_LEVEL` and `needs`), and "the gateway first, then the app" for `signals`.
