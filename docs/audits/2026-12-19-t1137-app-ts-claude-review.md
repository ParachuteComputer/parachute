# T-1137: Claude review of the App's TypeScript for 0.9.2 personal doors

- **Branch:** `mts/t-1137-s1pfnda2`, from `next` `701935c0`, with Gemini Helium's `mts/t-1137-33jmls6u` (`0ed1824f`)
  merged (fast-forward) and reviewed here. Prepare-only: nothing pushed, nothing deployed.
- **Checked against:** Cloud `04bl7sfp`'s personal-door contract (7 items, below) and the Rust blueprint on
  `mts/t-1137-qq6hqc84` (`docs/audits/2026-12-19-t1137-tauri-door-rs-split-origin-audit.md`).
- **Rust:** not changed. Offline Cargo does build on this machine (`cargo test --lib --offline -- door:: forget::`:
  16 passed), so the brief's condition for Rust work was met. The Rust items below were left to the build paired with
  `qq6hqc84`: the TS side now gives the shell only the issuer, so none is needed for correctness, and they are a
  separate review surface (pairs registry, forget, broker).

## Brought up to `next` (2026-12-27)

`next` (`75e3da21`) is merged in. Where this section and the older text below differ, this one is right.

- **An invite's level** follows `next`'s `inviteLevel` everywhere: a level the app doesn't know, or none, is **read**
  (it was write here: findings 6, 7 and rounds 8, 10). A level an accept doesn't state is still the invite's own.
- **Core 0.9.2's labels** (parachute-core #362 `shareCanLabel`): "read only", "read and write", and "read, write and
  manage" for role `write`. The last read as read-only on `next`; it now reads as write. This answers the open question
  below on what core puts in `can`.
- **An invite page's place name** is `next`'s: "Parachute Cloud" only by its address, never because it mails a code.
  "Parachute Cloud didn't answer" is now "That Parachute didn't answer".
- **Records:** tokens are in the device's key store (`next`, #446); `door` and `publicOrigin` stay in the record.
- **A personal door says `door: "cloud"` for now** (parachute-cloud #560), because 0.9.1 reads any other word as a box.
  Contract row 1 is the later step. With `"cloud"`, the public name works (it is taken by `bound_origins`, not by
  `door`), and the rest reads as Cloud, as in 0.9.1: rows 3 and 4 and the personal-door wording apply only once a door
  says `"personal"`, except that its owner with no vault yet is sent to their own door's `/console` either way. The app reads no billing field either way.
- `e2e/sharing.spec.ts` now runs here, on core 0.9.1 and on #362's code: passes.
- A fresh Claude `/code-review high` on the merged diff found 1 regression and 9 smaller points. Fixed: the frame took
  someone else's vault on a personal door as one you can change; a personal door's owner with no vault was told to ask
  the owner; a note link on the public name wasn't known as a vault held here; stale lines in this record. (The note-link change came out again after a second review, since
  it could open the wrong vault. So a link on the public name opens a vault here only when the vault's own address is on
  that name, which a vault first signed in to by the issuer's address may not have.) Left, on
  `next` already or open below: a
  guest whose accept timed out is told the code is wrong; a public name isn't learned from the issuer's address; a
  vault new here on a hub whose descriptor answers 404; and shared vaults on a personal door in the installed app.

### Codex's review (2026-12-28), three findings, all fixed

1. **A vault address template with `{name}` in its host** passed, because it was checked with the name `x`: on a door
   confirmed at `https://x.example`, `https://{name}.example/vault` sent the vault `notes`'s token to
   `https://notes.example`. `{name}` is now taken
   once, in the path, with no whitespace or backslash in the template; any other falls back to
   `<issuer>/vault/{name}`. Cloud's code writes the host form only when no public or vault origin is set; hosted Cloud
   and `deploy/personal` always set one.
2. **A redirected descriptor** was taken when it named the hub asked, so another host could keep a saved public name
   alive. `describe` now follows no redirect on any read, and refuses one. (Cloud's two names answered 200 with no
   redirect on 2026-12-28.)
3. **A retry after an accepted invite** used the invite's first vault and level. What the accept gave now replaces them
   on the page.

Two fresh Claude reviews of these fixes, one of them reading the five files Codex wasn't shown (`address.ts`, whose
`exactOrigin` held against about 45 hostile inputs, and four documents), found more in the fixes themselves, all fixed:
a tab or line break let `{name}` back into the host; `{NAME}` was taken as a placeholder; the redirect message was wrong
for a redirect on one host; and a second try after an accept skipped the owner check, so a guest's
sign-in could replace the owner's. For a mailed code the accepted vault is
now checked on every try. Kept as asked: a
redirect is refused even within one host, and a door that puts each vault on its own host falls back to
`<issuer>/vault/{name}`.

### Codex's second round (2026-12-28), two findings, fixed as classes

1. **The owner check missed a door's public name**, so a guest's sign-in could replace the owner's. One function now
   answers "which saved door is this?": `store.ts savedOn`, by the issuer and every confirmed public name. The invite
   page, `startShared`, the key's sign-in to an invited vault, `keep` and the rest of `signInFlow.ts` match through it.
   Before an invite is accepted the door is asked for its issuer (`ownedAt`), so an owner who signed in by the issuer
   alone is found too. The key's accept is now covered. An invite's sign-in never opens a vault held here as its owner's,
   and `finishStep` refuses another account's token over the owner's before anything is saved (`OwnedHere`), whatever led
   there. The owner signing in again as "someone else's" still works, and the vault stays theirs: a fresh Claude review
   found that an invited vault missing from the listing let another one, the owner's, open in its place.
2. **A withdrawn public name could keep getting tokens** on the page its own door serves. One rule now says where tokens
   go (`parachute.ts mayHold`): the issuer, or an origin in `bound_origins` now. Every read of a descriptor drops what
   it no longer lists from the vaults kept here (`dropWithdrawn`); the copy of that cleanup in `keep` is gone. A door that
   answers none (404) lists nothing; until this round a 404 changed nothing. Its vaults are asked on the issuer until it
   answers again, and then go back where it says. A name that moves to another door leaves the
   first one's vaults. The same review found two more ways back, both closed: a sign-in begun before the name was
   withdrawn (the descriptor is read again as it ends), and an open applet's client made for the old address
   (`client.ts` sends nothing from it, live queries and uploads go to the new one, and `store.ts vaultUrlNow` is where a download or a rules change asks). Between reads of the descriptor, an address stays as last read.

What follows from the rule: an origin the issuer lists is taken for its vaults without a sign-in by that name (it is the
issuer's own token). `services/hubs.ts` counts it as the hub's, so no applet reaches it as a service. Hosted Cloud and its
staging send no `bound_origins`; their hosts are written in the app. Staging needs that because its sign-in host answers
503 for vaults (read in Cloud's code and staging's live descriptor, 2026-12-28).

### Codex's third round (2026-12-28), three findings

One rule for the first and last: a token's address is worked out as it is sent, from the door as saved now.

1. **A sign-in could bring a withdrawn name back** when the door didn't answer at its end. It is then kept on the issuer
   only (`parachute.ts describeAgain`); the door's other vaults stay as they are, and the next read of the descriptor puts
   its address back. The first vault made at a sign-in asks again too, as naming it takes a while. Answers that land out
   of order bring nothing back either (`heed`, within one tab).
2. **A guest's sign-in could replace the owner's** when a token named no account. Unless both tokens name the same one, it
   is refused, said, and ended at the hub. This holds for a sign-in as someone else's; the owner's own ("Mine") goes on,
   or a sign-in the key store lost could never be renewed.
3. **A request sent again after a 401 or 403 kept its old address.** `client.ts withCurrentToken` now asks `store.ts sendTo`
   before each send: the vault's address now, its issuer, or nowhere. It also stops a token going to another hub when
   that hub's vault has taken the key. The admin held for a moment (`appletAdmin.ts`) follows the same rule.

The Claude reviews of this round found more, fixed with a test each:

- an answer that lands late took away an address a later one had just listed; it now changes nothing kept here;
- a screen still holding a vault signed out of could send its old token to its old address (its client, Download, a
  working-rules change); each now refuses (`client.ts whereItIs`, `store.ts vaultUrlNow`);
- a live query on a schema-34 vault asked in the old shape at the vault's new address; what is known of the shape goes with it
  (`shape.ts shapeMoved`);
- a client held as its vault's address changed refused every call, so a running applet or Settings section had to be made
  anew, and its session or a draft was lost. It now goes on at the new address (reads, saves, uploads and live queries).

## The contract, item by item

| # | Contract (Cloud `04bl7sfp`) | App at the end of this branch |
|---|---|---|
| 1 | `door: "personal"` on a personal door | `store.ts parseDoor` reads it. `runsCloudWorkers(door)` is the one test for what Cloud's workers do on both kinds. `door === "cloud"` still guards hosted Cloud's own features. Table below. |
| 2 | `bound_origins`: `[issuer, PUBLIC_DOMAIN]`, exact origins; another name is taken only when it is listed | `parachute.ts describe` takes a typed name whose descriptor names another issuer only when: both names are exact origins as written (`address.ts exactOrigin`: no userinfo, path, query, fragment, trailing slash, upper case or spaces; the `issuer` field may end in one slash); both use the same scheme (https, or http only between two loopback names); the typed name's descriptor lists it; that answer didn't come through a redirect; and the issuer's own descriptor, read with no redirect followed (a redirect is a no), names the same issuer and lists the name too. The issuer's descriptor is the one used. Hosted Cloud and boxes send no `bound_origins`, so they get the same one-fetch refusal as before (tested with `my.parachute.computer`). |
| 3 | `billing_mode: "off"` must not read as paid | No code but one test in `src/`, `applets/`, `packages/`, `services/` or `e2e/` reads `billing_mode`, `plans`, `signup_path`, `auth.methods` or `magic_link` (grep). `/account/summary` is read only for `display_name`, on Cloud's workers (`sharing.ts accountName`, hosted Cloud or a personal door, as in 0.9.1). The console link in Settings and Cloud's account screen show only where `onCloud()` holds, which needs `hosted.cloud`, which needs `door: "cloud"`. A door that says `"personal"` can't reach a paid or billing branch. One that says `"cloud"` (all, for now) shows those two on the web build it serves, as in 0.9.1; the app reads no billing field there. |
| 4 | Pick the personal-door UI from `door: "personal"`, not `auth.methods` or `signup_path` | Neither field is read anywhere (same grep). Key sign-in is chosen by whether the device has a key (`AddParachute`, `startSignIn(withKey)`). The shell's key door (`door.rs owner_door`) is tried first, so a personal door gets the key sign-in on any device that has a key. |
| 5 | NIP-98 signs the exact URL put on the wire; no redirects | No TS code signs kind 27235 outside the e2e stand-in (grep `27235` in `src/`, `applets/`, `packages/`, `services/`, `e2e/`: `programSignIn.ts` names it only to say it signs 27237, and `services/push-gateway/src/nip98.ts` verifies, it doesn't sign). `door.rs` signs `u = {origin}{path}` and posts to that same URL with `redirect::Policy::none()`. Every key request from TS now gets the canonical issuer (fix 1 below). |
| 6 | Session link: `next` relative, URL on the asked origin | No TS caller (grep `auth/verify`, `session_link`, `sessionLink`, `session-link` in `src/`, `applets/`, `packages/`, `services/`: no hits). `door.rs owner_door` sends `next_path()`, a path plus query, never an absolute URL (`next_stays_on_the_hub` test). It follows the link only if it is on the same origin at `/auth/verify`. |
| 7 | `iss` and the OAuth endpoints are the issuer's on either name, so records are keyed by the issuer | `describe` returns `hub = issuer = canonical issuer`. `oauth.ts beginSignIn` requires every endpoint on it. Records, `whose`, settings `hubs` (`afterSignIn(parachute.hub)`), admin and every-vault notes, the client cache and `forget_hub` are all keyed by `originOf(issuer)`. Tested: signing in by the public name and then by the issuer leaves one record. |

## Findings and fixes

Severity: **H** breaks a real path or weakens a check; **M** wrong behaviour on a personal door; **L** cleanup.

1. **H: key sign-in by a public name could not work.** `startSignIn` resolved the issuer but then called
   `keySignIn(typedHub, authorizeOnIssuer)`. `door.rs next_path` refuses a `next` off the hub it is given (`bad_hub`),
   so it failed. `noteEvery`/`noteAdmin` were also keyed by the public name, so `runsHub(issuer)` stayed false.
   Fixed: after `describe`, everything uses `parachute.hub`. Test `signInFlow.test.ts › a personal door reached by its
   public name` uses an `invoke` stub that applies Rust's `next_path` rule. Reverting either line turns it red.
2. **H: Helium's attestation was wider than the contract.** It also accepted `public_origin` and `front_door` as
   attestation, took `https://x/`, `https://x/?` and `https://x/#` as origins, rejected the contract's loopback-http
   dev case, and didn't check whether the first answer came through a redirect. Fixed as in item 2 above, with one
   helper (`exactOrigin`) shared with `store.ts`. Tests in `parachute.test.ts › a personal door's public name` cover
   each rule; removing any one of them turns a test red.
3. **M: a personal door lost Cloud-worker behaviour.** Until 0.9.2 a personal door said `door: "cloud"` (the old
   `store.ts` comment). Helium kept only `viewBase`. With `"personal"`, the App would have registered as
   "Parachute" (the name Cloud's workers reserve: `400 client_name is reserved`), refused New vault, given the AI
   the account door without the brief, and skipped the account listing. Fixed with `runsCloudWorkers()`:

   | Site | Kind | Personal door |
   |---|---|---|
   | `oauth.ts` client name (`cloudClientName` / `cloudOwnName`) | workers | as Cloud |
   | `parachute.ts oneAddress` (account door only with `account_mcp_brief`) | workers | as Cloud |
   | `signInFlow.ts sharedOf`, `startNewVault` (list sign-in carrying the name) | workers | as Cloud |
   | `newVaults.ts listedOnCloud` (`/account/vaults/<v>/listing`, 404 gives null) | workers | as Cloud |
   | `published.ts viewBase` (no `/view/` page) | workers | as Cloud (Helium) |
   | `NewVault` name rule (`CLOUD_VAULT_NAME`, `_` to `-`) | workers | as Cloud (the "names are shared across Parachute Cloud" line stays hosted only) |
   | `sharing.ts sharesByEmail` (Cloud's sharing door with the vault's sign-in; the personal door refuses it until its gate, in its own words) | workers | as Cloud, as in 0.9.1 |
   | `vaultsDeps heldVaults` `may` (read-only by default), AI page, front | workers | as Cloud, as in 0.9.1 |
   | `AccountSettings` console, `vaultsDeps browserInvite` and `vaultList cloudHub` (open shared vaults in the browser), `OAuthCallback` "opens in the browser", `signInFlow` shared-in-shell copy, `hosted.cloud` first screen | hosted | not Cloud (no console, no Cloud copy, no Cloud browser hand-off) |
   | `signInFlow.ts noteRan` ("never on Cloud: one origin, many people") | hosted | runs the hub, like a box |

   Tests: `oauth.test.ts` (personal registers as "Vault app on Linux"), `parachute.test.ts` (personal `oneAddress`),
   `NewVault.test.tsx` (personal name rule) and `sharing.test.ts` (personal `sharesByEmail`). Each goes red when its
   line is reverted. ShareFolder's copy of the name rule and the `heldVaults`/`otherVaults` rows have no test of their own.
4. **M: the door read differently by each name.** `askVault`, `askManage`, `startAddVault`, the connector cache and
   AccountSettings describe by the issuer. That dropped the public name from the record, and an account or vault
   address on the public name fell back to the issuer's defaults, so `url` changed from one sign-in to the next.
   Fixed in `describe`: read by the issuer, a public name that a sign-in by that name confirmed both ways on this
   device is kept while the issuer still lists it in `bound_origins`, with no second request. When the issuer stops
   listing it, it goes. `keep()` writes the name as the sign-in found it onto every vault on that issuer (only after a
   descriptor that said what the door is), so one door has one name. (Round 2 tried re-asking the public name from the issuer side instead; round 3 showed that added a
   wait to every read and blurred an outage with a "no". It was replaced.) Tests: `parachute.test.ts` (no name
   unless confirmed here, kept while listed with one request, gone when unlisted) and the sign-in test (a dropped
   name leaves every record on the door).
5. **M: applets could reach the person's own hub by its public name.** `services/hubs.ts knownHubs()` listed only
   issuers, and it feeds the shell broker's `Broker::open` check (`listed`). Fixed: a record's `publicOrigin` is listed
   too. Test `src/services/hubs.test.ts`.
6. **M: unchecked invite preview.** `lookInvite` cast the hub's JSON to `InviteView`. Helium then added invented
   `role` and `door` fields, and `door` decided whether the page said "Parachute Cloud". Fixed: `inviteFrom()` takes
   only the SHARING.md shape (`vault`, `name`, `from`, `can`, `expires_at`, Cloud's `join`/`email`). Anything else
   says "couldn't be read". Only `vault` is required: an empty or missing `from` reads as no sender, and a missing
   `name` drops the "You'll appear as" line. A mailed invite (`join: "email"`) counts only with its address. `role`
   and `door` are gone. The key-signed accept's vault is used only if it is a valid vault name, else the previewed one
   (pre-existing). A code-accepted vault is opened only if its name is a vault's name, since it becomes the
   sign-in's scope (`acceptWithCode` drops any other, then `openWithCode` refuses to open it). The place name is back to the pre-Helium rule (mail invites and Cloud's hosts say "Parachute
   Cloud"; personal doors send no mail).
7. **L: invite copy.** Kept from Helium: a link invite whose `can` is `"read"` now says read only and drops "You'll
   appear as". Any other `can`, or none, read as write then (now as `inviteLevel` says, above). That covers core's invites, whose `can` value
   this repo doesn't pin. Cloud sends only `read` or `write`. "member" is the Sharing list's word for a write
   person, not an invite level.
8. **L: one host per hub.** Helium showed the public name as a held vault's host, while `hubs()`, `otherVaults` and
   the Parachutes list show the issuer's, and `applets/vault/helpers.tsx` matches the two. Reverted: every list,
   PickVaults' question included, names the hub by its issuer. Showing the public name everywhere is a design choice
   left for later.
9. **L: unused plumbing removed.** `Hosted.door` and its sessionStorage key, `Parachute.boundOrigins`, and
   `InviteView.role`/`door` (`native.ts` is back to `701935c0`). `store.ts` keeps `publicOrigin` only as an exact
   origin other than the record's issuer.

Kept from Helium as written: `parseDoor`, `VaultRecord.door/publicOrigin`, `viewBase`, and the `vaultList`/`hosted`
personal-door tests (the host expectation changed per item 8).

## Review rounds

1. `/code-review high` on `701935c0...b35d1a42`: 5 findings, all fixed in `a887aae1` (items 4, 3's NewVault row, 6
   and 8 above).
2. `mts rereview` (Gemini) refused to send the diff because a test fixture looks like a token. A fresh Claude
   `/code-review high` on `701935c0...a887aae1` found 5 more: no time limit on the public-name check, an outage
   dropping a confirmed name, a mailed invite with no address, stale comments, and the key accept's vault used
   unchecked. All fixed in `5b97fe57`.
3. A fresh Claude `/code-review high` on `701935c0...5b97fe57` found 8: the issuer-side re-ask added a wait to every
   read, counted a 404 as an outage, and tried only one candidate (all removed by the stored-name design in item 4);
   sibling records kept a stale name; a missing invite `name` refused the invite; PickVaults used another host than
   the lists; the link-invite line duplicated the `can` wording. Fixed in the next commit. Not changed:
   (superseded by Codex's second round, above) `ownsInviteVault` doesn't match `publicOrigin`, because it guards only Cloud's mailed-invite path and personal
   doors send no mail.
4. A fresh Claude `/code-review high` on `701935c0...e09cae1b` found 5. Fixed in the last commit: a sign-in now also
   writes the door's kind onto every vault kept there, so 0.9.1 records saying "cloud" heal together; and an issuer
   that answers 404/403 reads as "doesn't confirm", not "couldn't ask" (only a thrown fetch, 429 or 5xx is an
   outage). Left, with reasons: (a) a personal door serving the web build gets the usual first screen with its
   address filled in, not Cloud's one-button start or `/?add=` links (HOSTING.md's rule for any non-Cloud door; under
   0.9.1 it said "cloud" and got Cloud's): a product decision, under open; (b) a public name the issuer stops listing
   stays in `knownHubs()` until its descriptor is next read, which errs toward blocking applets; (c) records on one
   issuer with different public names are read in storage order. Every sign-in makes them one, so only a build
   older than this one could leave them different.
5. Before reporting: the split path compared the issuer after `new URL(...).origin` had cut it, so an `issuer` with a
   path or userinfo passed as exact. Now both descriptors' `issuer` must be an exact origin as written (one trailing
   slash allowed), with tests for path, userinfo and query on either side, each red-proofed.
6. A fresh Claude `/code-review high` on `701935c0...f4cad92d` found 4. Fixed in the next commit: `sharesByEmail` and
   `heldVaults`' `may`/AI page follow `runsCloudWorkers` (a 0.9.1 personal record healed to "personal" would
   otherwise lose Cloud's sharing door and its AI page), and a code-accepted vault name that isn't a vault's name
   opens nothing. Left: a sign-in typed by the issuer's own address doesn't learn the public name (open below; re-asking
   was round 2's design, dropped in round 3 for the wait it added to every read).
7. A fresh Claude `/code-review high` on `701935c0...432d33b0` found 3, all fixed in the last commit: a sign-in that
   finds the public name dropped also moves its sibling vaults' addresses off it (the issuer's token would otherwise
   still go there); a redirect from the issuer reads as "doesn't confirm" (`redirect: "manual"`, never followed); and
   contract row 3 now says `/account/summary` is read on a personal door too (for `display_name` only).
8. A fresh Claude `/code-review high` on `701935c0...584373ad` found 4, all fixed in `0cd033a8`: the sibling pass runs
   only after a descriptor that said what the door is (a 404 read as a plain hub no longer strips Cloud vaults'
   `door` and `url`), and touches a sibling's `url` only when it was on the dropped public name; a code-accepted
   invite whose answer names no vault-shaped name falls back to the invite's (the code is used up, so throwing lost
   the acceptance); New vault's refusals say "Your Parachute" on a personal door; and a personal door's shared rows
   not yet held get the same AI page as held ones.
9. A fresh Claude `/code-review high` on `584373ad...1ce059cc` found 6, all fixed in the next commit: a code accepted
   with a 2xx answer that names no vault at all is a yes too (round 8 covered only a name that isn't a vault's);
   a hub that answers no descriptor (404, now marked `undescribed` by `describe`) keeps what this vault already said
   of its door and public name, as its siblings do, while a box that answers a descriptor with no `door` clears them
   on every vault there; the sharing door's own errors (time out, refusal, name save, email needed) say "Your
   Parachute" on a personal door; the AI page for shared rows not yet held uses the same test as held ones (`onCloud`
   or `runsCloudWorkers`); and the round-8 fixes now have tests. Left: the mailed-invite join/accept errors still say
   "Parachute Cloud" (they don't know the door; only Cloud sends mail today).
10. A fresh Claude `/code-review high` on `1ce059cc...3c8671f0` found 6; fixed in the next commit: a code-accepted
    answer must be the door's JSON (a host's HTML 200 is no answer, so the code isn't marked spent), and its level is
    taken only as `"read"` or `"write"`, else the invite's own (a missing `can` no longer opens a read-only invite for
    write); on a hub with no descriptor a vault new on this device takes the door and public name another vault there
    has, and a vault signed in to again keeps its address; the sharing door's error wording uses the same rule as New
    vault's (Cloud's name only for `door: "cloud"` or a vault on Cloud; New vault's took the same rule in round 11). One finding was wrong: it said round 9's 404
    rule had no test, but reverting it turns the sibling 404 test red (checked).
11. A fresh Claude `/code-review high` on `3c8671f0...6e342d16` found 5; fixed in the next commit: round 10's "must be
    JSON" made an empty or cut-off yes read as a no (the code then spent), so now only a page a host serves in the
    door's place (`text/html`) is a no, in words that don't blame Cloud; a vault new here on a hub with no descriptor
    takes the door and public name only when every vault kept there agrees on them; and both `placeOf` helpers now
    use one rule (`door: "cloud"` or `onCloud`). Left: such a new vault's address stays on the issuer while its
    public name is kept, as it is after any sign-in typed by the issuer's address (the descriptor's template is on
    the issuer); the issuer is the canonical address.
12. A fresh Claude `/code-review high` on `6e342d16...0b8075a6` found 5 nits (one pre-existing); fixed in the next
    commit: a vault new here takes the door and the public name separately, and the door "personal" when the vaults
    kept there say "personal" and 0.9.1's "cloud"; a door that says "personal" is "Your Parachute" even where a tab
    still takes it for Cloud; a host's HTML error page after an accept is said in the same words as its HTML 200; and
    the door's error `message` and `error` are taken only as text. Left, by design: any other 2xx after an accept
    (no body, `{}`, plain text) is the door's yes, because the code is spent on a yes and a no answer can't be told
    from a cut-off one; only a page in the door's place (`text/html`) is a no. New vault's refusal wording has no test
    of its own (sharing's `placeOf`, the same rule, has).
13. A fresh Claude `/code-review high` on `0b8075a6...0fe1b5b9` found no blocker: 3 nits and 1 pre-existing. Fixed:
    round 12 had made a CDN's HTML 429/5xx page in front of the door read as "not the door"; now only a 2xx, 404 or
    405 page is, and a 524 keeps its status (tested, red-proofed). Left: (a) other is-it-Cloud checks
    (`NewVault.tsx` ShareFolder, `shell/vaultList.ts` `cloudHub`) still take a
    `door: "personal"` vault for Cloud in a tab whose cached hosted descriptor says Cloud (a stale-tab case, one
    `isHostedCloud` helper in `onCloud.ts` would end it); (b) `acceptWithCode`/`joinInvite` fall back to "Parachute
    Cloud didn't answer (N)" for any invite hub, and `cloudCall`/`joinInvite` pass a non-text `message`/`error`
    through (pre-existing; only Cloud sends mailed invites today).
14. A fresh Claude `/code-review high` on `0fe1b5b9...afd99b3a` found 2 nits and 2 pre-existing. Fixed: HTML is "not
    the door" on every status but 429 and 5xx (a firewall's 403 now reads so too), with HTML 404, 403 and 429 tests
    (red-proofed). Left (pre-existing): after a 429/5xx on accept, `AcceptInvite openWithCode` doesn't offer to go on
    when the retry gets `bad_code` (the code may have been spent); and the round-13 (b) wording.
15. A fresh Claude `/code-review high` on `afd99b3a...1fb6b634` found 2 nits and 2 pre-existing. Fixed: tests now pin
    HTML 400 (no answer) and HTML 500 (keeps its status), and the real-run line says rounds 9–14. Left
    (pre-existing): the `openWithCode` retry above, and `joinInvite` reading a host's HTML 404 as "isn't open any
    more" rather than "couldn't be read".

## Backwards compatibility

- **Hosted Cloud** (`cloud.parachute.computer`, `my.parachute.computer`): it sends no `bound_origins`, so `describe`
  behaves as before, but a redirected descriptor is refused, and each sign-in step reads the descriptor once more as it
  ends (Codex's second round, above). Only a sign-in typed by the public name asks the issuer as well. Typing `my.` still gets the same refusal after one
  fetch (tested). Everything hosted-only still asks `door === "cloud"`.
- **Boxes** (`door` absent or unknown, e.g. `"hub"`): `parseDoor` gives `undefined` and they read as before.
- **0.9.1 records from a personal door** say `door: "cloud"`. They act as Cloud (as in 0.9.1) until a sign-in
  there finds it saying `"personal"`, which writes the door's kind onto every vault kept there (`keep()`).
- **Hosted Cloud's mailed-invite accept changed** (`sharing.ts acceptWithCode`, rounds 8–13). At `701935c0` a 2xx
  whose body named no `vault` string was an error; now any 2xx that isn't an HTML page is a yes (the mailed code is
  cleared and the invite's own vault and level are used), and an answer with no level takes the invite's (one the
  app doesn't know is read). Nobody checked what Cloud's `/account/invites/accept` answers on success; if it always names the vault,
  nothing changes there (open question below).
- **A hub that answers no descriptor (404)** keeps what this device already kept of its door, and a vault new here takes
  that only when the vaults kept there agree (`signInFlow.ts keep`). Its public name goes. This is the App's own
  rule, not the contract's: the contract says nothing about a door that stops describing itself.
- **0.9.1 shells** (no Rust change): TS only ever passes the canonical issuer to `key_sign_in`, `hub_vaults`,
  `hub_home_records` and `hub_sharing_tool`, so `signed-in-hubs.json` and `forget_hub` stay consistent. The one
  exception is `hub_accept_invite`, which gets the invite link's origin. It signs and posts to that same origin
  (contract item 5) and records nothing.

## Rust `door.rs` follow-ups (for the build with Cargo; pairs with `qq6hqc84`)

1. **Loopback http.** Blueprint §4.1 refuses http for split pairing in production. The contract allows loopback
   http in dev, and TS now accepts it only between two loopback names. Make `check_mutual_attestation` match:
   `hub_origin` on both sides, same scheme, instead of `allow_loopback_http=false`.
2. **Exact-origin entries.** Compare each `bound_origins` entry as the exact serialized origin (blueprint's note
   after §4.2.1), the same as `address.ts exactOrigin`.
3. **Attest by `bound_origins` only.** Ignore `public_origin` and `front_door` (the TS side no longer reads them).
4. **`resolve_hub` is optional now.** TS resolves the issuer first, so the five commands always get it. It is still
   worth adding inside `hub_accept_invite`, so an invite on the public name is accepted on the issuer, and
   `note_hub` can record the pair.
5. **Pairs registry, broker re-checks and cookie clearing** (blueprint §4.2.3, §4.2.5, §4.3). Still open. The TS side
   now lists `publicOrigin` in `knownHubs()`, which covers `Broker::open` for sessions opened after sign-in, not
   `relay_auth` for sessions already open.

## Checks run

- `npm ci --offline --ignore-scripts` from the local npm cache (no network).
- `npx tsc -b --noEmit`: exit 0.
- `npx vitest run`: totals in the run report.
- A real run over HTTP: two loopback servers standing in for a public name and an issuer, with the real `describe()`
  and Node's `fetch`. The public name resolves to the issuer, and the issuer read alone makes one request. Refused: a
  redirect to the public name, an unlisted name, and an issuer that answers 404. An issuer that never answers
  holds a sign-in typed by the public name for 4 s at most.
- `cargo test --lib --offline -- door:: forget::`: 16 passed (Rust untouched), run before the TS-only commits of
  rounds 9–13 and not rerun (no Rust changed since).
- Red-proof: each fix above was reverted once, its test went red, and the fix was restored. Exceptions, with no
  test of their own: New vault's refusal wording (`signInFlow.ts placeOf`), ShareFolder's copy of the name rule
  (`NewVault.tsx`), and the `heldVaults`/`otherVaults` AI-page rows (`vaultsDeps.ts`, `vaultList.ts`).
- Real runs of the accept path (rounds 9–14, the real `acceptWithCode` against a loopback server): a 2xx naming a
  vault, with no body, with a cut-off body, with an odd vault name or level, each a yes; an HTML 200, 404 or 405 is
  "couldn't be read" (`not_the_door`), as is a 403; an HTML 429, 502 or 524 keeps its status; a 400 with the door's JSON keeps its
  words and code; a non-text `message` falls back to the status. And `describe()` on a hub answering 404 returns the
  plain hub marked `undescribed`.
- `git merge-tree --write-tree HEAD` against `mts/t-1117-s0s2zug9`, `mts/t-679-lx1qlri7` and `mts/t-601-2w6o6r0t`:
  no conflicts (none of them touches a file changed here).

## Open questions for Cloud / core / Aaron

- **Decision:** when a personal door serves the web build on its own domain, should it get Cloud's one-button start
  and `/?add=` links (gate `App.tsx FirstRun`/`HostedLinks` on `runsCloudWorkers`), or the usual first screen with its
  address filled in (per HOSTING.md, once it says `"personal"`; while doors say `"cloud"` they get Cloud's start)?
- Do a personal door's workers reserve the client name "Parachute" as Cloud's do? The App assumes yes, which is
  harmless if not.
- Does a personal door answer `/account/vaults/<v>/listing` and the token-carrying `create-vault`? On 404 the App
  falls back. A refusal of New vault shows the hub's own words.
- Which origin does a personal door put in an invite link, and does it accept the NIP-98 invite accept on the
  public name? The App signs whatever origin the link names.
- **Cloud:** what does `/account/invites/accept` answer on success? The App now takes any non-HTML 2xx as a yes and
  uses the invite's own vault and level when the answer names none (it can't tell a cut-off yes from a no, and the
  code is spent on a yes).
- Where does a personal door put `vault_url_template` and `account_mcp_endpoint`? The App takes them on the issuer or
  on an origin in `bound_origins`. A third host (a separate vault worker) falls back to `<issuer>/vault/{name}`.
- Signing in by the issuer's address never learns the public name (no second request by design). Its endpoints on
  that name are taken all the same, as the issuer lists it, and `knownHubs()` then holds the vault's own address.
