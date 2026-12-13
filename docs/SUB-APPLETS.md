# Sub-applets

A big applet can have applets of its own: put their records in its folder. `Applets/Reading/Stats` is part of
`Applets/Reading`. The path says so; there is no manifest key, so an older app simply lists Stats as an applet of its own.

## Which applets are sub-applets

An applet record is a sub-applet of another when it sits in that applet's folder (src/applet/discovery.ts `subFolders`):

| Parent | Its folder | A sub-applet |
| --- | --- | --- |
| `Parachute/Applets/Reading` (one record) | `Parachute/Applets/Reading/` | `Parachute/Applets/Reading/Stats` |
| `Parachute/Applets/Reading/Reading`, or `…/Reading/index` (a folder's main record) | `Parachute/Applets/Reading/` | `Parachute/Applets/Reading/Stats` |
| `Applets/Reading` (the older place, at the vault's top) | `Applets/Reading/` | `Applets/Reading/Stats` |

Only an applet in an `Applets/` folder has sub-applets; a record anywhere else never takes others in. Folders match
whatever their case, as the hub's do. When folders nest, the nearest applet is the parent
(`Applets/Reading/Stats/Week` is Stats'). Two main records of one folder (`Reading/Reading` and `Reading/index`) don't
hide each other: the first by path stays at the top.

A sub-applet is never one of its parent's files. A record tagged `applet` (or `component`) in the folder is skipped
when the parent imports `./name` (src/applet/resolveImports.ts `readFiles`), so `import Stats from "./stats"` finds no
file there.

## What the app does with one

- **Listed under its parent** in the list of applets, set in, with "part of Reading" on its line. Settings › Applets
  lists its Allow under its parent's.
- **Never a place of its own:** not on the bar (a pin to it by hand is left out), never pinned, never the home, never
  under New.
- **Opens as any applet:** at its own address (`/v/<vault>/a/<its id>`), from `app.open`, a link, or a tap on its
  line, in its own sealed frame with its own card and its own grant. Its parent's Allow doesn't allow it.
- **Embedded in a page** like any applet ([design/EMBED.md](design/EMBED.md), "An applet in a page").

Its manifest id is still unique in the vault, so `app.open`, links and grants keep naming one applet.
