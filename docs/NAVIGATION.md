# How you move around the app

One model, everywhere, and the one any phone app has: the bar's tabs switch places; a place scrolls; a tap on a row
opens it; Back goes back; a chat keeps its box to write in pinned at the foot. Nothing is turned like a page
([LOOK.md](LOOK.md)).

## The places

| Address | What it is |
|---|---|
| `/applets` | **Applets**: every applet, one plain list (not by vault): **New** first, then your own (each listed once), newest first, a sub-applet right under its parent ([SUB-APPLETS.md](SUB-APPLETS.md)), then **From Parachute**. Always there: the bar's **Applets** opens it. In a setup whose home is the list, `/` is the same screen. |
| `/v/<vault>` | A vault: in Vault ([VAULT.md](VAULT.md)) when it is there and allowed; else its newest notes, and search. |
| `/v/<vault>/n/<note>` | A note. It opens in the applet that opens its kind (open-with), else in Vault, else as plain text. |
| `/v/<vault>/a/<applet>` | An applet. |
| `/settings` | Settings: always the bar's last place. |
| `/parts` | **Parts for building applets**: every part of the kit drawn live, and the person's own components. Its way in is a line on Applets; Back goes there. |
| `/v/<home>/a/parachute:<name>?mine=1` | **Make it mine** on one of Parachute's own: one sheet, then a copy in your home vault under `Parachute/Applets/` ([design/PARACHUTE-SOURCE.md](design/PARACHUTE-SOURCE.md#make-it-mine); legacy copies under `Applets/` stay discovered by tag). `?mine=back` is **Go back** to Parachute's. |
| `/v/<home>/a/parachute:<name>` | Parachute's own applets ([design/PARACHUTE-SOURCE.md](design/PARACHUTE-SOURCE.md)): Vault and Capture (Notes, Journal, Home and Recorder were retired 12-05: their addresses open Vault, or Capture for Recorder). `/capture`, `/journal` and `/vault` lead there; `/connect` is the app's Connect screen, not an applet. |
| `/f/<slug>` | A page of your frame's own ([CHANGE-YOUR-FRAME.md](CHANGE-YOUR-FRAME.md#pages-of-your-own)): a slug of lower-case words joined by `-`. One the app uses for itself (`/f/settings`, `/f/applets`, `/f/inbox`…) is refused. |
| `/v/<vault>/new`, `/v/<vault>/n/<note>/edit` | The shell's editor: a new note, a note's words, from the plain views (`?with=vault`). |

### Addresses that stay: what an AI hands a person

After an AI creates or changes a record or an applet, the hub's reply carries a ready link into the person's app
(core `app-links.ts`; the app's address comes from the hub, Parachute Cloud's being my.parachute.computer). Three
addresses are handed out, and they don't change: a link written into a chat or a note today opens next year.

| Opens | Address |
|---|---|
| A record | `<app>/v/<vault>/n/<id>` |
| An applet | `<app>/v/<vault>/a/<applet's record id>` |
| A record in a named applet | `<app>/v/<vault>/a/<applet's record id>?note=<id>` (and `&screen=<screen>`) |

A record opens in Vault, or in the applet the person's app opens its kind with. An applet opened from outside the app
shows its card the first time; once allowed it arrives not started, with one **Open** button (an applet runs only after a
tap inside the app): *Studio will open Harbor menu.*, or *Studio is ready to open.* "Is stopped" is only for one the
person stopped (its menu's Stop, or Revoke). In a named applet the record is handed over only when the applet's `opens` claims it.
`e2e/ailinks.spec.ts` holds them.

Tapped inside the app (a note, a room), a link opens in place when the app can tell whose it is: always in the web
app (its own address names the person's vault), and in the installed app when the address is on the vault's own
origin (its hub's, or where a hosted vault lives: Parachute Cloud's my.parachute.computer is). An applet's address
the installed app can't place opens in the browser; a note's goes to the link screen. No `https` link opens the
installed app from outside it (`STORES.md`); `parachute://open?url=<the link>` does.

## What stays, and what a setup changes

Three layers, from what no record can touch to what is most yours.

1. **What every Parachute has.** The app draws these itself, under any setup or frame: **Settings**, the bar's last
   place wherever the bar shows; the way home, **Applets** (every applet), last on the bar before Settings, whatever the setup's bar says;
   the **Inbox** (a bell: your unread notifications across your vaults, and one *Elsewhere* line for what doors count;
   first in a computer's sidebar, and on a phone's bar between Applets and Settings while something is new; T-668 1.5); the top bar's **⋯** on the app's own screens (Settings, or a running
   applet's menu, which ends with Settings); the line that says a newer Parachute is ready; and every card and approval
   (an applet's access, a frame, the self-test). No record removes them (a setup's bar may place its home, Vault, itself).
2. **The bar.** The rest of the bar is the open setup's `bar`: its places in its order, or none (`"bar": []` leaves
   only the app's own). A frame of your own ([CHANGE-YOUR-FRAME.md](CHANGE-YOUR-FRAME.md)) replaces the list, a vault
   and a note, never what every Parachute has. A frame that exports `Bar` draws these places its own way
   ([below](#a-frames-own-navigation)); what is on the bar is still the setup's.
3. **The first screen.** What the app opens on: the setup's `start`, one of your applets, or the list (`null`; Vault, at your
   notes, in the starting layout and any setup that looks like it). Home is one choice; Rooms is another. You change it in Settings →
   **Your setup** → **Opens on** (the list, or one of your applets pinned on the bar), or by long-pressing a place: **Open on start**.

## The four rules

1. **The bar is your pins.** Its places are a mark and a name each ([LOOK.md](LOOK.md)), along the foot of the page on a
   phone, a sidebar down the left edge on a Mac (960 px and up), on the page's own paper, with the page beside it; the place
   you are in is the tab the colour of the page, joined to it on a phone, a quiet wash on a Mac (on the Daylight, the black
   one); switching place doesn't move, and a page a row opens slides in a short way ([LOOK.md](LOOK.md), Motion). It sits at the bottom of the list, a vault, a note and an applet. On it: the applets
   pinned in the open setup (its record's `bar`), in that order (up to 12), then **Applets**, the one way to the list,
   and last **Settings**: nothing else of the app's. The starting layout's bar is Vault alone, so the bar reads Vault, Applets, Settings. Settings is the app's own place, on the bar at every address, held
   at the right edge however full the bar is (at the foot of the sidebar on a Mac); no record names, moves or hides it,
   and a frame of your own can't either. The home applet is on the bar when it is pinned; pin it first to have it there.
   An applet that declares signals shows its count beside its glyph unless it is the screen in front ([design/APP-RECORD.md](design/APP-RECORD.md), "Signals").
   **A place is where you left it; a second tap goes to its top.** A tap on another place shows it as you left it (the
   note you were reading). A tap on the place you are in goes to its top and adds no step: an applet's own screens
   close (in Vault, back to the vault's notes), and the page scrolls to its top. Applets and Settings, the app's own places, are
   at their top only at their own address (`/applets`, `/settings`): from a page of Settings, or while Applets is lit for
   something else, a tap opens them, a step like any link. An applet opened from the list lights
   **Applets** while it is in front; a pinned one lights its own place.
2. **Applets is your setup.** Every applet the open setup offers ([Setups](#setups)), in one plain list. In the starting layout, that
   is every applet in every vault this device opens, with Parachute's own under **From Parachute**. Vaults are not on it, save one kind: a vault of yours that the setup draws applets
   from and this device doesn't read yet ends the list under **Not open here yet** (*Their applets show here once you
   open them*), **Open <vault>** or **Not now** each (T-476: Aaron's Library sat in such a vault, unseen). The line says
   whose it opens as when that isn't settled yet: *· yours* on a Parachute your key says you run, *· someone else's*
   elsewhere. Otherwise
   vaults are in Settings (**Your Parachutes**, one line each saying what Parachute holds of it and what for, with **Open**),
   and in a Vault applet when the setup lists one. Nor is Connect an AI on the bar: it is a setting (Settings → **Your AI**), a first
   step in Start here on a new vault, and a row in an empty Vault. On Parachute Cloud, what the account
   holds is in Settings → **Your account** (T-476 sims). **Download my vault** is done in the app, in one place: on each
   of the person's own vaults in Settings → **Vaults**, on Cloud or a hub of their own (T-700); Your account says where.
   It saves that vault's own export (`<vault>-export-<date>.tar`, Markdown files and attachments). The installed app saves a file up to 25 MB; a larger vault says so and offers
   Cloud's page. What only Cloud's account page does sits under **On your Parachute Cloud account page**, which says
   before the tap that it opens that page (a new tab; the system browser in the app): **Connected AIs** (`#connected`),
   **Delete my account** (`#delete`) and the download of **a vault that isn't on this device** (`#download`). Those,
   and the too-large line, are the only places the app sends a person to Cloud's console. On a hub of your own
   there is no such group.
3. **Back returns where you came from, and says where.** The app's Back and the phone's Back both go one step back in
   what you did, and the app's ‹ is followed by the name of the screen it goes to: *‹ Settings*, *‹ Applets*,
   *‹ Kitchen* (each entry of the tab's history keeps what its screen was called, `src/ui/history.ts`; an entry whose
   screen said nothing is named by its place; on a narrow screen the name gives way and the arrow stays).
   Settings › Vaults › Add a Parachute › Back is Vaults. Back never adds a step: no screen's Back is a link to a fixed place
   (until 12-01 Add a Parachute's was, to the list). On the first screen of a start, or a screen a link from outside
   opened, there is no step back: the app's Back goes to the place that screen names (the list, or Settings for a
   screen of Settings'), in its place, and says so, and the phone's Back leaves the app. A dead end ("Not here", a
   link that can't be opened) always goes to the list, in its place. An applet's own screens (a note in Vault, a day
   in an applet's own journal) are steps of the same history: the app's ‹, the browser's and the phone's Back close them first, and
   the ‹ names the screen under them (the kit's `onBack`, [WRITE-AN-APPLET.md](WRITE-AN-APPLET.md)); an applet draws
   no back link of its own. With a sheet up (an applet's ⋯ menu, Make it mine, the shell's own yes or no) Escape and
   the phone's Back close the sheet, and only the sheet; the browser's Back leaves the screen as before.
   On Android, the sign-in's pages (the hub's) leave the webview's history once the app has its answer
   (`src-tauri/src/lib.rs`, `signin_return`), so the phone's Back at the first screen leaves the app rather than
   showing the hub's "Approve Parachute?" page. `e2e/back.spec.ts` and `e2e/backnames.spec.ts` hold it. On desktop the
   hub's pages are never in the app's history: they open in a window of their own (`src/vault/hubPage.ts`), the app
   shows "Signing in" meanwhile, the return takes that screen's place, and Back to one left behind steps on past it.
   **Not held yet: the same spot on Settings.** Settings is drawn again when you come back to it, and each engine
   restores its scroll in its own way: Chrome gets it right (the spec checks it there), Android's WebView came back
   about 390 px lower (the 12-01 walk on a virtual phone), WebKit sometimes lands short (seen once in CI). That is for
   structure (Settings as short pages: the T-476 coherence proposal, slice 2), not a restoring trick.
4. **A note opens in its applet.** Tap a note and it opens in the applet that opens its kind; long-press it for "Open
   with…". A note no applet opens opens in Vault, Parachute's own viewer, once it is added ([VAULT.md](VAULT.md)).

## Settings: a list, a page for each thing

Settings (T-476 coherence, call 2; Aaron 12-01, yes) is a short list, and each row opens a page with its own address.
A row says what is set there now (*Look · Paper · Flowing*, *Vaults · kitchen, studio*), with a › for "opens a page".

| Row | Address | What is on it |
|---|---|---|
| You | `/settings/you` | Your setup first (Main vault, Which setup opens, Opens on, On the bar, Look, Applet settings), then your key, approvals, the keyring, your frame |
| Look | `/settings/look` | The look, with its preview |
| Vaults | `/settings/vaults` | Your Parachutes and their vaults (on your own, **Download my vault**; one its hub can't read says so in place of **Open**; a Parachute with one vault has that vault's **Sign in again** and **Sign out** only, and **Look for other vaults there**; signing out of the last vault on the device goes to the first screen, saying so); **New vault**, **Add a Parachute** and **Accept an invite** as rows (New vault's other door is Vault's own list) |
| Your AI | `/settings/ai` | **Connect an AI** (Parts for building applets is on Applets) |
| Applets | `/settings/applets` | Whether applets run sealed here (**Check again that applets are sealed**), what each applet reaches, Revoke, services, the folders it keeps offline (a toggle each), the sections your applets draw |
| Storage | `/settings/storage` | Folders kept offline on this device, per vault: size, items, when synced, files skipped, the vault's limit, **Remove from this device** |
| Your account | `/settings/account` | On Parachute Cloud only: your name, where Download is, and what opens Cloud's own page |
| Notifications | `/settings/notifications` | One screen on every platform (T-668 1.5): **This device** (on or off where the app shows them itself, what a notification says, **Send test**, and why nothing arrives where it can't; on Android its push service), **My devices** (each one your Parachutes push to, **Sign out that device**), **Muted** (each mute, **Unmute**) |
| This device | `/settings/device` | Unlock and security, where the device has them |
| About and updates | `/settings/about` | Updates, the build, Privacy |

**Your setup** is first on the You page, top to bottom: a **Main vault** banner (*Stored in <vault>*, plus *on <site>* when there are several Parachutes, and *Your setup, look, and applet settings live in your main vault across your devices.*; a **Change** button when you have more than one vault of your own, which lists them); **Which setup opens** (only with two or more); **Opens on**; **On the bar** (the bar editor, with groups); **Look** (a link to Settings → Look and to the note `Parachute/Theme`); **Applet settings** (a link to each `Parachute/Settings/<Name>` note); and one quiet line naming the note the setup lives in (*This setup is the note Parachute/Setups/start in <vault>: you or your AI can change it there.*).

Back from a page is Settings; a reload and a link stay on the page. Add a Parachute and Accept an invite keep the bar,
and their Back is the page they were opened from. The older addresses `/settings#account` and `/settings#s-updates` land
on their pages. `e2e/settingspages.spec.ts` holds it. (On a Mac the list and the page could stand side by side; not yet.)

## Pinning

Every applet can be pinned (T-476, Aaron 11-24: "I dont see a way to pin applets so I can get to them easily"): a
**Pin** button on its row in the list (on the bar it reads **Pinned**, pressed, and a tap takes it off:
`src/ui/PinButton.tsx`), and **Pin to the bar** / **Unpin from the bar** in its own ⋯ menu, whether it runs, asks or
is stopped (pinning runs nothing). The top bar holds only its name, Back and ⋯ (T-616: a Pin always there sat over the
applet's own header).
Long-press (or right-click) an applet in the list: **Open on start** (and **Bring into my Parachute** for someone else's).
Long-press a place on the bar: **Move left**, **Move right**, **Unpin from the bar**, **Open on start**.
Settings → **Your setup** → **On the bar** lists the pins in order, to move up or down or unpin, and **Pin another
applet** offers every applet here. On a phone the bar scrolls sideways when it is full; **Applets** (when the app adds
it) and **Settings** stay held at its right edge, so the way to the list is always in reach. Each goes into the open setup's record in the home vault, so every device that opens
the setup shows the same bar. The record is already there: the app writes it by itself ([Setups](#setups)), so a pin, unpin or reorder changes it in place, under the names it has. A setup someone else offers keeps their bar until **Make it mine**.

**Groups.** Places on the bar can be grouped (Kitchen: Recipe box, Cook mode). On a phone a group is one spot; a tap opens a small panel just above the bar with its members as tiles, and a tap on a tile opens it. At a desk's width (960 px and up) the sidebar shows each group as an open heading with its members under it. Hold a place (long-press, or right-click on a desk) → **Group with…**; hold a group's spot → **Rename**, **Move left**, **Move right**, **Ungroup**; hold a member in the panel → **Take out of the group**, **Move up**, **Move down**, **Unpin**. Settings → **Your setup** → **On the bar** does the same with ↑ ↓, Rename, Ungroup, Take out and Group…. In **Applets** (`/applets`) groups hold any applet, pinned or not: **New group** at the top, **Edit** beside a group's name (Rename, Add an applet, Move up or down, Ungroup), and an applet's long-press → **Add to group…**, **Move up/down in …**, **Remove from …**; Settings → **Your setup** → **Applet groups** does the same. The rules and the record are under [Groups](#groups).

**A new applet shows up by itself** (T-476 sims: an applet the AI had just made hid in a list inside Vault; one person
took 11 taps). An applet your own AI made is on the bar by itself, after the pins, its name marked **New**, in every
setup (the starting layout too), until you answer it: **Pin to the bar** or **Not now**, on a long-press of the place,
and one line under the applet's own top bar, *Your AI made this · Pin · Not now*; in a setup with the list, they are first there too, under
**New**, with **Pin** and **Not now**, and only there (not again under the person's own) until answered. It is a rule of the bar, not of any one setup. Opening it answers nothing, and there is no time limit. Either
answer (and pinning or unpinning it anywhere else) is written to the settings note (`notNew`, below), so every device agrees; it stays in Applets. "Your own AI" (`src/shell/newApplets.ts`): its record was first written by a named key (`createdVia: key:<name>`)
that isn't this device's Parachute, for your own account, in a vault of yours; when the vault lists its writers
(`GET <vault>/api/writers`), a key of kind `person` is your Parachute on another device and doesn't count (a vault
that refuses the list to this sign-in shows none as New; one without the list, by the rule alone), and the
writer's name says who made it ("Claude made this"). Parachute's own applets, copies of them and the app's own folders
never do. At most three at once, the newest first.

## A running applet's menu

An applet sits under the app's one bar: *‹ Applets · Capture · ⋯*, Back with where it goes, the applet's name in the
bar's type, and ⋯ (its own big head may stay inside its page). The top bar's **⋯** on a running applet opens its menu:
how it runs (sealed, or approved code only), the note in the vault view when it was handed one, **Stop**, **Revoke**
and **Settings**. The menu is a sheet: Escape or the phone's Back closes it, and the applet stays. Nothing sits
between the bar and the applet. Stopped or still asking, ⋯ goes to Settings as on every other screen.

## The first screen

Any applet in a vault of yours can be your **home**, the screen the app opens on (an applet in someone else's vault never opens by itself:
[OTHER-PARACHUTES.md](OTHER-PARACHUTES.md)): it opens when the app starts. With no home, the app opens on the list. While the home vault holds nothing of the person's (only the hub's guide notes
and Parachute's own records), the list starts with **Start here**: *Bring in what you have* (Vault: what ChatGPT or Claude knows
about you, Import from Notion, or a starter pack) and *Connect your AI* (the Connect screen). A record of theirs, or a pack they added, and it is gone (read across the vault, past Parachute's own records and the guide notes, not from the 200 newest alone; a vault with over 2,000 of those and none of theirs shows no Start here). It is read before the list draws (and kept per vault), so
it never pushes the list down. The starting layout opens on Vault at your notes, not the list, so it has no Start here. An applet opens on start by itself only when two things hold on this device: you allowed its code
(its card), and you chose it as home here (the long-press, or the Open button the app shows the first time). If the
choice came from somewhere else (your agent wrote it, or a frame of your own set it), the first start shows the
applet's card or its Open button, and your tap is the choice (also when Allow goes on to your hub's page and back). A
first sign-in on a new device counts as a start: once it is done, the app opens your home there, not the list (until
the device's self-test has passed, that screen says it is checking the sandbox, and shows the card once it has). Once
chosen here, your home runs whenever you come back to it (Back, or its place on the bar). Settings → **Your setup** →
**Opens on** lists the list, the applets of yours on your bar, and the first screen it has now: a tap there is the choice on this device, and is written to the
setup's record as the long-press is.

A home applet is an ordinary applet that asks the app for a little more: the newest notes across your vaults, what is
on your bar, and a way to take you somewhere on a tap (an applet at a room too: `?room=…&event=…`, the launch a
notification's tap carries). The app's own screens hold no home content: what the first screen shows is the home
applet's. The app's own `applets/home` was retired 12-05 (Vault is the starting layout's home now); any applet in a vault can be one. Guide: [WRITE-AN-APPLET.md](WRITE-AN-APPLET.md#a-home-applet). Components can sit under its
own content, each in its own frame: **Add to home** on a component in the list ([OTHER-PARACHUTES.md](OTHER-PARACHUTES.md)).

## A way back

A broken record never locks you out. When the setup this device chose doesn't load (its record is malformed or gone),
the app opens the next it can (the settings note's, else the starting layout), and a line at the top of Vault and the
top of Applets says so: *Your setup didn't load*, with **Settings**. An old id (`simple`, `everything`) past
2027-01-31 is no choice at all: the starting layout, with no line. A home applet that throws is only a blank applet: the bar's **Applets** and **Settings** work.

## Other Parachutes

An applet in someone else's vault (you say so when you add it) says so in the list: *techne · someone else's · at
techne.example*. It can be brought into your own Parachute (long-press, **Bring into my Parachute**), and its
components put on your home ([OTHER-PARACHUTES.md](OTHER-PARACHUTES.md)).

## Where the choices live

The bar and the home are the open setup's ([Setups](#setups)): you change them with **Pin** and by long-pressing, your agent by
writing that record. The list of your Parachutes, your servers and the setup a new device opens are one note in your
home vault, `Parachute/Settings`, tagged `parachute-settings`; its `bar` and `start` from before 11-20 are still read
until 2026-12-20, while the open setup has no record of its own, and never written. Your agent can change the note
by writing it. The app reads it at each start and each time it shows
the list, a vault or a note, and keeps the last copy (with the names on the bar) for when the vault can't be
reached. Entries it doesn't read are kept as they are when you change the bar. Like every read the app draws a screen
from, it is answered at once from what this device read last time and asked of the vault behind it
(`src/vault/readCache.ts`, T-476): when the vault's answer differs, the app reads it again, and a home it no longer names
stops. A start decided on the copy is decided again on the vault's answer when it comes within ten seconds and the person
hasn't touched anything yet; otherwise the next start opens the new home.

```json
{
  "path": "Parachute/Settings",
  "tags": ["parachute-settings"],
  "fields": {
    "parachute": {
      "bar": [{ "vault": "kitchen", "applet": "Parachute/Applets/Recipes" }],
      "start": { "vault": "kitchen", "applet": "Parachute/Applets/Home" },
      "hubs": [{ "hub": "https://box.example" }, { "hub": "https://techne.example", "name": "Techne" }],
      "setup": "everything",
      "bundle": "everything",
      "app": "everything",
      "notNew": [{ "vault": "kitchen", "applet": "01JQ…" }],
      "hiddenVaults": [{ "hub": "https://box.example", "vault": "archive" }]
    }
  }
}
```

That is the record as `create-record` takes it (on a hub before 0.9, `create-note`, with `metadata` for `fields`).
`vault` is the vault's name (add `"hub": "https://…"` when two hubs hold vaults of the same name). `applet` is the
applet note's path or id. A place that names an applet this device can't find is left off the bar, not an error.
`notNew` lists, by note id, the applets your AI made that you answered (Pin or Not now): none of them is on the bar as
New again. `hiddenVaults` lists the vaults hidden from Vault's list (kept here in plain `Parachute/Settings` with no
signing prompt; legacy signed hidden-vault records are still read as fallback).

`setup` says which setup a new device opens: the id of one of your setup records (below), or `"start"`, the starting
layout ([SIMPLE.md](SIMPLE.md)). Left out, the starting layout: nobody is given a setup at sign-in (until 11-30 a new
person on Parachute Cloud got `"simple"`). Settings → **Your setup** changes it, when there is more than one to choose.
The old ids `"simple"` (now named *Vault and Capture*) and `"everything"` (*Applets first*) are still read for people
already on them, until 2027-01-31; after it a choice of one opens `start`, unless you have a record of that id of your own. Until 2026-12-20 the app also writes it under the older names `bundle` and `app`, with the same id: older builds read only those. Read order: `setup`, then `app`, then `bundle`.

## Setups

A setup is how Parachute is arranged for you: which applets the list offers, and its own bar and home. It is a record in your home vault (your main vault), written by the app itself and open to you and your AI. (Before T-734 a setup was called a bundle, and before 11-20 an app record. Code and older records keep those names: `Bundle`, `src/shell/bundles.ts`.)

- **The name.** `Parachute/Setups/<id>`, on a schema-34 vault typed `parachute/setup` with its fields flat (`slug` is the id); on an older vault tagged `parachute-setup` with everything under `fields.setup` (`metadata.setup` on a hub before 0.9).
- **Still read, until 2026-12-20:** `Parachute/Bundles/<id>` (`parachute-bundle`, `fields.bundle`; on schema 34 the type `parachute/bundle`) and `Parachute/Apps/<id>` (`parachute-app`, `fields.app`). When two share an id, the newest name wins: Setups over Bundles over Apps.
- **Written how.** A new record is written as `Parachute/Setups/<id>` typed `parachute/setup`. A core that doesn't declare `parachute/setup` yet refuses it (422 `reserved_namespace`; that is every released core today), and then the app writes it as `parachute/bundle` at `Parachute/Bundles/<id>`, so saving never fails. A record that already exists under an older name is changed in place under its own names, never moved. `node scripts/migrate-bundles.ts` and `scripts/install-applets.ts` still write the older names.
- **Written by itself.** After the settings note is read, the app writes the open setup's record when the main vault is yours, this device may write it without asking (it never raises the write-ask sheet for this), it isn't showing "what a new person sees", the open setup isn't someone else's (`live`), and the vault holds no setup record under any of the three names. Once per vault per session; best effort. Its body is plain markdown:

```
# Your setup

This is how Parachute is arranged for you. You or your AI can change it here; nothing in this note runs code.

- On your bar: Vault, Kitchen (Recipe box, Cook mode), Post
- Opens on: Vault
- Look: yours, in [[Parachute/Theme]]
- Applet settings: [[Parachute/Settings/Capture]]
```

  The app rewrites that body only while it is still the app's own wording; your words, or your AI's, are kept.

```json
{
  "path": "Parachute/Setups/uni",
  "types": ["parachute/setup"],
  "fields": {
    "slug": "uni", "name": "Uni",
    "sources": [
      { "vault": "home", "applet": "*" },
      { "vault": "garden", "applet": "Applets/SeedLog" },
      { "hub": "https://techne.example", "vault": "techne", "applet": "Applets/Events" },
      { "hub": "https://box.example", "vault": "*", "applet": "*" }
    ],
    "hide": [{ "vault": "home", "applet": "Applets/Scratch" }],
    "bar": [{ "vault": "home", "applet": "Applets/Journal" }],
    "start": { "vault": "home", "applet": "Applets/Rooms" },
    "opens": [{ "type": "journal", "vault": "home", "applet": "Parachute/Applets/Journal" }, { "type": "task", "vault": "home", "applet": null }],
    "keep": 6,
    "theme": { "look": "ink", "accent": "sage" }
  }
}
```

On a vault without the schema-34 types, the same record is `"tags": ["parachute-setup"]` with the fields under `fields.setup`.
On a schema-34 Parachute that doesn't declare `parachute/setup` yet (every released core today), write it as
`"types": ["parachute/bundle"]` at `Parachute/Bundles/<id>`, as the app does.
- **Sources** are one applet, every applet in a vault (`"applet": "*"`), or every vault on a named hub. No hub means
  your home's hub. There is no "every hub" and no star inside a name; a source that says one is left out.
- **Listed is not allowed.** Being offered runs nothing: an applet still shows its card the first time, and again when
  its code changes.
- **`theme` (optional)** gives a setup its own visual world ([THEME.md](THEME.md#bundle-themes)), validated through the
  same strict parser as `Parachute/Theme`. Resolution order: shipped default → personal `Parachute/Theme` fallback →
  active setup's `theme` → device-local overrides (Daylight e-paper, OS `prefers-reduced-motion`). The shell's safety
  surfaces (approval cards, sheets, Settings, the idle lock, the update line) are drawn in the built-in look under any
  setup's or personal theme, fonts and materials included ([THEME.md](THEME.md#bundle-themes)).
- **`bar` and `start`** are this setup's, and live nowhere else. A pin or an Open on start made while this setup is
  open goes to its record. A place on the bar is an applet or one of the app's own: `{"screen":
  "home"}` (Vault at your notes, or the list, by `look`), `{"screen": "connect"}`, `{"shipped": "capture"}`. An older record's `{"shipped": "connect"}` reads as the Connect screen and `{"shipped": "recorder"}` as Capture; `journal`, `notes` and `home` entries are left out.
  When nothing on it leads home, the app adds that one place at the end, so a record can't take the way back away.
- **`opens`** says which applet opens a kind of note, for every device; `"applet": null` is the plain view. This
  device's own **Always** still wins here.
- **`keep`**: how many applets stay running while hidden (`"auto"`: 6 on a phone, 12 on a computer). Only speed hangs
  on it: an applet that stops keeps its drafts ([WRITE-AN-APPLET.md](WRITE-AN-APPLET.md#saved-state)).
- **Someone else's setup** is followed live: your record says `"live": { "hub": …, "vault": …, "path": … }` and the app
  reads theirs from that vault each time, so their changes show. Its applets still ask you, and ask again when their
  code changes.
- **The starting layout** (id `start`, no name on screen; "Parachute's own" in the chooser) is a record the app ships
  (`src/shell/default-bundles.json`), read like yours, and so are the two older ones, `simple` and `everything`
  (see `setup`, above); nothing in the app asks which id a setup has. Your record of the same id says only what it changes:
  the rest stays the default's. Any setup may say `"everywhere": true` (every vault on every Parachute this device
  holds): being listed runs nothing.

Which setup is open is this device's choice (Settings → **Your setup** → **Which setup opens**, shown only when there are two or
more setups), else the settings note's `setup` (then `app`, then `bundle`), else the starting layout. Choosing one also makes it the one a new
device opens. **See what a new person sees** (Settings → **Your setup**) opens the starting layout with none of your pins,
on this device only and writing nothing; while it is on, every change says to turn it off first. A setup someone
else offers has **Make it mine** where it used to say *Make a copy of your own*. Your agent can write setup records; nothing in them
lets code start ([design/APP-RECORD.md](design/APP-RECORD.md#what-an-unsigned-record-can-change)).

`hubs` lists your Parachutes ([design/ONE-SIGN-IN.md](design/ONE-SIGN-IN.md)): each an address (`https://…`, the
hub's origin) and, if you like, a `name` Settings shows. The app adds one each time you sign in to a Parachute; an
agent can add one by writing an entry. A Parachute on the list that a device isn't signed in to shows in Settings
as one line with **Sign in**; nothing is signed in to, or fetched from it, until you tap that and say whose it is.

Signing in reads your home vault only. Each other vault on that Parachute, and any made there later, is counted under
it in Settings (*3 more vaults there, not open here*) and at the foot of the list when the open setup draws applets
from them (**Not open here yet**); a tap on that line shows them, each as **Open
playground**. A tap asks your hub to let Parachute read that one vault, and it comes in as the line says (*· yours* or *·
someone else's*; [What is whose](#what-is-whose)); **Not now** stops offering it on this device ([design/SCOPES.md](design/SCOPES.md), [design/ONE-SIGN-IN.md](design/ONE-SIGN-IN.md),
step 7).

## Groups

A setup record may carry `groups` beside its flat `bar`: `[{ "name": "Kitchen", "glyph"?: "…", "places": [ <bar places> ] }]`. The bar stays a flat list; groups are an overlay.

- A group organises applets in **Applets** (`/applets`) across all vaults (including unpinned applets beyond the 12-place bar cap), and draws on the bar where its first pinned member is. On the bar, places in a group that aren't pinned are ignored; a group with no member on the bar isn't drawn on the bar, and one with one draws as that plain place.
- Places match by the identity the bar uses (an applet in a vault on a hub, or one of the app's own places such as `{ "screen": "home" }` or `{ "shipped": "capture" }`). A place in two groups belongs to the first.
- A record whose groups go past what a build before level 22 kept (a member not on the bar, more than 8 groups, or more than 12 in one) says `"needs": 22`, so an older build says to update instead of dropping those members on its next change (`withGroupsNeed`, [VERSIONS.md](design/VERSIONS.md)).
- Limits: at most 16 groups; a name is one line, trimmed, 1 to 24 characters; the glyph goes through the same check as a setup's glyph; at most 50 applets per group (the bar itself stays capped at 12 pinned places).
- When the app writes, a group's members are kept next to each other on the bar after the first, and a group moves as one block.
- **Make it mine** and followed (`live`) setups keep their groups, each place naming its hub as the bar's places do.
- **Phone.** A group is one spot on the bar. A tap opens a small panel just above the bar with its members as tiles (two columns for four or fewer, three otherwise); a tap on a tile opens it, so it is always two taps. A tap outside, Back or Escape closes it and focus goes back to the spot; arrow keys move between tiles. The spot is lit while one of its members is in front, and its badge is the sum of its members' counts. On Daylight the panel is a plain 2 px black frame: no shadow, no grey over the screen, no motion.
- **Desk (960 px and up).** The sidebar shows each group as an always-open heading with its members under it, one click each.

An example your AI can write (on a Parachute that doesn't declare `parachute/setup` yet, see [CHANGE-YOUR-FRAME.md](CHANGE-YOUR-FRAME.md#set-up-someones-bar)):

```json
{ "groups": [{ "name": "Kitchen", "places": [
  { "vault": "kitchen", "applet": "Applets/Recipes" },
  { "vault": "kitchen", "applet": "Applets/Cook mode" }
] }] }
```

## A frame's own navigation

A frame that exports **`Bar`** ([CHANGE-YOUR-FRAME.md](CHANGE-YOUR-FRAME.md#the-navigation-bar)) draws the bar's places
its own way. The app still owns the bar; the `Bar` gets a slot in it.

- **Where.** A second sealed frame, in the box the places take: a strip at the foot on a phone, a column in the sidebar
  from 960 px. Applets, the Inbox and Settings stay the app's own, beside the slot and outside it, in the app's look
  (`data-safe`). The slot can't cover, resize or remove them.
- **What it is told.** The places as the app finds them (the setup's bar, the app's own places on it, an applet just
  made), each with its name, glyph, unread count and whether it is in front; the address; and `strip` or `column`.
- **What it may do.** Go to an address the app has (or a page of the frame's own, `/f/<slug>`), on the person's tap in
  it. It reads no vault, pins nothing and opens nothing outside the app.
- **When it stops.** If it throws, leaves its page, or says nothing for 10 seconds (it says it is running every 2), the
  app's own places come back. A `Bar` that threw stays off until its code changes, or until Settings → You → Frame →
  **Try its navigation again**; one that went quiet gets another go at the next start.
- **A frame without `Bar`** keeps the app's own places, exactly as before.

Whether frames get this slot at all is decision 3 of the deep-customization design (T-1256): built, and
waiting on that decision.

## What is whose

The bar is drawn by the app itself, under the frame and under applets, so it is there on every screen, even under a
frame of your own (in the Android app it steps aside while the keyboard is up). What is on it is yours: the open setup's record (or the settings note). A frame's `Bar` may draw its places, in a slot the app gives it
([above](#a-frames-own-navigation)). The list, a vault and a note are the frame
([CHANGE-YOUR-FRAME.md](CHANGE-YOUR-FRAME.md)), which you can make your own. A home applet is an ordinary applet
([WRITE-AN-APPLET.md](WRITE-AN-APPLET.md)).
