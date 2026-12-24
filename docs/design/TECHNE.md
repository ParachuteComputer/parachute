# Techne in applets: one permission at a time

Aaron, 11-23: *"Parachute applets that actually interface with the Techne SDK using Nostr auth … this app can ask for
permission to do this specific thing, like an Applet could use my Nostr key to read my Techne account, but it would
need to request permission to write with it."* Earlier: *"one key is probably good, but for some things the key + a
passcode would be nice."* Parachute is for personal, Techne for social. This note says how an applet acts on Techne as
the person, with the key the app already holds ([KEYRING.md](KEYRING.md), one key), and how each thing it does is a
permission of its own. A spike is built (below). Since 12-01 it signs in Techne's own way (the program sign-in Techne
published): in Rust on a device (`src-tauri/src/program.rs`), and the same steps in TypeScript for the web build's test
signer.

## What Techne offers today (read 11-23)

- **The SDK** is `techne-sdk` on npm (0.11.0, 11-22; its repo is not public). Apps sign in with standard atproto OAuth
  and least-privilege scopes: `rpc:<method>?aud=did:web:techne.computer%23atproto_appview` for one platform call,
  `repo:<type>` for one public record type, `space:…` for private data. Calls go to the AppView, `did:web:techne.computer`.
- **A Nostr key is a sign-in method** on a Techne account (lexicons techne.70–.78, `identity.defs#methodView` type
  `nostr`). It has a switch, **"Programs can sign in with this key"** (`programs`, `identity.manageMethods
  setPrograms`), off by default. Turning it on (or off) needs a fresh step-up by another of the account's methods, never
  by a key that programs use, and the account gets an email notice (`programsOn`).
- **A program's token** is fenced by the platform: it never reaches account security (`addExternal`, `setPrograms`,
  recovery codes, freezes), the account page, operator methods, or a link grant that writes an approval record
  (`ProgramRefused`, 403). The identity PDS finds the account for a key it has just checked a signature by
  (`manageMethods findKey`, which also answers whether programs may sign in with it).
- **The program sign-in is public** (techne.computer/docs/program-sign-in.html, read 12-01). A program asks the PDS
  for a challenge (`POST /oauth/program/challenge` with the app's `client_id`, the key and a scope), signs it as a Nostr
  event of kind 27237 (a NIP-98 event, 27235, is refused) that also names a DPoP key it made, and gets a standard OAuth
  token bound to that DPoP key (`/oauth/program/token`), good for an hour. The scope is the app's own or less, never
  identity, account or moderation. The person sees it on their account page as *‹app› · via key npub1…*; the token
  stops within a minute of the switch going off. Checked 12-01 with a made-up key against pds.techne.town
  (`tools/techne-dry-signin.ts`): our proof got 403 `access_denied` (the key is on no account), and the same proof as a
  NIP-98 event 400 `invalid_grant`, as the docs say.
- **Staging:** the Techne team runs one and gives accounts on it (the door's guide, "Testing"); there is no self-serve
  one. So the applet still runs against a local stand-in, now of the PDS's program sign-in too.

## Signing in on Techne's own page (the default since 12-22, T-1521)

Aaron, 12-22, approving the memo *Key-signed approvals and normal sign-in*: Techne opens with **its own sign-in page**,
and the key is an option. Techne's page already puts email and phone first, with passkey and key under "Other ways"
(techne.computer/docs/sign-in.html), and Parachute's client metadata for it is **live on production and staging**
(`https://parachute.computer/techne/client-metadata.json` and `…/techne/staging/…`, read 12-22: a native public client,
`redirect_uris: ["computer.parachute:/techne/callback"]`, `authorization_code` and `refresh_token`, DPoP-bound tokens,
every method below and the circles' space in its scope). So a person with only an email signs in, reads and posts; no
Nostr key is needed on the device (`key/needsKey.ts` no longer counts Techne).

- **Which way, per device** (`applet/techneRoute.ts`): what the person chose in **Settings → Applets → Techne**, or by
  default the key where this device holds one and Techne hasn't refused it (a device where the key route works keeps
  it, unasked), else the page. The first 403 `access_denied` to a key nobody chose moves that device to the page.
  **Use your key instead** and **Use Techne's sign-in page** switch; when the two ways are known to have signed in as
  different Techne accounts (each way's DID is noted), Settings says so first ("These are two different Techne
  accounts…", **Switch anyway** / Cancel), so two identities are never cross-wired quietly.
- **Rust does the sign-in** (`src-tauri/src/techne_oauth.rs`, apart from services.rs): the PDS's protected-resource
  metadata names its issuer, whose own metadata must name exactly that issuer, the return's `iss`, S256, ES256 DPoP,
  PAR, a public client, and this PDS among its resources, with its token, PAR and revoke endpoints on its own origin.
  Parachute's client file must list our return link and every scope word asked. The client id is one of the two
  known, each tied to its own PDS (`KNOWN`; a loopback stand-in is its own): no applet-supplied client id.
  Then PAR (with a nonce Techne asks for), PKCE S256 and a new ES256 DPoP key; **the system browser** opens Techne's
  page (`tauri-plugin-opener`, never a webview). The return comes in as a link (`computer.parachute:/techne/callback`,
  `links/LinksIn.tsx`, never `/open-link`): its `state` must be one started here, used once, under ten minutes old;
  `iss` must be the issuer, exactly; the code is traded with the verifier and the same DPoP key; and the PDS must
  answer who am I for the account the token names (`sub`), or nothing is kept.
- **Sealed on the device**: the tokens and the DPoP key's private half, together, AES-256-GCM under a secret this
  device made for it (key.rs `TechneSeal`: the OS keyring, or the Android Keystore; never a Nostr key), with the slot as
  additional data, in `techne-oauth.json` in the app's data folder. Changed, moved, or made under another secret: it
  doesn't open, and the applet asks to sign in again. Never on the web side, never in a vault or setup record, never
  logged.
- **One session per applet** (and instance). It starts with reading only (who am I, the read methods, and the circles'
  space when circles are ticked). **The first write** (after the person's Allow on the shell's sheet) signs in once more
  with that write added, and is held only once that came back; so Techne holds the line too. A held write whose
  session lacks it (`needs_scope`) shows **Sign in to Techne** again.
- **Each call** goes through Rust as before: the service as the shell declares it (`program::parse`), who am I or a
  method its scope names, the circles picked (`circle_ok`), a delete only of a post this applet made (kept per applet
  and account, `techne-oauth-posts.json`), and the session's granted scope must cover the method.
- **Renewal**: one at a time per slot; the new tokens are written (atomically) before use. A refresh token Techne
  refuses (reused, ended) clears the slot and the applet asks to sign in again; it is never tried twice.
- **Sign out** (Settings → Techne, *Sign out of Techne here*): deleted here first, then Techne asked to revoke. If
  Techne doesn't confirm, Settings says so with a link to the account page.
- **Signing out of a vault** does the same for that vault's applets (`sign_out_vault`, from `forget_hub`): each session
  is matched by the applet named inside its seal; Techne is waited for 5 seconds in all. The vault's sign-ins still in
  the browser are dropped, another vault's go on. With the last vault on the device both files go. If the key store
  can't be read (5 seconds), the vault is listed with **Clear again**. Turning one applet's Techne off doesn't end its session yet
  (`techne_oauth_revoke` has no caller).
- **Where the return can't land.** A Linux AppImage registers no link scheme: Sign in says so before any browser opens
  (*Install Parachute's .deb package, or use your key instead*). A browser tab has no native side and reaches no Techne,
  as before. The .deb, Android, iPhone and the Mac register `computer.parachute` (tauri.conf.json).
- **On the applet's screen**, with no session kept: **Sign in to Techne** (`views/TechneSignInStep.tsx`), whose press
  alone opens the page; while the person is in the browser it says so, with **Stop waiting**; once back, the applet
  starts again. *Or use your key instead* goes to Settings.
- **Said plainly (open, needs a live staging run):** the atproto spec lets a public client's session last two weeks
  before a fresh sign-in; whether Techne applies it is untested (the key route never asks). Whether Techne's ordinary
  route narrows a token to one circle (`…circle?skey=`), which the program door refuses, is untested: until then our
  app holds that line, as now. First version: accounts Techne hosts (the PDS is fixed per instance), no lookup of a
  person's own server. A sign-in started before Android stopped the app is forgotten with it: the return then says
  *start it again*.
- **Dedupe after T-1520:** this module seals with its own `Seal`; once T-1520's keyless services land in services.rs,
  the two sealed-token stores can share one helper.

## How an applet signs in with the key ("Use your key instead") (the applet never touches the key)

The applet never signs anything and never sees a token. It names Techne on its record; the shell talks to Techne for
it, as it talks to declared servers today ([SERVICES.md](SERVICES.md)): the frame keeps `connect-src 'none'`, and every
call goes through the shell.

1. **Once, by the person, on Techne:** add this key to their account as a sign-in method and turn on *Programs can sign
   in with this key*. That takes their other method (email, passkey). When Techne answers 403 `access_denied`, the
   applet's screen says so (key/TechneKeyStep.tsx, T-570): the key's ID (its npub) to copy, the account page
   (auth.pds.techne.town/me for techne.computer), and **Check again**, which starts the applet again once Techne lets
   the key in. A device with no key at all is offered one first, when the applet opens (key/KeyNeeded.tsx).
2. **The first call of a capability, by the shell:** it signs in as a program for that capability alone. It asks
   the PDS for a challenge with Parachute's `client_id` and the scope of that capability's methods
   (`atproto rpc:<method>?aud=did:web:techne.computer%23atproto_appview …`, `scopeOf`), signs the proof with the
   person's key on the native side, and keeps the token in memory while the app runs (an hour at most, Techne's), bound
   to a DPoP key made for it that never leaves the native side. So there is one token per applet per capability (and
   per key: a new key on the device signs in again), and **Techne itself holds each token to that capability's methods**: the
   shell's check (`checkCall`) is the first gate of two. A token for posting is asked for only after the person
   allowed posting; who am I has a token of its own that can do nothing else (`atproto` alone).
3. **Each call:** to the PDS with the token and a new DPoP proof; a platform method carries `atproto-proxy`, and the
   PDS sends it on to the AppView. The applet sees neither key nor token.
4. **Who am I:** `techne.me()` answers `{did, handle}` from the PDS's `com.atproto.server.getSession`.
5. **Parachute is one app on Techne.** Every applet signs in under Parachute's `client_id` for that Techne instance:
   `https://parachute.computer/techne/client-metadata.json` for techne.computer, `…/techne/staging/client-metadata.json`
   for its staging (`instanceOf`; the site's PR ParachuteComputer/parachute.computer#200, Aaron merges). Each lists
   every method in the table below with that instance's AppView DID, and the circles' space; the app's
   `tools/techne-client-metadata.ts` makes both. It names the app and grants nothing: each token is still bound to the
   person's key and their switch. Techne sees "Parachute", not each applet; which applet may do what is the shell's
   to hold, and the token's scope backs it.
6. **The shell is the only gate on which app the key signs in to.** Techne has no way to hold a key to some apps or
   scopes (Lucian, 12-01: "if you're using nostr login it's up to you to only log into the right apps with that key").
   So the key never leaves the native side, and Rust signs a proof only for a program service the shell declared, with
   Parachute's client_id. **Ending one applet** is the shell's too: Rust keeps an applet's tokens only while it has a
   session open, and drops them (and their DPoP keys) when its last one closes: Revoke here does at once, a Revoke on
   another device once this device has read it and every frame of that applet here has closed;
   it never signs in for it again unless it runs again, allowed. A token already given lasts at most its hour on
   Techne, unusable without its DPoP key (there is no refresh: a new sign-in is the only way on). Test:
   `techne_program.rs` "a new sign-in after its last session closed". The person's switch on Techne ends every applet at once.

### Techne instances

| `at` | PDS | AppView DID (`atproto-proxy`, each `rpc:` scope's `aud`) | client_id |
|---|---|---|---|
| `https://techne.computer/` | pds.techne.town | `did:web:techne.computer` | `…/techne/client-metadata.json` |
| `https://beacon-staging.gitcoin.co/` | pds.beacon-staging.gitcoin.co | `did:plc:3kq2zbktb5riq7mof3noi5n7` (on its own PLC, plc.beacon-staging.gitcoin.co) | `…/techne/staging/client-metadata.json` |
| any other (a test's stand-in) | itself | `did:web:<its host>` | `<at>client-metadata.json` |

Read from each AppView's own DID document (12-01): staging's `/.well-known/did.json` names a did:plc, not a did:web,
so the DID can't be made from the host. A new instance is a row here and a file on the site.

## The declaration (`fields.techne`)

```json
"techne": { "at": "https://techne.computer/", "can": ["read", "post", "follow"],
            "circles": [{ "id": "did:plc:…", "name": "Garden" }] }
```

- `at`: the AppView's origin (https; http only to `localhost`/`127.0.0.1`, for building and tests). Accounts on
  techne.computer sign in at pds.techne.town (`pdsOf`); a test's stand-in is its own PDS. Never a Parachute
  hub (the same check as services). Normalised as a service's url.
- `can`: the capabilities it may ask for, each once, from the table below. Unknown words refuse the whole declaration
  (the applet opens, reaches nothing on Techne, and its settings page says why).
- `circles` (with `read` or `post`): the circles it works in, 1 to 8, each its collective's DID and the applet's name
  for it (shown quoted, as its own word). The person ticks which of them it may use, on its card; see Circles.
- An applet in someone else's vault gets no Techne, as it gets no services.
- **Techne is not a service.** A `services` entry whose origin is the applet's `at`, or a Techne origin the shell knows
  (`techne.computer`, `techne.town`, `pds.techne.town`), is refused at parse. Otherwise an applet could declare the
  AppView as a plain NIP-98 service and get every call signed, past the capabilities. (A Rust probe for an AppView,
  as for hubs, is the next step; see Left.)

## The capabilities

Each capability is a fixed list of methods **in the shell**, not in the applet. A method that isn't on a list is never
signed, for any applet: default deny.

| Capability | The card says | Methods (spike in bold) | Granted |
|---|---|---|---|
| `read` | **Read what you see on Techne at techne.computer as you, and the circles you tick** | **`social.scenius.getProfile`**, `pub.techne.draft.query.listRecords`, `query.getRecords`, `query.countRecords`; in a circle ticked: **`social.scenius.listCirclePosts`**, `getCircleThread`, `listCircleProfiles` | on the card (Allow), circles ticked there |
| `post` | Post as you in the circles you tick (and delete what it posted) | **`social.scenius.createCirclePost`**, **`social.scenius.deleteCirclePost`** (only a post this applet made: see Circles) | asked the first time |
| `follow` | Follow people as you (anyone can see who you follow) | **`social.scenius.offerConnection`** | asked the first time |
| `profile` | Change your Techne profile | `social.scenius.putProfile`, `putCircleProfile`, `deleteCircleProfile` | asked the first time; Parachute PIN each time, if set |
| `ask` | Post asks for help as you | `social.scenius.createAsk`, `deleteAsk` | asked the first time |
| `private` | Keep its own private notes on Techne (its app space) | `permissioned.*` in its own space only | asked the first time |
| `message` | Direct messages | none yet: Techne has no direct-message method (`list_methods` "message", 11-23) | |

**Never, for any applet:** account and sign-in methods (`identity.*`), deleting the account, writing as a collective
(`identity.writeAsCollective`), publishing a type (`registry.publishType`, a public act with its own rate), link
tokens and phone holds, blocks, moderation and operator methods. Techne itself already refuses several of these to a
program; the shell refuses all of them first.

Only `read`, `post` and `follow` are in the spike. The rest are the plan; each needs its card words tested and, for
`profile`'s Parachute PIN, a Rust gate keyed on the method (as `join` ops are keyed on a body field today).

## Circles

A circle's posts are private: in Techne's spaces, a token reaches a circle only with a `space:` scope for it (an OAuth
grant that names none reaches no space: techne.computer/docs/private-space). Lucian (12-01): an app asks for "a subset
of what an app registers in its client json … to have access to two circles specifically you'd use
`space:pub.techne.draft.space.circle?skey=did:plc:circleA`". The program door, tried on staging (12-01), takes a scope
word only as the client metadata lists it: `…circle?skey=<one circle>` is refused (400 `invalid_scope`) under
`…circle?authority=*`, `…circle`, `…?skey=*` and `space:*?authority=*`, and taken only when listed itself. A public
file can't list each person's circles. So:

- Parachute's file lists every circle (`space:pub.techne.draft.space.circle?authority=*`), and **the shell narrows**.
- The applet names its circles (`circles`); **the person ticks them on its card** (*Which of your Techne circles may it
  use?*, «Garden»); Allow needs one (an applet that names circles is about them; one that reads only public things
  names none). The card starts from the circles its last approval held. The ticked set is signed into the applet's own approval (`circles`, beside
  `vaults`, and in the asks' hash), so only the person's key can widen it and every device reads the same.
- **Circle methods have a token of their own** (`techne-read-circles`, `techne-post-circles`), asked for only when
  something was ticked; the token for public reads (`techne-read`) has no `space:` scope and reaches no circle.
- **Rust holds every call on a circles token to the circles the shell declared** from the signed approval
  (`program.rs circle_ok`: the GET's `collective`, or the POST body's, once, one of the service's `circles`), whatever
  the applet sends. Rust doesn't read the approval itself: the shell's web side declares the services, as for every
  service (Left). The web side checks first, with the
  applet's words: a circle its card doesn't name is `out_of_scope`, one not ticked `not_granted`.
- **Delete what it posted, nothing else.** Techne's `deleteCirclePost` deletes any of the person's posts in a circle,
  and there is no session-held delete upstream (Lucian: "it's lexicon based and that has no concept of sessions").
  Rust keeps each post an applet made (`collective rkey`, per applet and key, on disk) and sends a delete only for one
  of those; once deleted it is forgotten. Test: `techne_program.rs` "deletes only what it posted" (another applet, a
  post it didn't make, a second delete: all refused before Techne hears of them).
- **A post is known by its author and rkey, never its uri.** On staging (12-02) `createCirclePost` answered
  `at://<did>/pub.techne.draft.post/<rkey>` and `listCirclePosts` named the same post `at://<did>/coop.lexicon.post/<rkey>`.
  The applet, the staging run and Rust's delete check (collective and rkey) match that way; the stand-in lists posts
  under the other collection so a test catches a uri match.
- Changing which circles: Revoke, then Allow with other ticks (a Change line like a vault pick's is Next).

## Read on the card, each write at first use

- **The card** says, under *Act as you on Techne*: *As you on Techne at techne.computer (your key): reads what you see
  there, and the circles you tick.* (no circles declared: *no private circles*) and, under *Ask before it acts as you*:
  *Asks you first, once, before it can post as you in the circles you tick (and delete what it posted), or follow
  people as you (anyone can see who you follow) at techne.computer.* Then the circle ticks. Allow grants what the card
  says: read, in the circles ticked. When the applet also declares a server, a stressed line says *What it reads on
  Techne, the circles you tick too, could reach mail.example*. The declaration is part of the grant's key (`grantKey`) and the asks' hash, only when declared,
  so every grant and approval made before holds.
- **The first write** of a capability needs a **tap in the applet** (as an approval does, `useTaps`), then the
  shell's own sheet: *«Techne» wants to post as you on Techne. In the circles you ticked at techne.computer, using your
  Techne account. It can delete only what it posted. Once you allow it, it does this without asking again. Take it back any time in Settings → Applets.*
  **Cancel** / **Allow from now on**. Without a tap the call is refused, so an applet can't raise the sheet on its own.
  Cancel refuses this call and asks again at the next tapped one.
- **Allow signs an approval naming exactly that capability.** It is the same signed approval as an applet's
  ([APP-RECORD.md](APP-RECORD.md)): kind 30479, signed in Rust after this device's level for approving (the unlock by
  default, the Parachute PIN if set), written to the home vault, read by every device, checked by `decide`. Its subject is
  the applet's with the record `<record id>/Posting on Techne` (one name per capability), so it lives beside the
  applet's own approval (`Parachute/Approvals/<host>/<vault>/<record id>/Posting on Techne`) under a name Vault shows; its `code` is the applet's code hash and its `scope`
  is `techne:<capability>:<n>:<the applet's asks hash>`, where `n` is the number of the applet's own approval it was
  given under. So: it covers that one capability; changed code or a changed card ends it (the next write asks again);
  Revoke then Allow of the same version makes a new applet approval, so a write given before doesn't come back; the `d`
  tag and subject stop it standing in for another applet or another capability; and the per-device floor stops an
  older one being put back after a taking back.
- **Why its own record and not a field in the applet's approval** (ACCESS.md proposal 5 puts the vault pick in the
  applet's approval): granting or taking back one capability never rewrites the applet's own approval, so it can't
  race an Allow on another device, and an older build that rewrites the applet's approval drops nothing. The asks'
  hash of the applet stays as it is. Proposal 5's pick could use the same shape (`<record id>/Vaults`), and then the
  two mechanisms are one.
- **A browser tab** has no key, so it reaches no Techne at all. A device that holds the key but doesn't sign approvals
  (its home is someone else's) keeps a grant on the device only, bound to the grant's key and when it was allowed, so a
  Revoke and Allow there starts afresh too.

## Taking it back

Settings → Applets → the applet: one line per capability it holds, *Posts as you on Techne · Take back*. Take back
signs a taking back of that capability's approval (`approved: false`; the unlock, never the PIN) and drops the
device's copy. The shell reads the grant at **every** call, not once per session, so the next write in a running
applet asks again. Revoking the applet ends every capability with it (their code and asks no longer match an allowed
grant, and the applet doesn't run). On Techne, the person can also turn *Programs can sign in with this key* off: that
ends every applet's reach at once, from any device.

## Threat model

What we defend: the person's key, their Techne account (identity, posts, connections, private data), and what their
vaults hold. Who might attack: an applet's code (anyone who can write its record), the AppView or something between,
other applets, a vault writer (an AI with a key to the home), someone holding the unlocked phone.

| Threat | What stops it |
|---|---|
| An applet reads the key or a token | The native side signs; the frame never holds the key or a token (SERVICES.md). The token is bound to a DPoP key that can't be exported, so a copy of it is useless elsewhere (test: "a token lifted to another DPoP key is refused"). |
| An applet writes with only read granted | The shell checks the method against the capability table and the grants it holds at every call; a write without its grant raises the ask, and with no tap is refused. Test: `techne.test.ts` "no write without the grant". |
| A grant for one capability used for another | Each method belongs to one capability; a `post` grant passes `createCirclePost` and nothing of `follow`. The signed approval names one capability in its subject, `d` tag and scope; an edited one fails its signature. Tests: "a grant is scoped to one capability". |
| An applet calls a method nobody listed (delete the account, write as a collective, change sign-in methods) | Default deny: not in the table, never signed. Techne refuses most of these to a program too. Test: the AppView never sees the call. |
| An applet declares the AppView as a plain NIP-98 service, to get every call signed | Refused at parse (Techne origins aren't services). Left: a Rust probe of an origin for an AppView, as for hubs. |
| An applet raises the ask over and over | The sheet needs a tap in the applet, one sheet at a time, and a tap pays for one ask. |
| A taking back is undone by putting back the older approval | The per-device floor refuses an approval numbered before one it has seen (`approvalStore.ts`). Test: "revocation". |
| A vault writer (an AI with write on the home) grants a capability | It has no key, so it can't sign an approval; a forged one fails `decide`. It can delete one: the applet asks again (the narrow side). |
| Changed code keeps the grants | The capability approval names the code hash and the asks hash: changed code asks again for each write. |
| A signed request is replayed or lifted to another call | The sign-in proof names the challenge (used once), the server, the app and the DPoP key; each request's DPoP proof names its method and URL, the token and the server's nonce. |
| An applet reads the circles ticked and sends them to a server it declared | It can, as it can with its notes: that is what a server is. The card says so on a stressed line naming each host (`techneOutLine`). Test: "the card". |
| An applet names a server of its own as `at`, to get signatures | It gets a sign-in proof for its own server only: the proof names that server's URL and host, the challenge and a DPoP key, so it can't be used at Techne. The card names the host. |
| Revoke, then Allow the same version, revives the old writes | The capability approval names the applet approval it was given under (`n`); a new Allow is a new one, so each write asks again. Test: "Revoke the applet, then Allow the same version again". |
| `post` used to delete the person's other posts | Rust sends `deleteCirclePost` only for a post that applet made with that key (kept on disk); anything else is refused before it leaves. Test: `techne_program.rs` "deletes only what it posted". |
| An applet reads or posts in a circle the person didn't tick | Its circle calls go on a token of their own, and Rust sends one only naming a ticked circle (`circle_ok`). The token itself reaches every circle (Techne's program door takes no narrower word), so this is the shell's gate alone. Tests: `techne_program.rs` "a token does only its capability's methods", `techne.test.ts` "a circle call goes only to a circle … ticked". |
| The AppView, or something between, lies or listens | https only (http to this device for building); no redirect followed; no cookies; the token is asked for only at the server the challenge was asked of. A forged `getSession` misleads only what the applet shows. |
| Someone with the unlocked phone grants a capability | The device unlock (or Parachute PIN) to sign it, as approving code. For `profile`, the Parachute PIN each time (planned). |
| Every applet on a lost phone keeps acting on Techne | Turn *Programs can sign in with this key* off on Techne, from any device: one switch ends it. |
| A forged or mixed-up return from Techne's page (CSRF, two sign-ins crossed) | `state` is random, started here, single use, ten minutes; `iss` must equal the issuer exactly; PKCE makes a code from another sign-in useless. Tests: `tests/techne_oauth.rs` "a return with the wrong or no issuer…", "a code from another sign-in fails PKCE". |
| Another server poses as Techne, or Parachute's client id is sent to it | The client id names its own PDS (`KNOWN`); the PDS names the issuer and the issuer must name itself and this PDS; token endpoints on the issuer's origin. Tests: `techne_oauth.rs` "metadata that names another server…", "a sign-in is for Parachute's client at its own PDS". |
| The token comes back for an account the PDS doesn't hold | Who am I with the new token must answer that same DID, or nothing is kept. Test: "…an account the pds doesn't hold is refused". |
| The sealed tokens are read or changed on disk | AES-256-GCM under this device's own secret, the slot as additional data: changed, moved or another device's, it doesn't open, and nothing is sent. Test: "…a tampered store fails closed". |
| A refresh token is replayed | Techne refuses it; the slot is cleared and never tried again. Test: "a refresh token Techne refuses clears the slot". |
| Another Android app takes the return link | PKCE: a code without the verifier is useless. Verified https return links would stop a pretender too (Left: before a wide release). |
| A compromised web side of the shell | Out of scope, as in SERVICES.md: it already holds vault tokens. Rust holds what it can: a program service's scope is sign-in and named platform methods of one AppView, and each request goes only to who am I or a method its token's scope names (`program.rs`; test: `techne_program.rs` "a token does only its capability's methods"). Which capabilities an applet has is still the web side's. |

**Left, said plainly.** A token for circles reaches every circle the person is in, on Techne's side: the program door
takes no narrower `space:` word than the public file lists (Circles). Which circles an applet may use is the shell's
gate alone, in Rust; a narrower token waits on Techne's program door matching scopes as a subset (Lucian's words), or
on the person's own token minted per circle. The token for public reads names no `space:` scope, so on Techne's
side it reaches no space at all. The capability check runs in the shell's web side; Rust
signs in for the scope the web side declares, if it is sign-in and platform methods only, and sends each request only
for a method in it (Techne refuses any scope beyond Parachute's own metadata). An applet's own `services` can't declare
`auth: "program"` (the web side's parse refuses it); Rust can't tell the shell's Techne broker from an applet's, as it
can't tell any service's origin from the web side's word. Techne's hosts are a fixed list, so a
staging host or an alias of the AppView declared as a plain service isn't caught until Rust can probe an origin for an
AppView. Ending one applet's sign-ins is the shell's (it drops the tokens and never signs in again for it); a token
already handed out lives until its hour ends, as Techne offers no revoke of one program sign-in. After Allow a write goes without asking (that is the grant); each signed request is in the applet's signing
log. A device that never saw a taking back takes an older approval put back in its place, as with every approval
today; deleting one only makes the applet ask again. Before each write the capability's approval is read from the home
vault itself, not the copy kept of it, so a taking back on another device counts at once; offline, no write goes.
Settings lists what this device has seen held: a capability allowed on another device shows here once the applet
uses it here. While a device can't read the applet's own approval (its hub unreachable), the applet runs by that
device's Allow and its capabilities are that device's. A `services` entry on any Techne host is refused, for every
applet, `fields.techne` or not. One key for Parachute and Techne links the two (Aaron's choice, 11-18).

## Next (not in the spike)

1. **Rust, what's left:** the program sign-in is native since 12-01 (`program.rs`: the 27237 proof signed by the key,
   an ES256 DPoP key kept in memory, one token per applet per capability, each request held to its token's scope, the
   token never crossing to the web side). Left: the capability table itself in Rust (which capability the person
   allowed is the web side's word); a probe that refuses an AppView origin as a plain service; the approval prompt in
   words of the capability; the Parachute PIN gate for `profile`.
2. **Parachute's client metadata:** live on production and staging (parachute.computer#200 merged; both files read
   12-22). Both the key route and Techne's own page sign in under it.
3. **Change which circles** from Settings and over the applet (a Change line, as a vault pick has), not only by Revoke
   and Allow again; and the person's own circles offered by name, once a program can list them.
4. **From the Techne team (answered 12-01, Lucian):** space scoping is the 0016 shape and an app asks a subset of its
   client metadata; no platform way to hold a key's sign-ins to some apps; no session-held delete. Still to ask: whether
   the *program* door will match `space:` words as a subset (today it matches them as written), so a token can be one
   circle's.
5. **Settings → Techne:** built 12-22 for the way in (page or key), the accounts each signed in as, and sign out. Left:
   the key's ID (npub), whether Techne lets programs sign in with it (a signed `getSession`), and the account page link
   always shown.

## The spike (PR to next)

- `src/applet/techne.ts`: the declaration, the capability table, the card lines, the grant-key part, and the one check
  (`checkCall`). `src/applet/techneGrants.ts`: the grants each applet holds: signed approvals on a device with the key,
  the device's own store without. `src/applet/modules/techne.ts`: `techne.me()` and `techne.call(method, {params,
  input})` for the frame. The shell opens a broker of its own with one service per capability (`auth: "program"`, which
  an applet can't declare or name), so `services.fetch` never reaches Techne. `src/services/programSignIn.ts`: the
  sign-in itself, pure. Kit level 8.
- `e2e/fixtures/techne-minimal.tsx`: minimal fixture applet that reads your profile and circle posts and posts/deletes in a circle.
- `e2e/services/techne.ts`: a local PDS and AppView in one: the program sign-in as documented (challenge, 27237
  proof, DPoP nonce, token scope) and the real method shapes, with a key-to-account table and the `programs` switch.
  `src/services/programSignIn.test.ts` runs the sign-in against it over HTTP. `e2e/service-techne.spec.ts`: the card, read, the first
  Post's sheet, the post landing, a second capability still asking, a method nobody listed never reaching the AppView,
  and Take back.
- `src-tauri/src/program.rs` (12-01): the same sign-in on a device. The services broker takes `auth: "program"` with
  its `program` ({client, scope, proxy}), checks it, and for each request signs in when the applet has no live token
  for that service, then sends with the token and a DPoP proof (ring, ES256); the door's own refusal comes back as the
  answer (403 `access_denied`: turn the switch on). Each proof is a line in the applet's signing log.
  `src-tauri/tests/techne_program.rs` runs it against the same stand-in (`e2e/services/techne-serve.ts`, with bun):
  one token per applet per capability and per key, kept across sessions, the nonce moving, the token ending, two calls
  signing in once, the switch going off, and a token never used past its scope.

## Gemini Neon's outside read (11-23, from the text only)

Verdict on the model: "change it" (the shape is right; three flaws). On a separate record per capability: "yes, it is
the right call". What it raised, checked against the code, and what became of it:

- **Revoke then Allow of the same version revived old writes** (the approvals named only the code and asks). True;
  fixed: the capability approval names the applet approval it was given under. Test added, red without the fix.
- **`post` said "delete those posts", but `deleteCirclePost` deletes any of the person's posts.** True; `post` is
  creating only now, and `delete` is its own capability (planned).
- **What `read` sees (private circles) could leave through a declared server, and the threat model didn't say.** True;
  the card now says it on a stressed line, and the table has the row.
- **The words:** the card now says "your private circles included" and "Will ask you once before it can …"; the sheet
  says Allow lasts ("Once you allow it, it does this without asking again") and the button reads **Allow from now on**;
  "using your Techne account" replaces "signed with your key" on the sheet; "follow" replaces "connect"; npub reads
  "your key's ID".
- **Move the method check into Rust, and lock down Techne origins** (its first change): agreed, now first under Next;
  not in the spike. The fixed host list is named as a gap.
- **Prefer a scoped per-applet token to NIP-98 per request**, only if Techne can narrow it: written into the sign-in
  section and the questions for the Techne team.
- **`at` as a signing oracle:** not taken. (12-01: with the program sign-in, the proof names the server's URL and
  host, the challenge and a DPoP key, and the shell asks for the token only where it asked for the challenge, so a
  proof made for the applet's own server can't be used at Techne.) Said in the table.
- **A vault writer hiding a taking back:** partly. Deleting a record only makes the applet ask again; putting an older
  one back works on a device that never saw the taking back, as for every approval today. Said under Left.
- **Single key, links identities:** Aaron's decision (one key, 11-18); left as is, said under Left.

**Subtract.** 12-01: the assumed NIP-98 signing of Techne requests is gone (the stand-in refuses it, as Techne
does); the program sign-in replaces it. This adds a word beside `services` rather than a second broker: it reuses the services
broker, and the capability approvals reuse the applet approval (kind, signing,
floor, `decide`). It replaces nothing today (applets had no Techne). If proposal 5 is built with the same per-record
shape, there is one way to sign a narrower grant for an applet; if it is built as a field in the applet's approval, one
of the two should move to the other's shape (Aaron's call).
