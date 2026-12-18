# Change your frame

For a chat AI with the Parachute MCP, and for people. The **frame** is the screens around your notes: the list of
applets, a vault, a note, and "Open with…". The Parachute app has a built-in frame. You can have your own instead: **one note**
in your home vault. The app never takes sign-ins, grants or the permission card from a vault: those stay in the app.

## Start from the built-in frame

In the app, Settings → You → Frame → **Make this mine** (Settings shows Frame once you have a frame, or more than one vault of your
own; the main vault is shown, and changed, under Your setup). The app copies its built-in frame into your home vault as the note `Parachute/Frame`
and runs it. Or ask your AI to write that note from the built-in frame's code (`src/frame/default-frame.tsx` in the
app's repository). From then on it is yours. When a newer built-in frame comes with an app update,
Settings offers it; taking it keeps your old code beside it as a note of its own. It is never written over yours
without your tap.

## The note

| Part | What goes in it |
|---|---|
| `path` | `Parachute/Frame` (any path works; keep one frame note per vault) |
| `extension` | `tsx` or `jsx` |
| `tags` | `["parachute-frame"]` |
| `metadata.frame.based_on` | Set by "Make this mine": which built-in frame it was copied from. Leave it as it is. |
| `content` | One module. Its **default export is the frame**, a React component. |

The frame runs inside the app's router, so `react-router`'s `Routes`, `Route`, `Link`, `useParams` and `useLocation` work.
Its code may import only `react`, `react-dom`, `react-dom/client`, `react/jsx-runtime`, `react-router` and
`@parachute/frame`:

| From `@parachute/frame` | What it is |
|---|---|
| `Launcher`, `NotesHome`, `VaultView`, `NoteRoute`, `NoteView`, `NoVault`, `Sheet`, `Bar` | The built-in screens and parts (`Launcher` is the list of the app's applets, `Home` its older name; `NotesHome` is the starting layout's home where the setup leaves Parachute's own out, and at `/?with=vault`, [SIMPLE.md](SIMPLE.md); `VaultView` and `NoteRoute` carry on to Vault, Parachute's own, [VAULT.md](VAULT.md)) |
| `Note`, `Days`, `List`, `Card`, `Field`, `Empty` | The parts applets have ([WRITE-AN-APPLET.md](WRITE-AN-APPLET.md)), in the theme's look |
| `installLongPress`, `openSheet`, `closeSheet`, `useOpenWith` | Open with, and the long-press that offers it. `useOpenWith(vault, note)` decides on the note and applets as the hub has them now; `useOpenWith(vault, note, "copy-first")`, as `NoteRoute` does, decides at once from what this device read before when that only shows the note, and waits for the hub otherwise |
| `useVaults`, `useVault`, `useVaultQuery`, `readerFor`, `useApplets`, `useDefaults` | The vaults this device holds and reads of them (no sign-ins) |
| `useShownAgain` | A number that grows each time the frame shows again after a shell screen (an applet, Settings, the editor). The frame keeps running behind those, so a read of your own that should be fresh on return puts it in its effect's dependencies; `useVaultQuery` and the parts above already do |
| `useHome`, `pinApplet`, `startApplet` | What is on the bar and which applet is home (and `app: "simple"` when the open setup's home is Notes); pin, unpin or choose home (on a tap only). `useHome().parachutes`: your Parachutes, the home's first (`hub`, `host`, `name`, `home`, `signedIn`); a vault belongs to the one whose `hub` is its `issuer`'s origin |
| `call` | The app's bridge, for anything else it offers. `call("vault.note", { vault, id, kept: true })` answers from the copy this device kept of that read, at once; the frame is then told with a `changed` event (`what: "note"`, `vault`, `id`) when the hub's answer differs (a note since deleted reads as `null` then) |
| `noteHref`, `titleOf`, `folderOf` | Small helpers |

Start from the built-in frame's code (the note "Make this mine" writes) and change what you need: add a screen,
change the vault view, or put something above the notes. For example, a heading on the list of applets:

```tsx
<Route path="/" element={<><h2>Good morning</h2><Launcher /></>} />
```

The bar at the foot of the screen is the app's own, under any frame: what is on it is your setup's pins (or your settings note,
[NAVIGATION.md](NAVIGATION.md)), not frame code. So are the first screen (the setup's `start`), Settings, the update line
and every card: a frame replaces the list, a vault, a note and Open with, and nothing else ([NAVIGATION.md](NAVIGATION.md#what-stays-and-what-a-setup-changes)).

## What the person sees

1. A frame in the home vault runs only once the app's self-test has passed on the device.
2. The first time, whenever its code changes, and when the device starts running approved code only, a card says
   what a frame can do and asks: **Use it**, or **Use the built-in frame**. It says first, in bold, **Can read all
   your vaults.** On a device that holds the person's key, Use it is a signed approval of that exact code, as an
   applet's Allow is (after the device unlock, and the Parachute PIN when one is set; kept in `Parachute/Approvals/`), and
   nothing runs when it can't be signed. "Make this mine" and a newer built-in frame run without a card: that code is
   the app's own.
3. A frame can't open anything outside the app by itself: when it asks to, the app shows the whole address and asks,
   one question at a time.
   The app keeps its own way to Settings, under a frame of yours too: **Settings**, always the bar's last place.
4. The last version they allowed is kept on the device, so it also runs when the vault can't be reached. It is
   dropped when the vault itself answers that the frame note is gone, or that there are two (the frame record is always
   read from the vault, never from a copy of an earlier read), and on signing out of that vault.
5. If the frame stops with an error, the built-in one takes its place (also at the next start) until its code changes,
   and Settings says what it said. If the app stopped while it showed (it hung the app, say), its card asks again at the
   next start. One that is only slow to start gives way until the app starts again.

## Set up someone's bar

A person's bar, first screen and groups are their setup: one note in their main vault. An AI can write it. Nothing in it runs code or grants access: each applet still asks the first time. The app writes a starting note by itself, so look for `Parachute/Setups/<id>` (or `Parachute/Bundles/<id>`, `Parachute/Apps/<id>`, the older names) before you make one. Change the record that is there, under the names it has.

```json
{
  "path": "Parachute/Setups/start",
  "types": ["parachute/setup"],
  "fields": {
    "slug": "start",
    "name": "Parachute's own",
    "bar": [
      { "screen": "home" },
      { "vault": "kitchen", "applet": "Applets/Recipes" },
      { "vault": "kitchen", "applet": "Applets/Cook mode" },
      { "vault": "letters", "applet": "Applets/Post" }
    ],
    "groups": [
      { "name": "Kitchen", "places": [
        { "vault": "kitchen", "applet": "Applets/Recipes" },
        { "vault": "kitchen", "applet": "Applets/Cook mode" }
      ] }
    ]
  }
}
```

On a Parachute that doesn't declare `parachute/setup` yet (every released core today), write the same fields as `"types": ["parachute/bundle"]` at `Parachute/Bundles/start`. The bar stays a flat list; a group draws where its first member on the bar is, and a place in no group is drawn as it is. At most 16 groups of 50 applets, a name up to 24 characters; groups past 8, past 12 in one, or with members not on the bar need `"needs": 22`. The rest is in [NAVIGATION.md](NAVIGATION.md#groups).
