# Sharing a vault with a friend

T-476, weekend wave 2 item 4. 1.0 is multiplayer: Aaron shares his `recipes` vault with Bo. Bo signs in with his own
key, from his own Parachute, and his edits read "Bo". This note says how, what the first slice builds, and how it
moves onto the 1.0 grants (parachute-core `docs/SPEC-1.0-grants.md`, "Share a vault with a friend", §5.1). Bo,
Aaron and `recipes` are the spec's example names.

**What is judged:** the five steps read as one plain flow; the first slice is honest about what it is (a whole-vault
member on today's hub, not yet a signed grant); the open questions are the right ones.

## The flow, as people do it

1. **Aaron invites.** Vault → `recipes` → Sharing → **Invite someone**. He types who it is for ("Bo") and, the first
   time, his own name as Bo will see it. The app shows one link and **Copy link**. He sends it to Bo however he
   likes. The link works once, for 7 days.
2. **Bo accepts.** In his own Parachute (phone or Mac): Settings → **Accept an invite**, paste the link. The app
   reads the invite first and shows "Aaron invites you to recipes. You can read and change everything in it."
   **Accept** signs the acceptance with Bo's key. The app then signs him in to Aaron's Parachute the usual way
   (Someone else's, Sign in with your key, the hub's Approve) and opens `recipes`.
3. **Bo edits.** In Changes and in a record's History, Aaron reads "Bo" for Bo's edits and Bo reads "Aaron" for
   Aaron's. Each reads "You, here" for their own from this device.
4. **Aaron sees who is in.** Sharing's People lists the people on the vault: Aaron (owner, no End), Bo (reads and changes
   everything, with a short form of his key), and an invite nobody has taken yet. **End** on a person, **Take back**
   on an invite.
5. **Aaron ends it.** **End** on Bo's row. Bo's next request to `recipes` is refused, on every device he signed in
   from, and his app says "You no longer reach recipes." Bo's past edits still read "Bo".

Bo's devices share his one key (KEYRING.md: one personal key, paired to each device). A device with a different key
is someone else, and needs its own invite.

## What Bo reaches

The first slice: **every type, read and change** (the hub's `member` role: read, create, update, delete; no admin, so
he can't change types, keys, sharing or settings, and can't invite anyone).

At 1.0, **every type or some**: the invite carries `types`, and Bo's access becomes a grant with rows (`recipe`,
`cook-log`), held at the vault's one checkpoint (../grants builds it: grants in the vault's own table, read on every
request). The invite screen then gains "Everything / Only these types". A narrow invite never makes a 0.9 role row
(spec §7.3): Bo waits for Aaron's signature instead (open question 1).

## How it works (the first slice)

### Core (hub), one small PR

**Owner calls are signed by the owner's key.** They are tools of the hub's account MCP (`/account/mcp`), beside
`grant-access`, `revoke-access` and `list-access`, under the same gate (`callerCanAdminVault`: admin on that vault).
The app reaches them as it reaches `list-vaults`: a request its key signs (NIP-98). A vault token or a named key
(an AI's) never has admin, so it can't invite, list or end.

| Call | Who | Does |
|---|---|---|
| tool `invite-to-vault {vault, name, from}` | the owner's key | a single-use invite for `member` on `vault`, 7 days. Answers `{id, vault, name, code, url, expires_at}`; the code is shown once, the hub keeps its hash. `from` becomes the owner's name on this hub. |
| tool `list-access {vault}` (exists) | the owner's key | gains `name` on each row and `invites: [{id, name, expires_at}]` for the vault's open invites. |
| tool `take-back-invite {vault, id}` | the owner's key | takes back an open invite. |
| tool `revoke-access {pubkey, vault}` (exists) | the owner's key | End: removes the role and revokes the person's tokens and consent for the vault in the same transaction (#130). Measured on next: the friend's next request is 401, 2 ms later. |
| `POST /account/invites/look {code}` | anyone holding the code | `{vault, from, name, can, expires_at}`, nothing used up (the app takes the hub from the link). `can` is "read only", "read and write" or "read, write and manage" on a box, `read` or `write` on Cloud; the app takes anything else as read (`inviteLevel`). |
| `POST /account/invites/accept {code}` | NIP-98, the invitee's key | checks the code first; then makes or finds the hub user for that key (`ensureUserForPubkey`); then, in one transaction, gives it `member` on the vault and uses the invite (`recordInviteRedemption`'s zero-rows guard, so two accepts can't both win). Answers `{vault, from, name}`. A key that is already a hub admin or already on the vault is refused without using the invite. |
| `GET /account/vaults/<v>/names?by=<stamp>…` | any token for `<v>` | `{names: {<stamp>: {name, you}}}`: the name for each stamp asked about, and `you` when it is the caller's own. Only people of this vault are named (its owners, its members, and anyone who ever accepted an invite to it, so an ended member's old edits keep his name). It never lists everyone: a caller names only stamps it already sees on records. No keys, roles or invites here: those are the owner's. |

An invite holds only while the person who made it can still run the vault, and only the person's own key (or the
operator) makes or takes one back: an app's or an AI's connection to the account door can't. Renaming a vault moves
its invites; deleting it removes them.

`look` and `accept` give one answer for every failure (404 `no_invite`), so a stranger learns nothing. Both are rate
limited like the hub's other doors.

**A share invite has its own table** (`share_invites`), added when the hub opens, like `keys`: no schema bump (an 0.8
hub still opens hub.db), and the password redemption page (`/account/setup/<token>`), which redeems any open
`invites` row, never sees one, on this hub or an older one it is rolled back to. A leaked code can't become a
password account.

**Names.** The invite holds the name Aaron typed for Bo; that is Bo's name on this vault. The acceptance carries no
name, so a leaked link can't name itself. Aaron's name is `from`, kept on his hub user (`users.display_name`, added the same way). The app asks for it
before his first invite (*Your name, as the people you share with see it*), keeps it on the device and sends it with
each invite; on Parachute Cloud it is the account's own too (`GET /account/summary` and `PUT /account/display-name` `display_name`, editable in Settings ›
Your account; a Cloud that omits `display_name` or answers 404 leaves the device's name standing: T-641). Names
are shown, never checked: authority comes from the key and the role. Bounded: 1 to 40 characters, no controls or invisible formatting (the joiners U+200C and U+200D stay), and not "You".

**Attribution.** Every write already carries `by` = the hub user who wrote (the token's `sub`) and `via` = what wrote
it. The slice changes no stamp; the app names `by` through `names`.

### App, one PR

- **Sharing** (Vault applet): one list of who reaches the vault ([VAULT.md](../VAULT.md) "Who reaches a vault"): your
  AIs and agents first, then **People** (each person with what they can do, **End** for members, open invites with
  **Take back**), then apps and devices; **Invite someone** (for whom, your name the first time, Make the link, Copy
  link) at the top beside **Connect an AI**. A person is one row there, never also one row per sign-in of theirs, and
  End on that row ends their membership (core S10, T-476 one list).
- **Settings → Accept an invite**: paste a link; the app calls `look`, shows who and what, **Accept**; then the
  existing key sign-in to that Parachute, address filled in, "Someone else's" chosen.
- **The key signs two new requests**, each built by the shell from checked fields, never a body handed to it: the
  owner's account-MCP calls above (a fixed list of tools), and `accept {code}`. Native in `door.rs` beside
  `list-vaults`; the e2e signer (`e2eNative.ts`) answers the same calls in tests. The web build has no key: it says
  to use the app on a phone or Mac.
- **Names in Changes, History and a home applet's line**: one rule (`changes.ts` `writer`), at every place a writer is named (Changes, the
  record's History in `modules/vaults.ts`, a home applet's line):
  - this device's sign-in wrote it: "You, here";
  - another person: their name ("Bo"), through their own Parachute too; their AI, "Bo's claude" ("Bo's Claude" where
    the vault names its writers). Where the hub calls Parachute's own sign-in an app, as core 0.9.1 calls every OAuth
    sign-in, a client id the hub made whose name is the app's own pattern ("Parachute", "Parachute on Mac") still reads
    as that person, never as you. A known gap: any app may name itself so. It is narrower than before vaults listed their
    writers, when every client id read as its person; it closes when core vouches for Parachute's own sign-in (kind
    `person`). Your own Parachute on another device, named so, reads "Parachute on Mac (an app)" until then, and Made by
    lists it apart from You, as one of your apps: a name never makes a writer you;
  - you elsewhere, only on the vault's word and made only by the app: a writer of kind `person` (on Parachute Cloud
    only Parachute's own web app; on a box a key a person holds), named by an app or by no more than its client id,
    for no one stamped, your account, or the person the vault says is you: "You, on your phone", "You, in Parachute on
    Mac" (the device from the app's own name pattern), else "You, in another app of yours"; for someone else, their
    name or "Someone else's Parachute". A name never makes a writer you; a key a person minted by name reads by it;
  - an app the vault names (`GET /api/writers`: the name the app registered and the person approved), always with
    the app mark: "Claude (an app)", "Bo's Claude (an app)". A name that could pass for something else (two scripts,
    an invisible character, the app's own words, a person of the vault) isn't shown: the stamp's words instead. Two
    writers shown alike on one screen are numbered: "Claude (an app) (2)";
  - the making of a record an import made (its receipt lists it): "The Notion import"; another writer's import, "The
    Notion import, by Claude (an app)";
  - no name known (a released core, which has no writers list; a stamp of no one in the vault): as today. A record
    opened straight from a link draws at once from the kept copy with the names already known, and asks for the rest
    (people and writers) behind it, drawing again once they are read.
- **Ended**: when a vault answers 401 and the hub refuses to refresh the sign-in, Vault (and the note editor) says "You no longer reach
  recipes. Its owner may have ended your access." in place of "Vault rejected the token
  (401)"; for your own vault, "Parachute's sign-in to recipes has ended." Each comes with a Sign in again link that
  opens that vault's row in Settings › Vaults, ready to sign in to it alone (T-592: one helper, src/copy/signInEnded.ts;
  Vault keeps a copy, as an applet can't import app code, and reaches the link through `app.signInAgain`). The same for a record and for a read again; the code never shows. A hub that doesn't
  answer keeps the ordinary problem. Try again stays in each.

### The invite link

`<hub>/invite#<code>`. The code after `#` never reaches a server log. The app reads the hub and the code from the
link; there is no hub page in the slice.

## How this sits on the grant model

| Now (this slice) | At 1.0 (spec) |
|---|---|
| Bo is a `user_vaults` row, role `member` | at the upgrade, a door grant `* read create update delete` (spec §10). When Aaron's shell signs a `by self` grant for Bo's key, the role row is deleted in the same step (§7.3: no 0.9 row wider than the 1.0 reach) |
| the invite is the owner's consent; accept files the role | accept records Bo's key; Aaron's shell signs the grant (it needs Bo's key, which only the acceptance brings) |
| `by` = hub user id; `via` = the app's client | `by` = `nostr:<Bo's key>`, `via` = `grant:<id>`; `names` answers both stamps for one person, since old records keep the old one; `isSelf` changes with `via` |
| End = `revoke-access` | End = a signed revoke; the vault reads grants on every request |
| every type | every type or some (grant rows) |
| `list-access` + `names`; and since T-476's one list each member is already one row of the hub's list (`GET /account/vaults/<v>/statements`, `by: "self"`, their sign-ins folded in; End there ends the role) | members are signed `by self` grant rows in that same list; `names` stays the naming read (spec §7.1 `stamps`) |

What carries over: the invite, `look`, `accept`, the screens and the naming rule. What changes: what accept files,
the stamps, and the token (spec §7.2).

## Not in this slice

Some types (needs ../grants' table). A member's own AI (spec §5.2). A hub page at `/invite`. Telling
Bo he was invited: the link travels however Aaron sends it. "Ended by Aaron" (a 401 can't say who). Naming an OAuth
connector apart from its person on a released core: Bo's Claude connector reads "Bo" there; a vault that lists its
writers reads "Bo's Claude".

## Open, for Aaron and Benjamin

1. **Does accepting finish the share, or does Aaron confirm?** The slice: accepting finishes it (the link is the
   consent; single use, 7 days, named by Aaron, and Aaron sees Bo appear and can End). At 1.0 a signed grant needs
   Bo's key, so Aaron's shell signs after Bo accepts. Lean: a card on Aaron's next open, "Bo accepted. Let him in?";
   one tap, and it is the signature.
2. **Benjamin: may `accept` file a role without the owner's signature after 1.0?** The slice does, as a 0.9 role
   that §10 converts. After 1.0 the lean is no: accept records the key, the owner signs.
3. **Benjamin: which credential signs owner calls?** The slice: the owner's key, NIP-98, at the account MCP, as
   `grant-access` is today. ../grants' `POST /account/keys` should use the same, so the app has one way.
4. **Decision G** (spec): the old `v1/sharing.test.ts` levels-and-groups model. This flow assumes 1.0 replaces it.
5. **Cloud**: settled (T-476, Aaron's five calls of 11-30). Parachute Cloud shares by email; see "On Parachute Cloud"
   below. The door contracts record both ways (`deliberate.json` `share-a-vault`, `share-by-email`).
6. **Which app wrote.** Settled (T-476): the vault lists its writers (`GET /api/writers`: each stamp with the name the
   person approved and its kind), so "You, on your phone" and "Bo's Claude" read apart from "You" and "Bo".
7. **A device gate on inviting.** Invite and End are signed with the everyday key, with no device unlock. Lean: put
   them under the approvals level (KEYRING.md), since an invite lets a person in.

## On Parachute Cloud: by email (T-476)

Aaron, 11-30, on the five leans: no held keys; Cloud first, then a person's own Cloudflare door (after its gate); a code
before anything opens; can change or can only read, the whole vault, free, owns nothing, about ten to a vault.

1. **Aaron invites.** Sharing → **Invite someone** → their email, what he calls them, **Can change** or **Can only
   read** → **Send**, after the app's own sheet. Cloud mails the invite (`POST <cloud>/account/vaults/<v>/invites`).
2. **Bo opens the mail.** The link is the app's own page, `<app>/invite#<code>`: it shows who (the name Aaron gave
   himself and his address), which vault and what Bo may do, and opens nothing. **Join as bo@…** mails him a 6-digit
   code (Cloud's sign-in code: 10 minutes, five tries). He types it: the app sends it on the invite's own origin (`my.`, where
   Cloud keeps a person's sign-in: its authorize page is served there), so he is in and signed in as that address (an account with no vault of its own, free), and the vault opens
   as someone else's. No password, no app, no key. A forwarded mail lets nobody in.
3. **Bo works.** Parachute's own web app is the only app Cloud lets into a shared vault in this slice, at his level,
   never admin. His writes are stamped with his account, and Changes names them "Bo" (`/account/vaults/<v>/names`).
4. **Aaron's list** says "Bo · can change · bo@… · signs in by email" (or "with their key", once Bo links his own key
   to his account: an invite by email then reaches that key too, accepted with the account token the key signs in to).
5. **End or Leave.** Aaron's **End**, or Bo's **Leave** (Settings, on the vault's row: "Shared with you", with **Take
   a copy** first, the vault's export; also in Vault's Sharing for someone who has a vault of their own), ends the membership: his tokens are revoked and the vault refuses him from its next
   request. A handover of the vault, or either account's delete, ends every member too.

The sharing calls (people, invite, take back, end, leave) use the vault's own sign-in: one past its time (about half
an hour) is renewed once and the call sent again; a renewal Cloud refuses says "Parachute's sign-in to recipes has
ended. Sign in again in Settings › Vaults." An applet's call that asks on the app's own sheet waits for the person as long as
the sheet is up, so the answer after Send always lands (the Sent line, the row, or what Cloud said, in its words).

Not in this slice: phones and Macs open a shared Cloud vault in the browser for now (the installed app's sign-in to a
shared vault, and a member's own AI, come next); the personal Cloudflare door refuses these routes until its gate.

## Working rules in shared vaults (T-641 Slice A2)

**Hidden for now (T-657, 12-09):** the app's working-rules screens below show only with `SHOW_WORKING_RULES_UI = true` (`applets/vault/helpers.tsx`, now `false`; Cloud #520 keeps the same switch). The module, `src/vault/manage.ts` and its guards stay; user-facing copy says *vault*, never *notebook* (`src/copy/vocabulary.test.ts`), and the Sharing button is **What your AI may do here**.

On Parachute Cloud (Cloud PR #518, Core PR #246), a shared vault's working rules (records of type `parachute/skill` on a schema-34 vault, core #247; plain `skill` before it, T-643) follow an asymmetric rule:

- **The owner is never pinned.** Only the owner can write a vault's working rules, and Core's brief tells the owner's AI they always count. Cloud returns no `skills` field on `GET /account/vaults/<v>/brief` for the owner and refuses `PUT /account/vaults/<v>/brief { follow, from }` with `409 own_vault`. Accordingly, the app **never** calls `PUT /account/vaults/<v>/brief` with `follow` or `from` as the owner — neither after **Use as working rules** nor on an invite.
- **Members read before their AI uses working rules.** `GET /account/vaults/<v>/brief` returns optional `skills: { state, rev?, followed_rev?, count?, at? }`.
  - On the **Vaults** list, a shared vault shows **Rules changed · Read** (`state === "changed"`) or **Working rules · Read** (`state === "not_followed"` with `count > 0`), opening Cloud's `/account/shared-vault?vault=<name>` review page; where the app knows no such page, the row only says *Working rules changed* or *Working rules waiting*.
  - On the shared vault's **Sharing** sheet, the button is labelled **What your AI may do here**, with the current state underneath (*Your AI uses this vault's working rules [since \<date\>]*, *Working rules changed — read them before your AI uses them again.*, or *Working rules waiting for your read.*).
- **Owner visibility and promotion.**
  - On the owner's **Sharing** sheet, `GET /api/skills` populates a quiet summary (*Working rules (N). Your AI uses them.* or *No working rules yet. Turn any note into rules for both AIs.*), and optional `working_rules` on `GET /account/vaults/<v>/people` shows each member's quiet status (*\<Name\>'s AI: uses them [since \<date\>]*, *waiting for \<Name\> to read your change*, *not using them*, or *can't check right now*).
  - On the invite sheet, visibility copy states *Everything in \<name\> becomes visible to \<who\>.* and notes when the vault is currently the owner's main vault.
  - On a non-skill record, the owner sees **Use as working rules**. Everyday sign-in (`src/vault/oauth.ts`) is strictly below admin (refusing any extra scope beyond `read`/`write`), so promoting acquires temporary managing sign-in (`vault:<v>:admin` via `src/vault/manage.ts`), loads the latest record text + last editor + `GET /api/skills` revision, displays the full plain text and required one-line description, and submits ONE admin write (`PATCH /api/records/:id` or `/api/notes/:id`, adding the vault's own working-rules type: `parachute/skill` when `GET /api/vault` says `schema_version` 34 or more, plain `skill` before; core 34 refuses a plain `skill` as `old_platform_name`) guarded by `if_updated_at` and `if_skills_rev`. The module sends only the note's text as stored: text that differs from it, or an `updatedAt` that moved, is refused as `conflict` before the sheet, so an applet can't put its own words under the admin write. Core answers its refusals as `error_type` (`skills_changed`, `conflict`, `skill_needs_admin`); any of them is said in plain language with **Refresh** and never retried. Managing sign-in is given back on finish or **Cancel**, otherwise when managing always ends (leaving, `pagehide`, its 15 minutes). The app has no way yet to stop a note being working rules: the working-rules type is shown as a **Working rules** chip without × (on a schema-34 vault a plain `skill` is the person's own type, shown as it is: each record carries its vault's shape, `Rec.shape`), since taking it off is an admin write too.
- **Backward compatibility.** Older Cloud doors and boxes that omit `skills`, `working_rules`, or `GET /api/skills` (404/405/501) degrade cleanly with zero regressions. User-facing copy uses *working rules*, *use*, and *vault* — never *notebook*, *skill*, *revision*, *pin*, or *follow*.

## Subtract

The shared-vault invite of 0.9 (`POST /api/invites` with `vault_name` and `provision_vault = 0`) makes a password
account with `write`, which is admin. Invite someone replaces it for sharing. It still works today; a follow-up core
PR makes `/api/invites` refuse `provision_vault = 0` once Invite someone is on Aaron's devices (target 11-28, the
preview week), and `/api/invites` stays for making accounts. The hand-run `grant-access` in OTHER-PARACHUTES.md §1
becomes Invite someone; the tool stays for operators.

## What was built (11-21)

Core: parachute-core #141 (the tools, `look`, `accept`, `names`, `share_invites`; a door contract, box only). App:
the Sharing People section, Settings → Accept an invite (`/accept`), the native `hub_sharing_tool` and
`hub_accept_invite` in `door.rs`, the naming rule (`changes.ts` `writer`), the ended words; `e2e/sharing.spec.ts`
runs the whole story with two profiles on one hub. In the e2e Bo has his own Parachute (the suite's second hub)
with his own home vault, as a real Bo would: Parachute's own applets run from a home vault.

## Review

A fresh Fable reviewer read the first draft (11-21) and said FIX. What changed: owner calls signed by the owner's key
at the account MCP, not a vault token (a named AI key would otherwise have invited people); a `look` call so Bo reads
the invite before he accepts; share invites are their own kind, refused by the password page; names come from the
invite, not from the acceptor, and an ended member keeps his name; one naming rule at all three places, with "You"
across devices; `names` tells a non-owner names only; accept is checked first and filed in one transaction; the 1.0
table says what changes (door grant at upgrade, role row deleted when signed, stamps and `isSelf`); "ended by Aaron"
became "You no longer reach recipes", since a 401 can't say who.
