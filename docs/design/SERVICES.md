# Services: applets that talk to servers, and the shell that signs for them

An applet is client code in a vault (one record, [WRITE-AN-APPLET.md](../WRITE-AN-APPLET.md)). Until now it could reach
only its own vault. Many applets need more: rooms on a Buzz relay, mail behind a gateway, a Matrix homeserver. This is
how an applet says which servers it needs, how the person allows it, and how the shell talks to those servers for it
without the applet ever holding the person's key or a secret.

## The shape

1. **The applet declares its services** in `fields.services`, beside the manifest (the manifest is the Uni app's
   contract 2, strict and shared, so it takes no new key; `app` and `opens` sit beside it the same way).
2. **The card lists them.** Each service is a line: where, as whom, what it may sign there, and that what it reads
   could reach that server. The services are part of the grant's key, so a new service, a changed address or a new
   kind asks again. Changed code asks again, as now.
3. **The shell does the talking.** The frame keeps `connect-src 'none'`: an applet still has no network. It asks the
   shell, through the kit, for a request or a relay subscription to a service it declared. The shell checks the grant,
   adds the auth the declaration names (built and signed by the shell, never handed over), and passes the answer back.
4. **The key and the secrets never leave the native side.** Signing, sealing and signed HTTP run in Rust
   (`src-tauri/src/services.rs`). The web side of the shell decides (which applet, which service, which call) and
   registers each allowed applet's declaration with Rust for its session; Rust checks every call against that
   registration again, builds every auth event itself from what it is actually sending, and refuses any kind the
   service didn't declare, and any kind on its own deny list (below) whatever was declared.
5. **What was signed is written down** by Rust, as it signs, in a log the person reads on the applet's settings page.

## The declaration (`fields.services`)

```yaml
services:
  - id: rooms                    # what the code calls it: short kebab-case, unique in the list
    kind: nostr-relay            # nostr-relay | http
    url: wss://relay.example     # relay: a ws(s) URL; its origin (https) is also its media server
    publish: [9, 7, 40003, 5, 20002]   # relay: event kinds it may ask the shell to sign and publish, as you (not on the deny list)
    media: true                  # relay: upload and read files on the relay's media server (Blossom)
    private:                     # relay: its own private notes there, sealed to your key (NIP-44 to self)
      - { kind: 30078, d: "read-state:", t: read-state }
  - id: mail
    kind: http
    url: https://mail.example/mail/    # an https origin and a path prefix ending in /
    auth: nip98                  # http: none | nip98 (each request signed as you) | token (a token the shell keeps) | oauth2 (sign in on its own page)
  - id: people
    kind: http
    url: https://msg.example/msg/v1/people/
    auth: nip98
    methods: [GET]               # http, optional: the only methods it may send (absent: any of the six)
  - id: door
    kind: http
    url: https://door.example/msg/v1/
    auth: nip98
    notify: { detail: sender }   # http, optional: the door pushes to this phone (below)
  - id: chat
    kind: http
    url: https://matrix.example/_matrix/client/v3/
    auth: oauth2                 # the person signs in on the server's own page (below, "Signing in with OAuth")
    methods: [GET, PUT]
    oauth: { issuer: "https://account.matrix.example/", scope: ["urn:matrix:client:api:*", "urn:matrix:client:device:{device}"] }
```

(The shell's own Techne services sign in one more way, `program`: Techne's program sign-in, in Rust (`program.rs`,
[TECHNE.md](TECHNE.md)). An applet can't declare it.)

Rules, strict like the manifest. An unknown key, a hidden character or an over-long value refuses the whole list (the
applet still opens, and reaches no service; its settings page says why):

- At most 6 services. `id`: kebab-case, 40 characters, unique.
- `url`: `https:` / `wss:`; `http:` / `ws:` only to `localhost`, `127.0.0.1` or `[::1]` (a server on this device, for
  building and tests: the card says "on this device"; a hub on this device is caught by the probe below like any other). No user,
  password, query or fragment; no raw `.`/`..` or encoded `.`, `/`, `\`, `%` in the path. Normalised (lower-case host,
  trailing dot dropped, default port dropped, IDN as punycode) before it is shown, keyed or used.
- **Never a Parachute hub** (see "Hubs are not services" below), and never Techne: its AppView is reached only through
  `fields.techne`, one capability at a time ([TECHNE.md](TECHNE.md)).
- `publish`: the kinds the applet may have signed there, at most 16, each once. The manifest is the declaration: the
  shell signs any kind its service lists and no other, and the card names each one. Nine have words, and some rules of
  their own:

  | Kind | The card says | Extra rule |
  |---|---|---|
  | 9 | messages | |
  | 7 | reactions | with `rooms`: the event it reacts to is in one of them |
  | 40003 | edits of your messages there | with `rooms`: the event it edits is in one of them |
  | 5 | deleting your own events of the kinds it posts there | only `e` (and `h`) tags; each target must be an event of the person's, of a kind this applet may publish and not room admin (9000, 9002, 9007), read from this relay before the shell signs |
  | 20002 | typing | |
  | 30023 | articles (it can replace yours) | the one addressable kind an applet may declare (below); a new one with the `d` of an article the person wrote elsewhere replaces it |
  | 9007 | make rooms | NIP-29: the relay makes the room, with the person as its admin. Not with `rooms` (a new room's id isn't one of them): such a declaration is refused whole |
  | 9000 | add people and set or take away their roles, admin included | NIP-29: in the room its one `h` tag names (with `rooms`, one of them); the relay takes it only from that room's admins |
  | 9002 | change a room's name, who can see and join it, or whether it is archived | NIP-29: as 9000 |

  Room admin (9007, 9000, 9002) is said on a line of its own, never as posts, and stressed: "manage rooms as you there:
  make rooms; add people and set or take away their roles, admin included; and change a room's name, who can see and join it, or whether it is archived" (with `rooms`,
  "there, only in «Garden» (garden), named by the applet"); the card's face says "Manages rooms as you on <host> (your
  everyday key): …". None removes a person, a post or a room, and the relay takes each only from someone allowed to.
  "Admin included" is said because 9000 sets a person's roles whole: it can take admin away from another admin, and an
  admin it makes (any key) may then do what the applet can't: remove people, delete posts or the room. The
  rest of running a room stays denied (below): removing someone (9001), deleting others' posts (9005), deleting a room
  (9008), invite codes (9009). An app before level 20 refuses these kinds, and with them every service the applet
  declares, so an applet that declares one says `needs: 20` (VERSIONS.md; `scripts/check-applet.ts` asks for it).

  Any other kind is said by its number: "kind 1 and 1111 events".

  **Where posts go.** Only the room kinds (9, 7, 40003, 5, 20002) stay in rooms: a room relay files them by their `h`
  tag, so with `rooms` the card says "only in «Garden»" for them. Any other kind goes anywhere on the relay, whatever its
  tags: Buzz keeps a note (1), an article (30023), a git patch (1617–1621) and other global kinds outside every room
  (`is_global_only_kind`), and a relay without rooms scopes nothing. The card says those on a line of their own,
  "post as you anywhere there". The shell still asks every event of an applet with `rooms` to carry one of them.

  **Kinds the shell never signs** for an applet, declared or not (`DENIED_KINDS`, `DENIED_RANGES` and the ranges'
  exceptions in `src-tauri/src/services.rs`, mirrored in `src/applet/denied-kinds.json`; a Rust test holds the two
  together, and a web test that every exception has words on the card). A declaration that names one is refused whole,
  and Rust refuses the kind again at each call. Each would hand over the person's identity, their money, an authority
  they hold, or one of the shell's own protocols, or say something in their name the card can't put in words:

  | Kinds | What they are |
  |---|---|
  | 0, 3, 8 | the profile, the contact list, a badge award |
  | 4 | a direct message (NIP-04): the applet can't encrypt it, so it would go out as plain text under their name |
  | 41, 1985 | a channel's metadata, a label: the person's say over a channel, and their judgement of others |
  | 443, 1776, 1777 | an MLS key package (a key others' encrypted groups would invite as the person) and key migration |
  | 3063 | a software release: a download others install because the person signed it |
  | 13, 1059 | seals and gift wraps: the shell's sealed approval answers travel in these |
  | 62 | a request to vanish: asks relays to delete everything the person posted |
  | 2022, 7374–7376, 9321, 9734, 9735 | coinjoins, Cashu wallets, nutzaps and zaps: money |
  | 1021, 1022, 5000–7000 | bids and paid jobs (NIP-90): money owed |
  | 1630–1633 | a git maintainer's status on a patch or issue |
  | 4550 | a community moderator's approval |
  | 9000–9099, except 9000, 9002, 9007 (above) | running a room or a relay: NIP-29 removing members (9001), deleting others' posts (9005), deleting rooms (9008), invite codes (9009) and the rest of the range; Buzz's relay membership (9030–9033), archiving of an identity (9035, 9036) and moderation (9040–9044: ban, timeout) |
  | 10000–19999 | replaceable settings every Nostr app reads, replaced whole: relays (10002), mutes, DM relays, file servers, wallet connect (13194), Buzz agent profiles |
  | 20000–29999, except typing (20002) | sign-ins and acting for the person: relay AUTH (22242), NIP-98 HTTP auth (27235), Blossom auth (24242), remote signing (24133), wallet connect (23194–23197), Buzz pairing (24134) and identity binding (24243), NIP-43 joins (28934–28936) |
  | 30000–39999, except articles (30023) | addressable events: each replaces the person's own of that kind and `d`, whichever app made it, and other apps read many as settings or authority: follow and bookmark sets (Buzz's shared compute reads 30003 as where a member serves its model), private notes (30078, signed only sealed through `private`), Buzz's agents, workflows and push leases, markets and listings, git repositories (30617, 30618), MLS key packages (30443), sites, communities, wallets, trade orders. Opened one kind at a time, with words for the card |
  | 30479, 30480 | an approval of a security change and the person's key list (APP-RECORD.md, KEYRING.md): named, inside the range as well |
  | 40000–49999, except edits (40003) | Buzz's commands, signed as an order: DMs opened and members added, agent jobs, workflows and their approvals (46030, 46031), admin (48000s), and the shell's approval desk (46040–46042) |

  When it wasn't clear whether a kind was dangerous, it is on the list. A later version takes one off when an applet
  needs it, with words for the card.
- An event an applet publishes may not carry auth-shaped tags (`u`, `method`, `payload`, `challenge`, `relay`, `server`,
  `expiration`), so a post can't be lifted and sent as a sign-in elsewhere. At most 100 tags, 64 KiB of content. The
  shell sets `pubkey` and `created_at`.
- `private`: at most 2 entries, each `kind: 30078` (application data), a `d` prefix (1–40 characters, ending in `:`),
  and a `t` tag word. The applet can't publish or unseal anything else addressable.
- `auth` only on `http`; a relay always signs in with NIP-42 (the shell answers the relay's challenge itself).
  `media`, `private` and `publish` only on `nostr-relay`.
- `methods` only on `http`, and optional (T-676): 1 to 6 of `GET`, `HEAD`, `POST`, `PUT`, `PATCH`, `DELETE`, in any ASCII
  case, made upper case, each once, sorted. A request by any other method is `out_of_scope` in the broker and again in
  Rust, before any unlock or Parachute PIN is asked and before anything is signed or sent. With `approve` or `join`, it
  names a method besides GET and HEAD (those ops go in a body). Absent, any of the six, as before. A read-only lookup declares
  `methods: [GET]` (or `[GET, HEAD]`), and its card says so. Part of the grant's key only when present (sorted), so a
  grant made before it holds and widening `[GET]` to `[GET, POST]` asks again. An app before 12-09 refuses a
  declaration with `methods` whole (an unknown key), so an applet that declares it says `needs: 17` (VERSIONS.md).
- `notify` only with `auth: nip98` on `http`, and optional (T-668): `{ gateway?, detail? }`, `{}` included. `gateway` is
  read like the service's url (https, or http to this device; a prefix ending in `/`; never a hub) and is `<url>push/`
  when absent. `detail` is how much a push may say: `none`, `sender` (the default) or `preview`. Words ride only where
  the sender is the source: a `gateway` on another origin than the service's url is refused unless it says `detail:
  none`. Acted on since T-668 1.3: it is on the service, its card says it ("Tell you about what's new there, even when
  Parachute is closed, through <gateway>: <what it may say>", and, stressed, "<gateway> gets your public key and where
  to reach this phone"), and it is part of the grant's key only when declared (a grant made before it holds; adding or
  changing it asks again). The door becomes a sender (below, "Senders: doors and vault homes"). `services.ts`
  `httpNotifyOf` and `services.rs` `http_notify` read it the same, held to one list of cases
  (`src/applet/http-notify.json`). An app below level 17 refuses the declaration whole, so an applet that declares
  it says `needs: 17`.
- `oauth` only with `auth: oauth2` on `http`, and required there: `{ issuer, scope }`. `issuer` is the server's own name
  for its sign-in, written plainly (https, or http to this device; never a hub, never Techne); it is compared letter for
  letter. `scope` is 1 to 16 plain words, each once; `{device}` in one stands for a random id made at each sign-in.
  `atproto` and `transition:` words are refused: they sign in to a personal data server, which is Techne's sign-in. Part
  of the grant's key (issuer, and scope sorted), beside the url and `methods`. `services.ts` `oauthOf` and `oauth2.rs`
  `parse` read it the same, held to one list of cases (`src/applet/http-oauth.json`). An app below level 26 refuses the
  declaration whole, so an applet that declares it says `needs: 26`.

**Whose vault.** An applet in someone else's vault gets no services, whatever it declares (as with `app`,
`discovery.ts`). A component embedded on a page (EMBED.md) gets none in this version. A component an applet imports
runs in the applet's frame, with its services; its code is in the code hash, so a changed import asks again.

**Not here: another vault by URL.** An applet reaches the vault its record lives in (`access`, `vault: here`). A
second vault needs its own sign-in (per-vault tokens, ONE-SIGN-IN.md), which the shell holds for the vaults this device
has; that is a vault rule, not a service, and vault routes are on hub origins, which services refuse. It is left for a
later step with its own mechanism. The first applets don't need it: rooms and mail talk to their servers, journal
and the home read their own vault.

## The card

The face says each server in one line, with what it does there as you and that what it reads can go there
([PERMISSIONS.md](PERMISSIONS.md)). Under Show details, one line per service, in the app's words; stressed when it acts
as the person or opens a way out:

- relay: **"Sign in to relay.example as you"**; **"Post as you in your rooms there: messages, reactions, edits,
  typing"**; **"Post as you anywhere there: articles (it can replace yours) and kind 1 events"** (kinds that aren't a room's, whatever its
  `rooms`);
  **"Delete your messages, reactions and edits there"**; **"Send and open files there as you"** (media); **"Keep private notes
  there (read-state:…), sealed to your key: other apps of yours may share them"** (private: the Uni app keeps its read
  markers under the same prefix, which is the point; two applets declaring one prefix read each other's).
- http: **"Send requests to mail.example signed as you"** (nip98), **"Use a token you give it for matrix.example"**
  (token: the person gives it to the shell on the shell's own sheet, never to the applet), **"Send requests to
  example.org"** (none). With `methods`, the methods and the url's path (when it isn't `/`): **"Send only GET requests
  to msg.example, under /msg/v1/people/, signed as you"**, **"Use a token you give it for only GET requests to
  msg.example, under /api/"**, **"Send only GET and HEAD requests to …"**; the face says the same beside the host: "As
  you on msg.example (your everyday key): sends only GET requests, under /msg/v1/people/, signed as you. What it reads
  can go there." Without `methods` the words are as they were before it: a card kept with an approval marks every line
  it didn't have "New" (face.ts `changeOf`), and a service that didn't change shouldn't read as asking for more.
- http with `oauth2`: **"Sign in to matrix.example as you, on account.matrix.example's page. That sign-in
  covers your whole account there. Parachute holds this applet to GET and PUT requests to matrix.example, under
  /_matrix/client/v3/"**. Many servers have no narrower scope (Matrix has one for the whole account), so the card says
  what the sign-in covers and that the address and methods are the limit. Every other word asked for is named, beside
  Matrix's whole-account one too. "Its own page" is said only when the issuer is that server.
- for each service, as with embeds: **"What it reads here could reach mail.example"** (stressed).
- a host with non-ASCII letters is shown as written and in punycode beside it (look-alike letters); "on this device"
  after a loopback address.

The grant key (`grant.ts grantKey`) gains `services` only when the applet declares some, so every grant made before
this holds: each service's id, kind, normalised url, auth, publish (sorted), media, private; and, only when declared, `methods`,
`notify` and `oauth`.

## The kit (`import { services } from "parachute"`)

| Call | What it does |
|---|---|
| `services.me()` | `{ pubkey }` (hex): who the shell signs as. Only with a relay or nip98 service granted. |
| `services.fetch(id, path, { method, headers, body, as })` | One request to the declared url + `path`. `method`: GET, HEAD, POST, PUT, PATCH, DELETE. `body`: a string or bytes. `as`: `text` (default), `json` or `bytes`. Resolves `{ status, headers, body }`. |
| `services.relay(id)` | The relay, through the shell's connection for this applet. `.subscribe(filters, onEvents, onEose?)` → a function that stops it; `.query(filters)` → the events until EOSE; `.publish({ kind, content, tags })` → `{ ok, id, message, event }` (or `.publish(signedEvent)`: sent as it is); `.sign({ kind, content, tags })` → the signed event, not sent; `.loadPrivate(entry)` → `[{ d, text, created_at }]`; `.savePrivate(d, text)`; `.onStatus(cb)` (`connecting`, `ready`, `closed`, with why). |
| `services.upload(id, bytes, type, { fitToServer? })` | A file to the relay's media server, byte for byte as given: the server's descriptor `{ url, sha256, size, type, dim?, … }`. `fitToServer`: ask the server first, and shrink a still picture only as far as it says (Media, below). |
| `services.cleanImage(bytes)` | A picture or recording without its hidden metadata (a picture upright, at its own size); anything else as it is. The applet's call, before it shares a file (Media, below). |
| `services.media(id, sha256, ext)` | A file from the relay's media server: `{ bytes, type }`, for a `blob:` URL. |

An undeclared id is `not_granted`; a path, kind, tag or file outside the declaration is `out_of_scope`. Nothing is
ever answered with the key, a token, a challenge or an `Authorization` header.

## How the shell does it

**Sessions in Rust.** When an allowed applet's frame starts, the web side registers it with Rust (`svc_open`: a session
id, the applet's name and grant subject, its parsed services); the frame's end closes it (`svc_close`). Every later
call names only the session and a service id. Rust checks the call against the registration: the kind is in the named
list and the declaration, the tags pass, the path stays under the prefix, the relay URL in a sign-in is the declared
one, the origin isn't a hub. The web side is trusted (it already holds vault tokens): Rust's checks keep a bug in it
from turning into a signature the card didn't show.

**Relay.** The shell opens the WebSocket in its own window (never the frame), one per applet session and relay, closed
with the session. On `["AUTH", challenge]` it asks Rust for kind 22242 (`svc_relay_auth`): Rust uses the declared relay
URL itself. `subscribe` and `query` send `REQ` with the applet's filters, checked: NIP-01 filter keys only, at most 10
filters and 100 open subscriptions (a Buzz relay sends live events only to a subscription for one room, so a rooms
applet holds one per room), `limit` at most 500. Events go to the frame in batches (one message per 50 ms or 200
events) through a queue of its own, not the rate-limited push. A subscription the relay closes comes back to the applet
as a status, marked `retry` when the relay wanted a sign-in first or had an error; the kit then makes it again. `publish` checks the kind and tags, and for kind 5 reads each target
from the relay (`ids` filter) and checks it is the person's and of a kind this applet may publish; Rust signs
(`svc_sign_event`), the shell sends it and resolves on the relay's `OK`. A publish outlives a dropped connection: it
waits (15 s) for the next sign-in and is sent again, the same event (a relay that has it answers `OK` "duplicate:"),
and only when that wait runs out is it told it failed, and then never sent later. Woken (the network back, the app in
front), a connection waiting out its growing pause tries at once, and one that was away over 20 s is asked for a sign
of life (a read of nothing) and replaced if none comes in 4 s: a socket can die unseen while a phone sleeps (T-476).
`sign` is `publish` without the sending: the same checks, the signed event back, except that it never signs a bot's
approval (`/approve`, `/deny`): one held could be sent minutes later with no tap, so an approval is signed and sent
together at its tap. An applet that keeps what it sends (Rooms) signs once, keeps the event, and publishes that event on
every try; a signed event handed to `publish` is checked again (whole, the person's, its signature, in its kinds and
rooms; a bot's approval needs a tap every time) and sent as it is, never signed again. `loadPrivate` asks the relay for the person's
own events of the entry's kind and `t`, keeps those whose `d` starts with the prefix, and has Rust open each
(`svc_private_open` recomputes the event's id and checks its signature, then checks author, kind, `t` and `d` itself: a hostile relay can't hand it a forged event wrapping someone else's ciphertext); `savePrivate` has Rust seal and sign
it (`svc_private_save`). An applet can't hand the shell ciphertext to open.

**Media.** Rust uploads, and sends the bytes the applet gave, unchanged: whether a picture loses its metadata is the
applet's call, since only it knows where the file goes: most of what Parachute keeps is personal, and a photo in your
own vault keeps where and when it was taken. An applet that shares with other people calls
`services.cleanImage` first (`svc_clean_image`, `media.rs`, from the Uni app): PNG, WebP and GIF stripped of their
metadata chunks (place, device, time, software, colour profile), a JPEG turned upright and re-encoded; a video or an
M4A rebuilt from an allowlist with its samples copied byte for byte (`ftyp moov mdat` with one H.264 and at most one AAC
track; sound alone gains a one-frame H.264 picture, since Buzz takes no audio-only MP4); a voice note in Opus (WebM or
Ogg), which stock Buzz takes neither as it is nor inside an MP4, checked and rebuilt, then decoded and encoded as AAC-LC
(64 kbit/s a channel) beside the same still frame, so it comes back as an MP4 exactly as long, its tags and the
recorder's name gone (`media/aac.rs`; a vault recording stays the Opus it was made as). MP3, WAV and other sound Buzz
refuses, what can't be cleaned, and what Buzz can't take are refused in words (`unsendable`). Rooms cleans every file it sends; a vault attach keeps every byte. The
upload hashes the bytes, signs kind 24242 (`t=upload`, `x` = that hash, `server` = the relay's host, `expiration` in
five minutes) and PUTs them to `<relay origin>/upload` (falling back to `/media/upload`). The app knows no server's
limits. With `fitToServer` it asks the server first (Blossom BUD-06: `HEAD <relay origin>/upload` with `X-SHA-256`,
`X-Content-Length`, `X-Content-Type`); only a 413 makes a still picture smaller, 0.8 of each side per step from the
bytes given (a remade picture keeps no metadata), asking again after each, so it shrinks only as far as the server
needs (at most ten steps, skipping any that comes out no smaller; an animation, a GIF or a WebP isn't shrunk, and the
server's reason is shown); any other answer, or none, and the file goes as it is. A refusal reads as words with the
server's own reason (`X-Reason`, or the `error` in its JSON), never a bare code. NIP-11 publishes no media limits, so there is nothing to read there. Reads take a hash and an extension, never a URL: Rust GETs `<relay origin>/media/<sha256>.<ext>` with
kind 24242 `t=get` for that hash (with `server` and `expiration`). It never signs `t=delete` or `t=list`. At most 200 MB
each way (`MAX_MEDIA_BYTES`, covering 3 hours of 128 kbps AAC while staying within WebView IPC/base64 limits).

**HTTP.** Rust sends the request (`svc_http`). The URL is the declared url followed by the path as a string, never
resolved against it (`//evil.example` stays a path); the path must not hold `\`, control characters, `#`, a raw `.` or
`..` segment, or encoded `.`, `/`, `\`, `%` (as `grant.ts plainPath`), and may have a query; Rust parses the result and
requires the declared origin and a path under the prefix, and a method its `methods` names (when declared). NIP-98 is signed over that exact URL, the method, a nonce
and the body's hash, so a signature can't be lifted to another request. A kept token is added as `Authorization:
Bearer`. No redirect is followed (a 3xx comes back as it is). Only plain request headers go (`content-type`, `accept`,
`if-match`, `if-none-match`, `range`, with `range` stripped for `token` and `oauth2` requests so a token echoed in two
byte ranges cannot bypass the answer check); only `content-type`, `content-length`, `etag`, `last-modified`, `location`
come back. No cookies. Being native, it needs no CORS (the mail gateway sends none).

**Hubs are not services.** NIP-98 to a Parachute hub is the whole account (its key door, `/account/mcp`, every vault),
past every folder rule. So: a declaration whose origin is a hub this device is signed in to, or one on the person's
list, is refused at parse. And Rust checks at every NIP-98, `token`, and `oauth2` call, so a hub added after the grant
counts too: it refuses an origin it has signed in to with the key (`door.rs` keeps that set on the device), one the web
side lists as the person's, and any origin whose `/.well-known/parachute-account` or `/.well-known/parachute.json`
answers as a hub (both asked once per origin per run, before its first authenticated request). The probe fails closed:
when it can't finish (a network error, a timeout, a 5xx but 501, a 429, a redirect) nothing is sent for that origin
this time (`hub_unsure`); a server whose well-known files always redirect gets nothing sent until the redirect goes. A
501 is an answer (that server takes no GET at all, as the Uni app's mail gateway). And on any origin, nothing is sent
with NIP-98, `token`, or `oauth2` auth for a path under `/account/`, `/api/auth/` or `/vault/`. Hosts compare with the
trailing dot dropped. `token` and `oauth2` answers that echo the token (verbatim, or encoded as JSON, a web address, or
base64) are refused (`refused`). A hub's own check of the `u` tag against its public address is the last line. Tested:
a throwaway hub refuses what the broker would sign.

**Tokens for `token` services.** The person gives one to the shell on its own sheet (Settings, the service's line, or
the card's "Give it a token" when one is missing). Rust seals it with a key derived, per applet and service, from a random secret this
device makes for this purpose only and keeps in the platform's secure storage (Android Keystore, the desktop's keyring;
key.rs `Which::ServiceTokens`), never in the data folder; the shell keeps only the sealed text (`d1:` and NIP-44 v2) on
this device. A token needs no Nostr key, so an applet whose services are all `none`, `token` and `oauth2` opens and works on a
device signed in by email or passkey; one with a relay, `nip98` or Techne still needs the key, and Rust refuses its
session (`no_key`) without one (services.rs `needs_key`, as src/key/needsKey.ts). A token kept by an earlier version (before T-1520) was sealed
with a key derived from the person's key: it opens while the device holds that key, and is sealed again with the
device's secret then. A device whose secret is gone (a restore onto another phone) asks for its tokens again. Rust
opens a token only to add the header to a request it is sending for that applet to that origin. A second applet
declaring the same server asks for its own token. Signing out of a vault removes its applets' tokens either way (the
slot is the same). A device-sealed token belongs to this device and vault, not to the key: removing or replacing the
key leaves it working; signing out of the vault is what removes it. If `service-tokens.json` was corrupt and recovered
into a `*.corrupt-*` backup, that backup remains on disk (and keeps surfacing via `svc_tokens_problem`) across partial
sign-outs until deleted from the notice or when the last vault on the device is signed out.

**Signing in with OAuth (`oauth2` services).** One path for every server, no vendor code (`src-tauri/src/oauth2.rs`):
the server's metadata (RFC 8414, or OpenID discovery), a client registered for this sign-in (RFC 7591), PKCE S256, a
pushed request when the server wants one, DPoP when it offers ES256 (a `Bearer` answer from a server that advertised
ES256, or a `Bearer` downgrade on renewal of a DPoP-bound sign-in with a replacement refresh token, is refused and
revoked; when a renewal downgrade carries no replacement refresh token, the refused Bearer token is discarded locally
and logged without revoking anything, so RFC 7009 cascading revocation cannot end the existing DPoP sign-in; a pre-upgrade `Bearer` sign-in keeps renewing until the server sends DPoP). The applet starts nothing and names no client: its
request finds no sign-in (`needs_sign_in`), and the shell offers **Sign in** beside it. The press opens the server's own
page in the system browser; the return link goes to Rust, and the applet starts again.

- **The issuer is for this server.** It has the same origin as the service; or its own metadata lists the address in
  `protected_resources` (RFC 9728); or the pair is a row this app ships (`SHIPPED`: `https://account.matrix.org/` for
  `https://matrix-client.matrix.org`). A shared parent domain is not enough, and there is no "allow anyway". Checked
  before a client is registered or a browser opens.
- **The return names the issuer** (`iss`, RFC 9207). A server that doesn't say it sends `iss` is refused before the
  browser opens (`no_iss`); a return without it, or with another, is refused before its code is used.
  **Matrix Authentication Service doesn't send it (read 2026-12-23), so matrix.org and servers like it are refused
  today.** `tests/oauth2.rs` asks matrix.org itself (`--ignored`) and fails the day that changes.
- **`state`** is random, used once, good for ten minutes, for one applet's one service, on the return address it went out
  with. A sign-in under way is kept in memory only: if the app closes meanwhile, start again. **Stop waiting** ends it:
  what comes back after is not taken.
- **The return address** is `computer.parachute:/oauth/callback`. A Linux AppImage registers no scheme, so there the page
  comes back to `http://127.0.0.1:<port>/oauth/callback`, which takes one GET with that `state` and that Host. A browser
  tab can't keep a sign-in: it says to open the app.
- **Kept sealed** in `service-tokens.json` as the tokens above (`o1:`, under the same device secret, a different key),
  one slot for each applet, service (url and methods too), issuer and scope. Any change shows the card again, and the
  old sign-in is dropped when the applet next opens.
- **Renewed one at a time for a slot**, and the new token is written before it is used, only over the one it renews. A
  refresh token the server refuses (used before, or ended) clears the slot: sign in again. A server in trouble doesn't.
  A 401 renews a token under a minute old only when it says `invalid_token`, so an applet can't keep it renewing.
- **Never more than was asked:** a token granted for a word the applet didn't declare is ended and not kept.
- **Never a hub, never Techne:** the service, the issuer and every address its metadata names, at the sign-in; each
  request and each renewal again. An address on this device or the local network is taken only on the issuer's own host.
- **The token never reaches the applet:** Rust adds it, refuses a request to the issuer's own endpoints and under them
  (there a token buys another token), and refuses an answer with the token in it, as it is or written as JSON, a web
  address or base64. `Range` isn't sent, and a `location` that carries a code isn't passed on. That last check is best
  effort: a server that hides the token some other way gives it away itself.
  Where a server answers 401 to an ended token without saying `invalid_token`, and gave no refresh token, the applet gets
  the 401 and the person signs out and in again in Settings.
- **Signing out** (Settings, the service's line; revoking the applet; signing out of its vault) deletes here first, then
  asks the server to end it (RFC 7009). When the server doesn't confirm, the person is told, and where to end it; the
  same for a sign-in dropped by a changed declaration or replaced by a new one. While an applet's record differs from
  what was allowed, Settings offers Sign out for what is kept and no Sign in: the new version's card comes first.
- **Not stopped:** a hostile issuer the person signs in on can send them through another server's page that sends no
  `iss`, with a client it registered there itself. It could do that from a page of its own too.

Techne's own page ([TECHNE.md](TECHNE.md)) keeps its own code: its client is published and its scopes are the
capabilities'. Both share the step, the wait for the return, the DPoP key and the sealed file.

**The frame transport.** Requests stay at 8 KB, but `services.fetch` may carry bytes (an `ArrayBuffer`, at most 25 MB)
and `services.upload` / `services.cleanImage` may carry media bytes (at most 200 MB, at most 250 MB in flight per frame)
outside that budget; replies carry bytes the same way (transferred). Vault frame-fetch writes (`POST`/`PATCH` `/api/notes`, single or batch) may carry up to 2 MB of UTF-8 JSON
bytes beside the envelope (matching the 2 MB vault reply cap), and batch writes (`vault.createRecords` / `vault.updateRecords`)
accept up to 500 records per call (matching core's `MAX_BATCH_SIZE`). A batch create counts **once** against the 60-reads/10 s budget (it is one hub call); a batch update counts once per 50 records (each is read and saved on its own).
Field- or path-only vault listings (`includeBody` and `includeLinks` off) may page at up to 500 records per call; listings with
bodies or links stay capped at 50 (and 50 remains the default when `limit` is omitted). The frame's limits stand: 60 requests per 10 s, 8 pending; past the 60, a call only a fresh tap can make (record, pick, save, a link, a card's answer) has 10 of its own, so a room busy with its reads never makes a tap wait until it is stale; and what an applet keeps on the device itself
(`storage.*`: drafts, unsent messages) has 60 per 10 s of its own, so its reads never starve its drafts (T-476). The kit's own word about its screen (`back.hold`, `editing.now`: no vault, no grant) has 60 per 10 s of its own too, so stepping through Vault's screens never starves the reads and writes after it (T-476). `FRAME_CSP` gains `media-src blob: data:`,
so a voice note or a video plays from a `blob:` URL; the self-test checks it plays and that a network `src` doesn't.

**The log.** Rust writes a line for each signature it makes for an applet (relay sign-in, event, NIP-98 request, media
auth, private note): when, which applet, which service, what (kind, or method and path), and the event id. Typing
within a minute is one line with a count; nothing else is folded. The newest 500 lines per applet are kept on this
device (app data). The applet's settings page shows its own.

## Threat model

What we defend: the person's key, their tokens, their account on their hubs, their name on relays and servers, and what
is in their vaults. Who might attack: an applet's code (written by anyone, changed by anyone who can write its
record), a server an applet talks to, a page an applet shows, other applets.

| Threat | What stops it |
|---|---|
| An applet reads the key or a token | They never enter the frame or the shell's web side in the open: Rust signs and seals. The frame is sandboxed (opaque origin, no storage, no IPC: the self-test proves the bridge is gone). |
| An applet sends what it reads to a server it didn't declare | `connect-src 'none'`, `img-src`/`media-src` only `data:` and `blob:`: every byte out goes through the shell, which checks the service and path against the grant. |
| An applet sends what it reads to a server it did declare | It can: that is what a service is. The card says so, per service ("What it reads here could reach …"). |
| An applet gets the person's signature for something else: a sign-in to another relay, a NIP-98 for the hub, a request it doesn't send | The shell builds 22242, 27235 and 24242 from the connection or request it is making; the applet supplies no auth event, URL or challenge. Rust signs NIP-98 only for the request it then sends, with a nonce. |
| An applet takes over the account through a hub | Hubs are never services: refused at parse and checked by Rust at each signed request (known hubs, the person's list, a probe of the origin). |
| A post the applet publishes is reused as an auth event elsewhere | Auth-shaped tags are refused on applet events; auth kinds are on the deny list. |
| An applet changes the profile, contacts, relay list, wallet, membership or rooms, or deletes what isn't its own | Those kinds are on the deny list, refused even when declared; deletion only of the person's events of this applet's kinds, read and checked first. |
| An applet opens something sealed to the person (a private list, a wallet secret) | It can't hand the shell ciphertext: private notes are read by the shell from the relay, and opened only if the person wrote them, of the declared kind, `t` and `d` prefix. Tokens use their own derived key. |
| An applet declares its own server beside a real issuer, to get a token for the person's account there | The issuer must be for that server: same origin, its own list, or a shipped row. Checked before anything is registered or opened. |
| Another server's sign-in answers in place of the one asked (mix-up), or a page sends the person a return it made | `iss` must be the issuer asked; `state` is random, used once, ten minutes; PKCE ties the code to this device's sign-in. |
| An applet uses a wide sign-in to do more than its card says | The prefix and methods hold it. A prefix as wide as Matrix's client API reaches everything there, including paths that make a new login token: declare the narrowest prefix, and GET alone for reading. The card names both. |
| Code changes after the person allowed it | The code's hash is in the grant: changed code shows the card again before it runs. A changed declaration changes the grant's key. |
| An applet posts in the person's name things they didn't write | Bounded by the card: only the kinds it declared, each named on the card, and where each goes (its rooms, or anywhere on that relay). The log shows each one. The applet gets each signed event back, so it can send it on through another service it declared: the card's "What it reads here could reach …" covers that, and a signed event says only what the card already allowed. |
| An applet approves a credential request or answers a sealed card | Gift wraps, seals and the approval desk's kinds are on the deny list; the `t` tag of the approval key's enrollment with Uni (`uni-sealed-enroll`) is refused on any applet event. Answering Uni's cards is its own grant line, with the approval key, keys the device trusts and the device unlock: [KEYRING.md](KEYRING.md). |
| A server redirects, sets a cookie, or floods | No redirects followed; no cookies; plain headers only; HTTP bodies capped at 25 MB and media at 200 MB; relay batches capped, a subscription that overflows is closed. |
| An applet floods the shell | The frame's request and pending limits; bytes capped per call and in flight. |
| Replay of a signed request | NIP-98 carries URL, method, body hash, nonce and time; the server checks the window (the mail gateway keeps a replay cache). |
| A page from elsewhere in the app (a hub's sign-in, an invite's hub, a page either links to) calls the shell's commands: `key_sign_in`, `svc_sign_event`, `saved_get`… | Tauri's ACL: every command is in the app manifest (`src-tauri/build.rs`, read from `generate_handler!`) and granted only to the main window's own origin (`capabilities/app.json`, `"local": true`); the build fails when a command isn't listed. On desktop the app opens a hub's pages in a window of their own that no capability names, titled with its address (`hubwindow.rs`). Tests: `lib.rs` `only_the_apps_own_pages_reach_its_commands`, every command from a hub's origin and from a hub window; `scripts/desktop-ipc.mjs` in the real Linux webview, a hub page in each window (T-576). |
| The shell's own web side has a bug | Rust's checks per session still hold: declared kinds and the deny list, tags, prefix, declared relay, hubs. A compromised web side is out of scope: it already holds vault tokens. |

Left, said plainly: an allowed applet can post its granted kinds to any room the person is in on that relay, unless its
service names `rooms` (KEYRING.md), and a kind that isn't a room's (a note, an article) anywhere on that relay,
`rooms` or not; an `oauth2` applet can do anything under its prefix with its methods that the person's account can; an applet can delete the
person's own events there of the kinds it posts, whichever app wrote them; it can read whatever the relay lets the person read there and send it to its
declared servers. Each is a line on the card. Hermes still takes a plain "/approve" message as the owner's OK for a
command it flagged; until it takes sealed answers, the shell signs such a message only for an applet with the approvals
grant, during a tap (KEYRING.md). While Hermes waits it also takes bare "yes" or "ok" as an approval, which any applet
that may post there can say: that gap closes only when Hermes takes sealed answers.

## Notifications through an open push service

Aaron, 11-17: "we want to use a good open notification service … open is always our default." A phone hears about a
message while Parachute is closed through **UnifiedPush**: the person's distributor app (ntfy, from F-Droid, pointed at
a server they trust, or any other distributor) keeps one connection for every app on the phone. No Google or Apple in
the path by default; FCM or APNs can be added later as distributors for people who want them.

**The declaration.** `notify` on a relay service names its push gateway: `notify: { mentions, from, gateway:
https://push.example/ }`. `gateway` is read like an http service's url (https, or http to this device; a prefix ending
in `/`; never a hub) and is part of the grant's key only when present (a grant made before it holds). The card adds
"…even when Parachute is closed, through push.example" and, stressed, "push.example gets your public key and where to
reach this phone. It reads the rooms their admins added it to, and sends this phone only which room and message,
sealed". Without `gateway` nothing is registered anywhere.

**The gateway** (`services/push-gateway/`, runnable on any box; its README has the run book and threat table). It
watches the relay with **its own key**: the relay's owner lets it in (kind 9030), a room's admins add it (kind 9000),
and the room's member list shows it, as any bot. It never holds a person's key. Considered and set aside, checked in
buzz-relay and on our relay: NIP-OA delegation (`BUZZ_ALLOW_NIP_OA_AUTH`) only lets a delegate's key into the relay;
reading a room still needs the delegate's own membership, and it isn't read-only. Buzz's push leases (NIP-PL) would
let the relay itself match with the person's own read rights, but v1 has no UnifiedPush profile and its push carries
no room or message (a fixed "reconnect"); when it gains one, the gateway's relay reading goes. On our relay (production's
image) a key let in reads every **open** room without being added, and a private room once added: so run the gateway
beside the relay, by the relay's operator, who already sees every message.

**Registering.** The shell keeps the list `notify_set` checked (notify.rs). For each `(gateway, relay)` on it,
`push_register` builds `POST <gateway>register` itself: the body from that checked entry and the endpoint and push keys
the phone's distributor gave for that gateway (`{endpoint, keys: {p256dh, auth}, relay, rooms, mentions, from}`; never
the applet's name or address). Each gateway has its own UnifiedPush instance, named by its origin
(`PushService.instanceFor`) and asked for when it first registers, so a gateway never learns the endpoint and keys
another gateway pushes to; an instance no registration uses any more is let go. The request is signed NIP-98 with the
everyday key over exactly that URL and body, after the hub check (`guard`), no redirect followed, and a line in the
applet's signature log. It refuses a gateway the list doesn't name, and any other
path. It is sent again only when something changed or a week has passed (the gateway forgets one after 30 days); a
gateway no grant names any more gets `POST <gateway>unregister`. The web side (`services/notify.ts`) only says which
pairs: it never sees a signature. Registered at start, on every grant change, and when the app comes back to the front
(a distributor may hand out a new endpoint).

**Signals.** A relay service's `notify` may back an applet's signal (APP-RECORD.md "Signals"): the registration then
names it (`signals: [{subject, signal, rooms}]`, the applet as an opaque id) and the gateway adds one per message it
pushes, so Rooms' count is kept while every device is closed. The same gateway takes the counts the person's devices
send (`POST <gateway>signals`, signed by the shell's `push_signals`) and pushes a change as `{v, kind: "signal", subject, signal, count, to}`.

**What a push carries.** `{v, relay, room, event, kind, why, to}`: no words, no author; `to` is the key it was
registered for. It is sealed with Web Push
encryption (RFC 8291) to keys the UnifiedPush connector made on the phone, so the push server sees only its size and
time; the phone drops a push that doesn't open with them (no one who learns the endpoint can make a notification). The
gateway pushes only to someone the room's member list has, never for their own message, only in the rooms they named,
only for messages from after they registered. On the phone, `PushService.kt` (plain Kotlin, in a cold process after
the swipe) takes a push only for an applet whose gateway owns the instance it came in on and only when `to` is the key
the phone uses now (after a key switch the old key's registration lives out its 30 days, its pushes dropped), finds the
allowed applet that asked and shows "A message for you in <room>" through the one notification
path (`MessageNotices.kt`, shared with the fallback below); a tap opens `parachute://notify?subject=…&room=…&event=…`.

**The fallback.** For a phone without a working distributor (a de-Googled phone with nothing installed yet, or one whose
distributor was removed: from the next time Parachute is opened, as nothing tells it while closed), Parachute keeps
its own connection: the foreground service with its own relay connection
(KEYRING.md), on unless the person turns it off, so notifications work from the first minute. Settings says it costs
battery and offers **Get ntfy** (its F-Droid page) first. A phone registers with a gateway only with a push service in
use (`toRegister`): without one there is nothing to register, and the gateway shows no registration for it. Settings also
says when the last bringing-up-to-date fell short: a vault it couldn't read (then nothing is handed on, since an empty
list would stop every notification), a key it couldn't read, a step that failed ("Notifications weren't updated: …"), no
applet asking yet, or a gateway that didn't take this phone, with the gateway's own reason. It serves only what no push registration serves, never both
for one applet: once ntfy delivers, it has nothing left to listen for and stops. Its notifications may show the message's first
words ("Bob in Garden: …"): it reads them from the relay itself, on the phone, so no third party carries them; a push
never carries words. It doesn't verify event signatures before matching: the relay the person signed in to is trusted for what it
sends there (a hostile relay could raise a notification that opens the applet at a message id; the applet then reads
that message from the relay itself).

**Senders: doors and vault homes** (T-668 1.3). Beside the relay list, the shell keeps a second list, `senders`, and
never mixes them: the relay list (`entries`) is what the fallback listener reads, and keeps its shape.

- A **door** is an allowed applet's http service with `notify` (`services/senders.ts` `doorSendersFrom`, one per
  gateway): `{kind: "door", origin, gateway, subject, name, me, detail_ceiling, vapid?, open?}`. `subject` is the
  applet's opaque id (as a signal's `gid`), `open` the applet's address a tap opens, `me` the everyday key. Rust's
  `push_door` signs its three requests (NIP-98, after the hub check, no redirect followed, a line in the signature log):
  `POST <gateway>register` `{endpoint, keys: {p256dh, auth}, subject, detail, signals: ["unread"]}`, `POST
  <gateway>unregister` `{endpoint, subject}` (when no grant names it any more, or the endpoint changed), and `POST
  <gateway>test` `{endpoint}`. Kept in `push-doors.json`; sent again when something changed or a week passed.
- A **vault home** is a hub of the person's own vaults that answers `GET /account/push/key` (`{key_id, vapid, relay?,
  play?}`; a 404, 405 or 501 is an older hub and is said nowhere): `{kind: "hub", origin, gateway:
  "<origin>/account/push/", account_id, name, detail_ceiling: "preview", vapid, key_id, device_id?}`. Its routes go from
  the web side with the vault's own sign-in (as vault/words.ts): `POST /account/push/devices` `{endpoint, keys, key_id,
  platform: "android", label, visible_only: 0, detail}` (from a browser `platform: "web"`, `visible_only: 1`: Browser,
  below) → `{id, expires_at}`, `DELETE /account/push/devices/<id>`, and
  `POST /account/push/devices/<id>/test`. The device id is kept on the device (`parachute.push.hubs.v1`). `account_id`
  is the key response's when it names one, else the person's key. **To settle with core:** which id a home's pushes
  carry as `to`.

Every answer is read for the fields it needs; others are ignored. Rust checks the list (`notify_senders`: a row of a
kind it doesn't know, malformed, or not holding is skipped, never fatal; at most 16; a door never on a home's origin)
and hands it to `PushPlugin.kt`. Each sender has its own UnifiedPush instance (its origin), asked for with its VAPID key
when it gives one (`push_sender_endpoint` hands a home's endpoint to the web side for its registration). Each
registration carries the lesser of the device's detail and the sender's ceiling.

**Payload v2** (`packages/push/src/shape.ts`; on the phone `PushV2.kt`, beside v1): `{v: 2, kind, subject, to, thread,
id, ts, at?, from?, title?, body?, signal?, count?, badge?}`. A push counts only for the sender whose instance it came
in on and only when `to` is who that sender pushes to (a door: `me`; a home: `account_id`); anything else is dropped,
and so is one that doesn't open. A `notice` is one notification per thread, tagged `<subject>/<thread>`, counted from
the system's own list of active notifications, held to the device's detail (KEYRING.md "Notifications while closed"),
dropped when the thread was read up to it elsewhere, quiet when it came more than five minutes late; a tap opens the
door's applet with `thread` and `record` (the push's `at`) as its launch, plain words it reads as untrusted. A `read`
shows nothing: it clears that thread's notification (the whole subject's without a thread) and moves the thread's
read-up-to mark (the newest 200 kept). A `signal` is "Mail · 3 new" under the sender's tag, gone at 0. A `test` always
shows ("Mail · Test notification"). Each verified push notes when its sender was last heard.

**Settings → Notifications** (one screen on every platform since T-668 1.5: This device, My devices with **Sign out
that device**, Muted with **Unmute**; on Android This device is the section below) has the device's detail (None, Sender only, Sender & preview), says a locked screen shows
only the app's name, counts every sender (so a door or a home alone never reads as "No applet asks…"), and lists each
door and home with **Send test**: Sent (and when this phone last heard from it), Refused (with the status or reason),
or Unreachable. A relay gateway has no test route (services/push-gateway), so it has none.

**Desktop.** Nothing while the app is closed yet (door pings through ntfy and a background unit are T-668 2.4). While
it runs (T-668 1.5): the shell's live feed of the person's `parachute/notification` records (src/services/inbox.ts)
raises a native toast for each new one (src-tauri/src/toast.rs: `org.freedesktop.Notifications` over D-Bus on Linux;
none yet on a Mac or Windows), shaped by this device's detail, closed when `read_at` lands from any device; a click
brings the window forward and opens the target. The desktop registers with no hub for these. Doors' counts still show
on the bar and in the Inbox's *Elsewhere* line; `notify_set` stays Android only.

**Browser and Home Screen** (T-668 3.2). In a browser (not the app), This device has **Turn on notifications on this
device** (services/webPush.ts): a tap asks the browser's permission, subscribes the page's service worker (public/sw.js)
with the home's VAPID key, and registers that subscription at each home that shares the key as above, `platform: "web"`,
`visible_only: 1`, so the home sends declarative Web Push (`shapeWebPush`): no silent kinds, the browser decrypts it
(RFC 8291) and the worker shows it, held again to the device's detail. A subscription holds one VAPID key: homes with
another are said skipped. A tap focuses an open Parachute tab, which goes there in the app (no page load), else opens
one; only an address on the app's own origin, never one a push names elsewhere. **Turn off**, and signing out of the
last vault on a home, take the device off there and drop the subscription. On an iPhone, Safari offers push only to a
page added to the Home Screen; the screen says so. The same worker keeps the app's own page and build files for an
offline reload (docs/HOSTING.md). Not yet: Safari's declarative pushes (`mutable`) bypass the worker, so there only the
detail registered at the home applies; and a browser that renews its subscription is registered again only when the
app next opens (a worker can't sign in to the home).

**Order (Aaron, 11-17: GrapheneOS first).** Built and proven now: UnifiedPush through ntfy against our own ntfy, and
the app's own connection. Later, each one more sender in the gateway (`services/push-gateway/src/push.ts` sends to a
registration's endpoint; a registration would gain a `transport`, with `unifiedpush` the one built), each optional server config, the
gateway still running with no Google or Apple credentials at all for people who don't want them, and every path carrying
the same sealed blob (wake, room, kind: never words), so Google and Apple see only ciphertext:

- **Google phones (FCM).** Aaron creates a Firebase project and an Android app in it for `computer.parachute.app`. The
  app's build gets its four public values (API key, app id, project id, sender id) as build env, without the
  google-services plugin; the gateway gets a service account JSON with the "Firebase Cloud Messaging API Admin" role
  (HTTP v1 API, OAuth2 from that JSON). On a phone with Google Play services FCM would be the default, nothing to install;
  on one without, UnifiedPush as now.
- **Apple (APNs).** Aaron's Apple Developer account (paid) gives: the Team ID; an APNs auth key (a .p8 file) and its Key
  ID; the app's bundle id (the topic); sandbox for development builds, production for TestFlight/App Store. The gateway
  holds the .p8 and signs ES256 tokens; an iOS build (none yet) would register its device token with the gateway and
  decrypt the blob in a Notification Service Extension. The Mac build has no push path yet: no APNs registration and no way to wake it closed (Desktop, above).

| Threat | What stops it |
|---|---|
| An applet registers the person somewhere they didn't see | Only the gateway the card names, only that request's shape, built by Rust; the signature is logged. |
| A gateway is a hub (NIP-98 there is the whole account) | Refused at parse; `push_register` and `push_door` run the hub check before they sign. A vault home is reached with the vault's own sign-in, never NIP-98. |
| A door pushes as a vault home, or as another door | Each sender has its own instance (its origin); a door is refused on a home's origin; a push counts only for the sender owning its instance, pushing to its own `to` (and, for a door, its own subject). |
| A sender says more than the person allows | The registration carries the lesser detail; the phone holds every push to the device's detail again before it shows anything; a locked screen shows only the app's name. |
| The gateway or push server reads messages | The push holds no words and is sealed; the gateway reads only the rooms it was added to, as a member (said on the card). |
| A forged push | Doesn't open with the phone's keys: dropped. One that opens but names no allowed applet's relay and room: dropped. |
| One applet's gateway pushes as another's | Each gateway has its own instance, endpoint and keys; a push counts only for applets whose gateway owns the instance it came in on. |
| A switched key's registration keeps pushing | The push names the key (`to`); the phone drops one that isn't its current key's. |
| Someone floods a gateway with fresh keys | A key's first registration waits in a small pool of its own until the relay's member lists show it, and is dropped at that read if none does; new keys' registrations are limited per client address (gateway README). |
| Someone learns a room's activity by registering for it | The gateway pushes only to keys the room's member list has. |
| A forgotten key's registration lives on | Gateways forget registrations after 30 days; a 404 or 410 from the push server unregisters the endpoint. |

## Testing

- **Push (services/push-gateway):** `npm test` (signatures, Web Push against RFC 8291's example, matching, endpoints,
  a 410 unregistering) and `npm run e2e` (our relay, a throwaway ntfy, the gateway, a subscriber standing in for the
  phone: a mention arrives sealed, opens to room and event, and carries no words).
- **Unit (vitest):** the declaration parser (every rule above), the card's lines, the grant key (old grants hold; a
  changed URL or kind asks again), filters, publish checks, path joining, the transport's byte path.
- **Shell (cargo):** `services.rs` against real verifiers: NIP-98 to a real throwaway hub's `/account/mcp` passes when
  signed directly and is refused through the broker (hub probe); kind and tag refusals; 22242 bound to the declared
  relay; private notes open only for the person's own event of the declared kind and `d`; token sealing round trip and
  per-applet keys; no redirects followed; nonce present. `tests/oauth2.rs`: an `oauth2` sign-in against a stand-in issuer
  on this device, one test for each rule above.
- **End to end (Playwright, web build):** the web build has no key, so it runs with a test signer that exists only in a
  build made with `VITE_E2E_SIGNER=1` (as `VITE_APPLET_TESTHOOKS`): it signs what it is handed and refuses to load in
  the shell. The policy it sits under is the shipping web-side policy. CI checks the bundle Tauri builds from
  (`beforeBuildCommand`'s `dist/`) has no test signer in it. In CI: a small test relay and a NIP-98 echo server (fakes of
  servers we don't run). In the Services workflow (daily, and on every pull request but a docs-only one; locally `e2e/services/up.sh`, `e2e/services/README.md`): our Buzz relay in its own container with production's auth
  settings (relay membership, media read auth, auth tokens), a throwaway Stalwart behind the mail gateway, a throwaway
  Matrix homeserver.
- **The broker's promises, each a test that fails if broken:** NIP-98 is signed only for an allowed origin; changed
  code shows the card again; the applet can't read the key or a token, and can't make the shell sign for an origin or
  a kind it wasn't allowed.

## Subtract

This replaces nothing in Parachute (applets had no network before). It is the second home of the Uni app's rooms, mail
and journal; the Uni app is retired once its person has switched (their call, after daily use). Cut from this version:
`basic` auth, kinds beyond the five named, vault by URL, services for embedded components.

Push (above) replaces the phone's own relay listener as the way to hear while closed, from 2026-11-17: the listener
stays as the fallback for what no push serves: on by default, idle while push delivers (two ways, because a phone
without a distributor otherwise hears nothing, and GrapheneOS comes first). Uni's own ntfy pushes for cards and asks (`~/services/push`, not in this repo) stay until
Uni's cards name Aaron in his rooms on the relay; then the gateway covers them and that watcher goes (Uni's call).
