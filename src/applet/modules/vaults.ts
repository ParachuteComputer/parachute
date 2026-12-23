// vaults module: what an applet may do across the person's vaults, only for the words its note's `fields.app` names
// (app.ts), which the person allowed on its card. The Vault applet (applets/vault.tsx) is built on it; any applet may
// ask, and its card says so, stressed. An applet in someone else's vault asks the app for nothing (discovery.ts).
//
//   vaults        (read the vaults the person gave it, docs/ACCESS.md proposal 5; change records there where the person lets
//                 Parachute change them). Every call that names a vault refuses any other: "not one of the vaults you gave it"
//     list()                                   the vaults it was given: {key, name, host, mine, home, level, connector, view, reach}
//     ask()                                    during a tap, the shell's own sheet: which vaults it may reach. {changed}; the
//                                              applet never sees the list picked from, and can't set the pick itself
//     hubs()                                   each hub those vaults are on: {host, address, vaults}, `address` the one
//                                              address an AI gets there for every vault (null: a vault's own only)
//     others() / hide({ref, hidden}) / openOther({ref})
//                                              Parachute's own Vault only (T-476): the vaults the person reaches that this
//                                              device doesn't hold; hide one from its list or show it again, and open one
//                                              for reading (both during a tap); refused to any other applet
//     newVault({vault?, folder?})              Parachute's own Vault only: the shell's New vault screen, during a tap;
//                                              with a folder of a vault: Share this folder (its notes move to the new vault)
//     move({vault, id, if_updated_at, to, folder, name?})
//                                              a note to another folder of its vault, `name` its new name if given (T-568:
//                                              any applet; the same note, a new path); to another vault (a copy there, the
//                                              original deleted), Parachute's own Vault only, during a tap: {id, vault, path}
//     types({vault})                           its types and tags, with counts and declared fields
//     query({vault, type?, tag?, search?, path?, where?, sort?, limit?, offset?})
//                                              a page of records (no body): {records, more}
//     get({vault, id})                         one record: body, fields, types, tags, links both ways, who and when
//     file({vault, id, path})                  the bytes of a picture attached to that record ({type, bytes}; `path` as its
//                                              words link it, /api/storage/<date>/<file>), to draw its pictures: only one
//                                              the hub lists as the record's own, 25 MB at most (docs/design/PICTURES.md)
//     history({vault, id})                     its kept versions, newest first; version({vault, id, ix}): one of them
//     changes({vault, since, offset?})         what changed since, newest first, by whom (applet/changes.ts):
//                                              {changes, deletes: "shown" | "hidden", more, until} (until: the
//                                              latest time a change not read yet can have, null when all is read)
//     compare({vault, id, before, after})      a change's two sides: {before, after}, each {path, body, fields, types?,
//                                              tags?} or null (made by it; deleted by it)
//     restore({vault, id, ix, if_updated_at?}) put a record back as version ix holds it (a deleted one comes back):
//                                              a change of its own, kept in history; never rewrites it
//     remove({vault, id, if_updated_at, ask?}) take away a record another app or AI made, or one a put back re-made
//                                              (putting it back); with `ask` (the person's own Delete) any, only after
//                                              their yes on the app's own sheet. A plain delete, its tombstone kept; never the app's own
//     update({vault, id, bytes})               a change, as JSON text in bytes (past the 8 KB a call carries):
//                                              {if_updated_at, if_body_rev?, body?, fields?, types?: {add?, remove?}, tags?: {add?, remove?}}
//     create({vault, bytes})                   a new record: {path, body, types?, fields?, tags?}
//     watch({vault, type?}) / unwatch({id})    changes as they land: events `vaults.events` {id, upsert?: record, remove?: id}
//     packs({vault}) / addPack({vault, id})    Parachute's starter packs and the vault's own; apply one (packs.ts)
//     importNotion({vault})                    during a tap, the shell's picker for a Notion export, applied as a pack
//     applets({vault})                         the applets in it, as the app lists them: {id, name, glyph, href, allowed}
//                                              (their code is never handed over; a tap on one goes through `app.open`)
//   sharing       (what reaches a vault; and, each after the person says yes on the app's own sheet over a tap of theirs,
//                 what changes who reaches it)
//     access({vault})                          this app's level there, its applets allowed here, the connector address
//     publish({vault, id, on})                 anyone with its link may read the record (on), or no longer (off: no sheet)
//     revoke({vault, noteId})                  take an applet's access back
//     readOnly({vault})                        let Parachute only read the vault again
//     people({vault})                          who else is in the vault, for its owner: {people, invites}, or
//                                              {people: null, why} where this can't be read (docs/design/SHARING.md)
//     invite({vault, name, from?})             a link that lets one person in (read and change everything): {url, ...}
//     invite({vault, name, from?, email, can}) on Parachute Cloud: an invite mailed to `email`, can "write" or "read"
//     leave({vault}) / copy({vault})           a vault someone shared with you (Cloud): leave it; save a copy first
//     takeBack({vault, id})                    an invite nobody took yet, taken back
//     end({vault, key})                        a person's access ended: their next request is refused
//     reach({vault})                           who reaches the vault, each key, AI, app and person by name (level 6,
//                                              T-476): {managing, lists, rows: [{id, name, who, app, can, types, until,
//                                              lastUsed, self, member?: {key, role}}] | null}; a person is one row with
//                                              all their sign-ins; null while Parachute isn't managing it (`manage` asks);
//                                              `lists` false where the hub has no such list (an older hub, Cloud for now)
//     manage({vault})                          ask the hub to let Parachute manage who reaches it, until the person
//                                              leaves (the page goes to the hub, or its key door, and comes back)
//     giveKey({vault, name, can, types})       a key for an AI (listed as an agent's): read, or read and change (`can`), all types (null) or
//                                              some; its secret is shown once on the app's own sheet, never to the
//                                              applet: {name, until, types, address}
//     endReach({vault, id})                    end one: its next request is refused; a person's row ends their membership
//     stopManaging({vault})                    give the hub's yes back now (leaving Sharing does)
//     manage({vault, record})                  (T-641 A2) the same yes, back to that record's "Use as working rules"
//     workingRules({vault, id?})               the vault's working rules (`GET /api/skills`): {supported, rev, count,
//                                              skills, managing, record?}; supported false on an older door; a
//                                              record (`id`), or the rules' names, only with `vaults` too
//     useAsWorkingRules({vault, id, bytes})    while managing, after the person's yes on the app's own sheet: one admin
//                                              write making the record working rules (its description; its text as
//                                              stored, never other text), refused if it or the rules changed meanwhile;
//                                              needs `vaults` too
//
// What it never does, whatever the card says: change a code record (HTML, TSX, JSX) or one carrying an applet's,
// component's or the app's own name (`applet`, `component`, `parachute-*`: its settings, apps, approvals, keys), give or
// take away such a name, or publish a record (the `publish`/`published` tag or field: that is `sharing`'s, behind its
// sheet), or change a published record without the person's yes on the sheet, or write into `Applets/`, `Parachute/` or
// `.parachute/`, except saved views
// (`Parachute/Views/…`, `parachute-view`), which are the Vault applet's own records. Every call costs the frame's read
// budget; a change to a vault held only for reading is refused and the person is asked (vault/writeAsk.ts).
import { CODE_PATH, isCodeExtension } from "../code.ts";
import { ContractError, ERROR_CODES, hasHidden, hasOnly, plain } from "../contract.ts";
import { canVaultsRead, canVaultsReadRecord, canVaultsWrite, isShellPath, SAFE_CREATE_EXTENSIONS, VIEWS_FOLDER, type RecordRef, type SafeCreateExtension } from "../tiers.ts";
import { attachedVaultsMedia, attachmentLists, bareName, checkListedAttachment, DEFAULT_TEXT_WINDOW, embedMarkdown, FILE_MAX, fileKind, imageDimensions, isSafeTextBytes, mediaType, normalizeAttachments, sliceTextWindow, storagePath, type Attachment } from "../files.ts";
import type { ChosenFile } from "./app.ts";
import type { Manifest, Progress } from "../upload.ts";
export { storagePath };
import { MAX_THUMB_WIDTH, MIN_THUMB_WIDTH, resizeImage, type MediaCache } from "../../vault/mediaCache";
import { cappedBytes, MEDIA_MAX, TOO_LARGE, type MediaViewerItem, type MediaViewerSession } from "../../shell/mediaViewerState";
import { audioSegmentPaths } from "../../shell/audioPlayer";
import type { UniModule } from "../router.ts";
import type { AppWord } from "../app.ts";
import { packMethods } from "./packs.ts";
import { cleanFolder, moveRecord, pathIn } from "../../vault/move.ts";
import { importName, isSelf, makerOf, namesOf as peopleNamesOf, readChanges, readImports, readWriters, writer, writerKey, type Imports, type PeopleNames, type Writers } from "../changes.ts";
import { keptWriters } from "../../vault/writersKept.ts";
import type { Words } from "../../vault/words";
import type { WorkingRuleItem } from "../../vault/manage";
import { isAppOwn, titleOf } from "../../vault/notes";
import { linksOf, type LinkGroup } from "../../vault/links";
import { ATTACH_OFFLINE, ATTACH_TOO_LARGE_OFFLINE, isOfflineFailure, neverLanded, NOTE_DELETED, validateFields } from "./vault.ts";

export type HeldVault = { key: string; name: string; host: string; mine: boolean; home: boolean; level: "read" | "write" | null;
  /** Parachute's own Vault only: the person reaches more than this one vault (another held, one not opened here, one
   *  shared with them), so Vault's screens know without asking for the others on every load */
  several?: boolean;
  /** The vault the applet runs in (T-568): an applet held to one vault of several works in this one. */
  here?: boolean;
  /** where an AI connects to this vault only (`<vault>/mcp`): the vault's own address, nothing secret */
  connector: string;
  /** where anyone with the link reads a published record: this plus its id (`<vault>/view/`); null where the hub has no
   *  such page (Parachute Cloud, for now) */
  view: string | null;
  /** who can open the vault's address: only this device, devices on the person's network, or anyone */
  reach: "this-device" | "network" | "anyone";
  /** it is on Parachute Cloud (vault/onCloud.ts): who reaches it is on Cloud's account page, Settings › Your account */
  cloud?: boolean;
  /** its hub's origin and its name, `<hub> <vault>`: how a hidden vault is named (T-476) */
  ref?: string;
  /** someone else's vault: what the person may do there themselves, as its door said at sign-in (Parachute Cloud's
   *  `shared` rows, T-476); absent where no door said (a box): the write ask is then the door's to refuse */
  may?: "read" | "write";
  /** Parachute's own Vault: hidden from its list by the person (T-476) */
  hidden?: boolean;
  /** Parachute's own Vault: its door's page where the person says what their AI may do in this vault someone shared
   *  with them (Parachute Cloud, T-476) */
  aiPage?: string;
  /** In the installed app on Parachute Cloud: Cloud's front door URL, where inviting people opens in the browser for now. */
  browserInvite?: string };
/** A vault the person reaches that this device doesn't hold (T-476, Parachute's own Vault only): one of theirs the hub
 *  listed and they haven't opened here, one someone shared with them, or one on another Parachute their AI reaches
 *  through Cloud's account door (`elsewhere`, never opened in the app yet). `page`: where the person says what their AI
 *  may do there (or, for `browserOnly`, Cloud's front door to open in the browser). */
export type OtherVault = { ref: string; name: string; host: string; mine: boolean; may: "read" | "write" | null; hidden: boolean; elsewhere: boolean; page: string | null; browserOnly?: boolean };
/** A hub the device holds vaults on, and the one address an AI gets there (T-476: `<hub>/mcp`, every vault the person
 *  lets it reach), or null where each vault keeps its own address. `vaults`: the keys of the vaults held on it. */
export type HubRow = { host: string; address: string | null; vaults: string[] };
/** A record as the module hands it on: record words, types apart from tags. */
export type Rec = {
  id: string; path: string; extension: string; title: string; createdAt: string | null; updatedAt: string | null;
  types: string[]; tags: string[]; fields: Record<string, unknown>;
  /** the app's own record (its settings, approvals, saved views, an applet's code): left out of what the person wrote */
  own: boolean;
  /** read from a schema-34 vault (records.ts): Parachute's own names there are `parachute/*` types, so its working rules
   *  are `parachute/skill` and a plain `skill` is the person's own type (applets/vault/helpers.tsx rulesTypeOf) */
  shape?: "v34";
  /** its first words on one line, as the hub's lists carry them (a list has no body): for a line under its title */
  preview?: string;
  body?: string; body_rev?: string; createdBy?: string | null; createdVia?: string | null; updatedBy?: string | null; updatedVia?: string | null;
  /** its links both ways (`include_links`), each far end one the caller may read (A5): its relationship; and on schema
   *  35 (src/vault/links.ts) the title of the far end, how the link was written (`via`) and the words that name it */
  links?: { dir: "out" | "in"; id: string; path: string; relationship: string; title?: string; via?: "body" | "field" | "link"; written?: string }[];
  /** schema 35: links by their words alone, whose record isn't there (or isn't one the reader sees) */
  unresolved?: { relationship: string; written: string; via?: "body" | "field" | "link" }[];
  /** schema 35: links out of the vault (`href`: the URI as written, any scheme; `label`: its words). Shown, never opened
   *  here: the kit's Link opens only the schemes links/out.ts allows (T-1527) */
  external?: { relationship: string; href: string; label?: string; via?: "body" | "field" | "link" }[];
  /** schema 35: how many links of each relationship there are, of which `links` holds up to five (D11) */
  linkGroups?: { dir: "out" | "in"; relationship: string; via?: "body" | "field" | "link"; label?: string; count: number; more: boolean; shown: number }[];
  /** asked with `named` (a list) or by `get`: who made it, as a person reads it (changes.ts `writer`), whether this
   *  device's Parachute did, which writer it was (`writerKey`), and the maker as the Made by filter needs it (`Maker`) */
  madeBy?: string; madeMine?: boolean; madeFrom?: string; maker?: Maker;
  changedBy?: string; changedByOther?: boolean;
};
/** Who made a record, for a list's Made by filter (T-641): their `by` stamp and the writer (`via`); the person, as the
 *  vault names them (null: unnamed); whether it was the person themselves (any of their devices or keys) and whether
 *  it was an AI or an app of someone's own (a named key that isn't a person's own Parachute). */
export type Maker = { by: string | null; via: string | null; person: string | null; you: boolean; ai: boolean };
export type TypeRow = { name: string; kind: "type" | "tag"; count: number; description: string | null; fields: Record<string, { type?: string; enum?: unknown[]; description?: string }>;
  /** The vault's working-rules type: its plain `skill` below schema 34 (on 34 they are `parachute/skill`, never listed). */
  rules?: true };
export type Version = { ix: number; at: string; actor: string | null; via: string | null;
  /** level 5: what the write was (`update`, `restore`, `delete`, …), the key's kind, the writer as a person reads it */
  op?: string; kind?: string | null; who?: string; mine?: boolean;
  /** which writer it was (changes.ts `writerKey`), for the screen to tell two writers shown alike apart */ from?: string };
export type AccessRow = { level: "read" | "write" | null; mine: boolean; home: boolean; hub: string; connector: string; applets: { noteId: string; name: string; glyph: string; since: string | null; changes: boolean }[] };
export type AppletRow = { id: string; name: string; glyph: string; href: string; allowed: boolean;
  /** a copy of one of Parachute's own kept in the vault (the old Add Capture wrote these): its name, to tell the two apart */
  copyOf?: string;
  /** its own files, when it is a folder of records (`Applets/Reading/shelf`…): their names */
  files?: string[] };
export type WatchEvent = { upsert?: Rec } | { remove?: string };
/** A person in a vault, as its owner sees them (the hub's `list-access`): their key, what they may do, their name. */
/** An address as Cloud takes one for an invite; a Cloud account's id (a person on a vault there, T-476). */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export type WorkingRulesStatus = { state: "using" | "changed" | "not_using" | "unknown"; label: string; at?: string };
export type WorkingRulesSnapshot = { supported: boolean; rev: string | null; count: number; skills: WorkingRuleItem[]; managing: boolean; record?: Rec };
export type PersonRow = { key: string; name: string | null; role: "read" | "member" | "write" | string;
  /** on Parachute Cloud (T-476): their address, and whether they sign in by email or with their own key */
  email?: string; signsIn?: "email" | "key";
  /** on Parachute Cloud (T-641 A2): whether this person's AI uses this vault's working rules */
  workingRules?: WorkingRulesStatus };
export type InviteRow = { id: string; name: string; expires_at: string; email?: string; can?: "read" | "write" };
export type PeopleRow = { people: PersonRow[]; invites: InviteRow[];
  /** the person's own name as the people they invite see it, kept on this device (null: not given yet) */
  from?: string | null;
  /** the hub invites by email (Parachute Cloud), not by a link the owner sends */
  byEmail?: boolean } | { people: null; invites: null; why: "no_key" | "not_owner" | "no_hub" | "unknown_key" };
/** One key, AI or app that reaches a vault, as the hub lists it (vault/manage.ts): what it may do, to which types (null:
 *  all of them), until when. `self`: this device's Parachute. */
export type ReachRow = { id: string; name: string; who: "person" | "agent" | "app" | "service"; app: string | null; can: "read" | "change" | "manage" | "backup";
  types: string[] | null; until: string | null; lastUsed: string | null; self: boolean;
  /** a person the vault is shared with (one row for them and all their sign-ins): their key, their role there */
  member?: { key: string | null; role: string };
  /** whose key this is, when a person's you share with (a key they made) */
  of?: string };
/** A key just made for an AI, as the shell has it (its secret shown once on the shell's own sheet), and where it connects. */
export type GivenKey = { name: string; token: string; until: string; types: string[] | null; address: string };

/** The shell's side: requests on the vault's own API with the app's sign-in (a change to a vault held for reading
 *  throws the write ask before it is sent), and what the app knows of each vault. */
export type VaultsDeps = {
  list(): HeldVault[];
  /** The shell's own sheet that changes which vaults it reaches, opened during a tap: whether the pick changed. Rejects
   *  without a tap (notTapped). Absent: this shell can't. */
  ask?(): Promise<boolean>;
  /** The hubs of `list()`, each with its one address (what its description says; null when it can't be read). */
  hubs?(): Promise<HubRow[]>;
  /** Parachute's own Vault (T-476): `list()` once what the person hid is read (the hidden marks are kept with them). */
  listed?(): Promise<HeldVault[]>;
  /** Parachute's own Vault (T-476): the vaults the person reaches that this device doesn't hold. */
  others?(): Promise<OtherVault[]>;
  /** Parachute's own Vault: hide a vault from its list, or show it again (kept signed where the key is); during a tap. */
  /** Parachute's own Vault: after its list was shown with what the device kept, whether the read under way changed it. */
  settled?(): Promise<boolean>;
  hide?(ref: string, hidden: boolean): Promise<void>;
  /** Parachute's own Vault: open a vault this device doesn't hold, for reading (the hub's consent); during a tap. The
   *  page leaves for the hub. */
  openOther?(ref: string): Promise<void>;
  /** Parachute's own Vault: the shell's New vault screen (T-476), during a tap; `folder`: Share this folder, from `vault`. */
  newVault?(share?: { vault: string; folder: string }): Promise<void>;
  /** Parachute's own Vault (T-476): it may move notes to another vault, during a tap of the person's. Within a vault any
   *  applet with `vaults` may move (and rename) a note (T-568): a new path, the same note, as a change is. */
  moves?: { tapped(): boolean };
  /** Parachute's own Vault: what the person says of a vault for their AI (its line, whether it is their main vault),
   *  kept by the vault's door; null when the door keeps none. `say` sets the line, during a tap. */
  words?(key: string): Promise<Words | null>;
  say?(key: string, line: string): Promise<Words | null>;
  /** GET/POST/PATCH/DELETE/PUT under the vault's API (`/records…`, `/types…`; PUT only for a pack's types, packs.ts), its JSON; a 404 rejects with `not_found`. */
  request(vault: string, method: "GET" | "POST" | "PATCH" | "DELETE" | "PUT", path: string, body?: unknown): Promise<unknown>;
  /** Upload a file to the vault's storage (multipart, for Notion import attachments); absent: attachments are skipped. */
  upload?(vault: string, name: string, bytes: Uint8Array, mimeType: string): Promise<{ path: string; mimeType?: string }>;
  /** Resolve a picked file handle from `app.pick({ bytes: false })` on this screen. */
  files?(handle: string): ChosenFile | undefined;
  /** Upload and attach a picked file handle onto a record in `vault` (same resumable path as `vault.upload`). */
  attachFile?(vault: string, id: string, chosen: ChosenFile, progress: (p: Progress) => void, closed: () => boolean): Promise<Manifest>;
  /** This device's Parachute in that vault: the client id its key is named for (its writes are `key:<id>`, or
   *  `key:<id>-2` … for another sign-in), when it signed in as an app. */
  self?(vault: string): string | null;
  /** The person's own account on that vault's hub (their sign-in's subject), when known: a write for it by no named key is theirs. */
  account?(vault: string): string | null;
  /** A record's GET for what a screen shows (the `get` call), answered at once from what was read before while the hub
   *  is asked behind it (vault/readCache.ts; the frame is told when the answer differs). Given only for an applet that
   *  draws itself again when told (Parachute's own Vault); absent: `request`. A change, and every check one is judged
   *  on (the types that publish, the record as it is), never reads it. */
  read?(vault: string, path: string): Promise<unknown>;
  /** A read answered from the copy kept of an earlier one when the hub can't be reached (no reader told of it): what a
   *  write kept for later is judged on offline (vaults.queue). */
  kept?(vault: string, path: string): Promise<unknown>;
  /** The bytes of a file in the vault's storage (`path` as the hub lists a record's attachment: `<date>/<file>`);
   *  absent: no file is handed to an applet. Asked only for a path the hub lists as the record's own (`file`). */
  file?(vault: string, path: string): Promise<Blob>;
  /** Optional bounded on-device media/rendition cache shared across screens for `vaults.file`. */
  mediaCache?: MediaCache;
  /** Open the shared shell-owned full-screen Media Viewer for verified attachments. */
  view?(session: MediaViewerSession): void;
  /** The shell's own file picker over the applet, during a tap of the person's (Import from Notion); absent: none. */
  pick?(accept: string[], multiple: boolean): Promise<{ name: string; type: string; bytes: ArrayBuffer }[]>;
  /** The vault's record door: `records` (core 0.9) or `notes` (0.8). */
  door(vault: string): Promise<"records" | "notes">;
  /** Which shape the vault keeps Parachute's own records in (shape.ts), or null when it doesn't say. Absent: not asked. */
  shape?(vault: string): Promise<"v34" | "legacy" | null>;
  watch(vault: string, type: string | null, on: (e: WatchEvent) => void): () => void;
  access(vault: string): Promise<AccessRow>;
  /** The applets in a vault, as the app lists them (names only, never their code). */
  applets(vault: string): Promise<AppletRow[]>;
  revoke(vault: string, noteId: string): Promise<void>;
  readOnly(vault: string): Promise<void>;
  /** The names of a vault's people by their `by` stamps (the hub's `names`); absent: writers are named by key only. */
  names?(vault: string, bys: string[]): Promise<PeopleNames>;
  /** The names already read this session, asked of no one: for a screen drawn at once from what was read before. */
  knownNames?(vault: string, bys: string[]): PeopleNames;
  /** Sharing with people (docs/design/SHARING.md): each a request the person's key signs at the vault's hub. */
  people?(vault: string): Promise<PeopleRow>;
  invite?(vault: string, name: string, from: string | null, by?: { email: string; can: "read" | "write" }): Promise<{ id: string; url: string; expires_at: string; email?: string }>;
  /** Leave a vault someone shared with you (Parachute Cloud), and a copy of it to take first. */
  leave?(vault: string): Promise<boolean>;
  copy?(vault: string): Promise<void>;
  takeBack?(vault: string, id: string): Promise<boolean>;
  end?(vault: string, key: string): Promise<boolean>;
  /** Who reaches a vault (vault/manage.ts), while Parachute manages it; null when it doesn't now; false when the hub
   *  has no such list (an older hub, Parachute Cloud for now). */
  reach?(vault: string): Promise<ReachRow[] | null | false>;
  /** Go to the hub to manage who reaches a vault (or, with `record`, its working rules), coming back to where the applet is. */
  manage?(vault: string, record?: string): Promise<void>;
  /** Current working rules snapshot (`GET /api/skills`) and whether managing sign-in is held (T-641 A2). */
  workingRules?(vault: string): Promise<WorkingRulesSnapshot>;
  /** Promote an existing note to working rules in one admin write guarded by `if_updated_at` and `if_skills_rev`. */
  useAsWorkingRules?(vault: string, opts: { id: string; body: string; description: string; ifUpdatedAt: string; ifSkillsRev: string }): Promise<{ id: string; updatedAt: string | null; skillsRevAfter: string | null }>;
  giveKey?(vault: string, k: { name: string; can: "read" | "write"; types: string[] | null }): Promise<GivenKey>;
  endReach?(vault: string, id: string): Promise<void>;
  stopManaging?(vault: string): void;
  /** The shell's own sheet showing a key's secret once (the applet never gets it). Absent: nothing shows it. */
  reveal?(k: { name: string; vault: string; token: string; address: string; until: string }): Promise<void>;
  /** The app's own yes-or-no sheet over the applet, after a tap of the person's in it: "yes", "no", or "untapped" (no
   *  live tap in the applet, so no sheet was shown). */
  confirm(q: { title: string; body: string; act: string }): Promise<"yes" | "no" | "untapped">;
  /** Writes kept on this device until a vault can be reached (vault/outbox). */
  outbox?: {
    queue(vault: string, w:
      | { kind: "create"; path: string; body: string; types: string[]; tags: string[]; fields?: Record<string, unknown>; after: string[]; madeAt?: string }
      | { kind: "change"; id: string; path: string | null; body?: string; fields?: Record<string, unknown>; types?: NameChange; tags?: NameChange; base: { updatedAt: string; bodyRev: string | null } | null; after: string[] }
      | { kind: "attach"; id: string; path: string | null; bytes: ArrayBuffer; type: string; name?: string; width?: number; height?: number; after: string[] }): Promise<VaultsQueuedRow>;
    ready?(): Promise<void>;
    /** Its own create to `vault` not sent yet, by the record's id: where it goes (null: none). */
    ownCreate?(vault: string, id: string): { path: string } | null;
    list(vault?: string): VaultsQueuedRow[];
    subscribe(cb: () => void): () => void;
  };
  /** Open the shell's Conflict Compare screen for an unresolved conflict item in `vault`. */
  openCompare?(vault: string, itemId: string): Promise<void>;
  emit(event: string, data: unknown): void;
};

export type VaultsQueuedRow = {
  id: string;
  vault: string;
  record: string;
  kind: "create" | "change" | "attach";
  path: string | null;
  body?: string;
  state: string;
  /** needs-sign-in for this one alone (the vault refused it): others still go. "read-only": the sign-in may not write;
   *  "this-one": something else it may not do there (`last` says what) */
  refused?: "read-only" | "this-one";
  madeAt: string;
  last: string | null;
  recording?: string | null;
  attachment?: { name: string; type: string; kind: Attachment["kind"]; size: number; width?: number; height?: number; seconds?: number };
  copy?: { id: string; path: string; of: string } | null;
};

export const QUERY_MAX = 200;
export const OPS = ["eq", "ne", "gt", "gte", "lt", "lte", "in", "not_in", "exists"] as const;
const NAME = /^[A-Za-z0-9][A-Za-z0-9_/-]{0,99}$/;
// a field's name; never one that names an object's own machinery (they key plain objects in the shell)
const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
const FIELD = { test: (x: string) => FIELD_NAME.test(x) && !["__proto__", "constructor", "prototype"].includes(x) };
const ID = /^[A-Za-z0-9_-]{1,64}$/;
/** A key's name at the hub (core keys.ts KEY_NAME_RE). */
const KEY_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
/** A type a key may be held to (core account-keys.ts): printable, no space, not `*`. */
const GRANT_TYPE = { test: (x: string) => /^[!-~]{1,128}$/.test(x) && x !== "*" };
const VIEWS = VIEWS_FOLDER;
const VIEW_TAG = "parachute-view";
/** A saved view on a schema-34 vault (vault/builtins.ts): the one built-in type Vault writes (tiers.ts canVaultsWriteRecord). */
const VIEW_TYPE = "parachute/view";
const GUARDED = ["applet", "component", "parachute-pointer"];
/** What makes a record readable by anyone with its link, on the hub (core routes.ts `isNotePublished`): the vault's
 *  `published_tag` (`publish` unless its config names another, which only an admin reads), or the field `published`
 *  set to true. No applet sets either through a change: `sharing`'s publish does, after the person's yes. */
export const PUBLISH_TAGS = ["publish", "published"];
export const PUBLISH_FIELD = "published";
const publishName = (t: string) => PUBLISH_TAGS.includes(t.toLowerCase());
/** Is this record readable by anyone with its link, by the hub's default rule (the `publish` tag, or the field)? A
 *  vault's own published_tag isn't read (docs/VAULT.md); `published` as a tag is refused to changes, not public. */
export const isPublic = (r: { tags: string[]; types?: string[]; fields: Record<string, unknown> }) => [...(r.types ?? []), ...r.tags].some((t) => t === "publish") || r.fields[PUBLISH_FIELD] === true;
/** Words for the app's own sheet from what an applet or a record names: no control, hidden or direction-changing
 *  character, so the sheet reads as it is. */
export const sheetText = (x: string) => x.replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, "").slice(0, 200);
/** The person's yes, said as a contract error otherwise. */
async function askFirst(deps: VaultsDeps, q: { title: string; body: string; act: string }) {
  const a = await deps.confirm(q);
  if (a === "untapped") throw new ContractError(ERROR_CODES.failed, "needs_tap: it asks while you tap in it");
  if (a !== "yes") throw new ContractError(ERROR_CODES.failed, "not_confirmed: the person said no");
}
/** A name the app keeps for itself (an applet's, a component's, the app's own), but a saved view's. */
/** A saved view's own name, either shape's. */
const viewName = (t: string) => t === VIEW_TAG || t === VIEW_TYPE;
/** The names a record (a version, a tombstone) carries: none of the app's own, a saved view's included, may come back. */
const ownNamed = (x: Record<string, unknown> | null) => !!x && ["types", "tags"].some((k) => Array.isArray(x[k]) && (x[k] as unknown[]).some((t) => typeof t === "string" && (appsOwn(t) || viewName(t))));
export const appsOwn = (t: string) => t !== VIEW_TAG && t !== VIEW_TYPE && (/^parachute/i.test(t) || GUARDED.some((g) => t === g || t.startsWith(`${g}/`)));
const str = (x: unknown, max = 300): x is string => typeof x === "string" && x.length > 0 && x.length <= max && !hasHidden(x);
const vaultOk = (x: unknown): x is string => str(x, 200);
const strOr = (x: unknown) => (typeof x === "string" ? x : null);
/** A path a write may name: plain segments, not a code file, and permitted by the 4-tier policy (tiers.ts). */
export function writablePath(p: unknown): p is string {
  if (!str(p, 300) || /%(?:2e|2f|5c|25)/i.test(p) || CODE_PATH.test(p) || p.trim() !== p || p.startsWith("/")) return false;
  const segs = p.split("/");
  if (segs.some((s) => !s || s === "." || s === ".." || s.trim() !== s)) return false;
  if (segs[0].startsWith(".")) return false;
  return canVaultsWrite(p);
}
/** In the shell's own folders (Tier 0/1/2: `.parachute/`, `Parachute/` outside views/settings, `Applets/`, `Components/`). */
const appsPath = (p: string) => isShellPath(p) || /^parachute\/settings\//i.test(p);
/** Whose a record is, for Changes: an applet's or a component's code ("code": shown, never put back here), a record the
 *  app keeps for itself ("app": settings, approvals, saved views; not shown), or the person's (null). */
export const ownKind = (r: { path: string; extension: string | null; names: string[] }): "code" | "app" | null =>
  isCodeExtension({ path: r.path, extension: r.extension }) ? "code" : r.names.some(appsOwn) || appsPath(r.path) || r.path.startsWith(VIEWS) ? "app" : null;
/** A read that found no such record (deleted, or never there). */
const gone = (e: unknown) => (e as { status?: number })?.status === 404 || (e as { name?: string })?.name === "VaultNotFoundError" || /not.?found|404/i.test(String((e as Error)?.message ?? e));
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
/** How far back `changes` reads: what history keeps by default is 180 days at most above its floor. */
export const CHANGES_DAYS = 400;
/** A side of a change as `compare` hands it on; a long body is cut (a diff of a book isn't read on a phone). */
type Side = { path: string; body: string; fields: Record<string, unknown>; types?: string[]; tags?: string[]; cut?: true };
const BODY_SHOWN = 200_000;
const clip = (b: string) => (b.length > BODY_SHOWN ? b.slice(0, BODY_SHOWN) : b);

/** Normalize a record's extension: lowercase, no leading dot, default "md". */
const normalizeExtension = (raw: unknown): string => {
  if (typeof raw !== "string") return "md";
  const e = raw.replace(/^\./, "").trim().toLowerCase();
  return e || "md";
};

/** A record from either door's answer: record words (body, fields, types) or note words (content, metadata, tags). */
export function recOf(raw: unknown, typeNames?: ReadonlySet<string>): Rec | null {
  if (!plain(raw) || typeof raw.id !== "string") return null;
  const path = typeof raw.path === "string" ? raw.path : raw.id;
  const extension = normalizeExtension(raw.extension);
  const tagsIn = Array.isArray(raw.tags) ? raw.tags.filter((t): t is string => typeof t === "string") : [];
  const typesIn = Array.isArray(raw.types) ? raw.types.filter((t): t is string => typeof t === "string") : [];
  // a door that lists types under tags (0.8): the vault's typed names are its types
  const types = typesIn.length || !typeNames ? typesIn : tagsIn.filter((t) => typeNames.has(t));
  const tags = tagsIn.filter((t) => !types.includes(t));
  const fields = plain(raw.fields) ? raw.fields : plain(raw.metadata) ? raw.metadata : {};
  const body = typeof raw.body === "string" ? raw.body : typeof raw.content === "string" ? raw.content : undefined;
  const createdAt = strOr(raw.createdAt), updatedAt = strOr(raw.updatedAt);
  // a record's title as the vault's lists say it: a journal entry by its words, one named by its id by its first words
  const out: Rec = {
    id: raw.id, path, extension, title: titleOf({ id: raw.id, path, content: body, displayTitle: strOr(raw.displayTitle), preview: strOr(raw.preview), types, createdAt, updatedAt }),
    createdAt, updatedAt, types, tags, fields: { ...fields },
    own: isAppOwn({ path, tags: [...types, ...tagsIn], extension }),
  };
  if (raw.shape === "v34") out.shape = "v34";
  if (body !== undefined) out.body = body;
  const bodyRev = strOr(raw.body_rev);
  if (bodyRev) out.body_rev = bodyRev;
  const preview = strOr(raw.preview);
  if (preview) out.preview = preview.slice(0, 300);
  if ("createdBy" in raw) { out.createdBy = strOr(raw.createdBy); out.createdVia = strOr(raw.createdVia); out.updatedBy = strOr(raw.lastUpdatedBy); out.updatedVia = strOr(raw.lastUpdatedVia); }
  // its links, in the shape its vault answers in (records.ts marks a schema-35 row; never read off the links)
  const links = linksOf(raw, raw.links_shape === "v35" ? "v35" : "hydrated");
  if (links) {
    // A5: a far end the caller may not read itself (Tier 0/1, a trust type), or one the engine didn't describe, is left
    // out whole: its id, path and title never reach the applet, and a group's count no longer counts it
    const kept = links.rows.filter((l) => l.described && canVaultsReadRecord({ path: l.path ?? l.id, types: l.types, tags: l.tags }));
    out.links = kept.map((l) => ({ dir: l.dir, id: l.id, path: l.path ?? l.id, relationship: l.relationship, ...(l.title ? { title: l.title } : {}), ...(l.via ? { via: l.via } : {}), ...(l.written ? { written: l.written } : {}) }));
    if (raw.links_shape === "v35") {
      const dropped = (g: LinkGroup) => links.rows.filter((l) => l.dir === g.dir && l.relationship === g.relationship && l.via === g.via && !kept.includes(l)).length;
      out.unresolved = links.unresolved.map((u) => ({ relationship: u.relationship, written: u.written, ...(u.via ? { via: u.via } : {}) }));
      out.external = links.external.map((x) => ({ relationship: x.relationship, href: x.href, ...(x.label ? { label: x.label } : {}), ...(x.via ? { via: x.via } : {}) }));
      out.linkGroups = links.groups.map((g) => ({ ...g, count: Math.max(0, g.count - dropped(g)), shown: Math.max(0, g.shown - dropped(g)) })).filter((g) => g.count > 0 || g.more);
    }
  }
  return out;
}

/** A record no applet may change: code, or one carrying an applet's, a component's or the app's own name. */
export const guarded = (r: { path: string; types: string[]; tags: string[]; extension?: unknown }) =>
  isCodeExtension({ path: r.path, extension: typeof r.extension === "string" ? r.extension : null }) || [...r.types, ...r.tags].some(appsOwn);

/** A folder a read may leave out ("House/"): the vault reads a comma as two names, and the path rules are a write's. */
const outsideOk = (f: unknown): f is string => str(f, 300) && f.endsWith("/") && !f.includes(",") && !hasHidden(f) && f.split("/").every((s) => s !== "..");
/** How many folders a read may leave out (the vault binds each one: a cloud vault allows 100 values in a read). */
export const OUTSIDE_MAX = 80;
type Where = { field: string; op: (typeof OPS)[number]; value: unknown };
type Query = { vault: string; type?: string; tag?: string; search?: string; path?: string; outside?: string[]; where: Where[]; sort?: { by: string; dir: "asc" | "desc" }; limit: number; offset: number;
  /** only what this person (`created_by`), and this writer of theirs (`created_via`), made (T-641: Made by) */
  createdBy?: string; createdVia?: string;
  /** each row says who made it (`madeBy`, `maker`): a list that shows who made each note */
  named?: boolean };
const scalar = (v: unknown) => typeof v === "string" ? v.length <= 500 : typeof v === "number" ? Number.isFinite(v) : typeof v === "boolean";

function queryOf(p: unknown): Query | null {
  if (!plain(p) || !hasOnly(p, ["vault", "type", "tag", "search", "path", "outside", "where", "sort", "limit", "offset", "createdBy", "createdVia", "named"]) || !vaultOk(p.vault)) return null;
  const q: Query = { vault: p.vault, where: [], limit: 50, offset: 0 };
  for (const k of ["createdBy", "createdVia"] as const) if (p[k] !== undefined) { if (!str(p[k], 200)) return null; q[k] = p[k] as string; }
  if (p.named !== undefined) { if (typeof p.named !== "boolean") return null; if (p.named) q.named = true; }
  for (const k of ["type", "tag"] as const) if (p[k] !== undefined) { if (typeof p[k] !== "string" || !NAME.test(p[k] as string)) return null; q[k] = p[k] as string; }
  if (p.search !== undefined) { if (typeof p.search !== "string" || p.search.length > 300 || hasHidden(p.search)) return null; if (p.search.trim()) q.search = p.search.trim(); }
  if (p.path !== undefined) { if (!str(p.path, 300) || !p.path.endsWith("/") || p.path.split("/").some((s) => s === "..")) return null; q.path = p.path; }
  // folders left out of the list (the Vault applet reads each folder by itself and the rest under them)
  if (p.outside !== undefined) {
    if (!Array.isArray(p.outside) || p.outside.length > OUTSIDE_MAX || !p.outside.every(outsideOk)) return null;
    if (p.outside.length) q.outside = p.outside as string[];
  }
  if (p.where !== undefined) {
    if (!Array.isArray(p.where) || p.where.length > 8) return null;
    for (const w of p.where) {
      if (!plain(w) || !hasOnly(w, ["field", "op", "value"]) || typeof w.field !== "string" || !FIELD.test(w.field) || !(OPS as readonly string[]).includes(w.op as string)) return null;
      const op = w.op as Where["op"];
      const ok = op === "exists" ? typeof w.value === "boolean" : op === "in" || op === "not_in" ? Array.isArray(w.value) && w.value.length <= 50 && w.value.every(scalar) : scalar(w.value);
      if (!ok) return null;
      q.where.push({ field: w.field, op, value: w.value });
    }
  }
  if (p.sort !== undefined) {
    if (!plain(p.sort) || !hasOnly(p.sort, ["by", "dir"]) || typeof p.sort.by !== "string" || !(FIELD.test(p.sort.by)) || (p.sort.dir !== "asc" && p.sort.dir !== "desc")) return null;
    q.sort = { by: p.sort.by, dir: p.sort.dir };
  }
  if (p.limit !== undefined) { if (!Number.isInteger(p.limit) || (p.limit as number) < 1 || (p.limit as number) > QUERY_MAX) return null; q.limit = p.limit as number; }
  if (p.offset !== undefined) { if (!Number.isInteger(p.offset) || (p.offset as number) < 0 || (p.offset as number) > 1_000_000) return null; q.offset = p.offset as number; }
  return q;
}

/** The list call's address on the vault's API, for either door. Sorting by a field asks the hub to (it scans). */
export function queryPath(q: Query, door: "records" | "notes"): string {
  const u = new URLSearchParams();
  const tag = q.type ?? q.tag;
  if (tag) u.set("tag", tag);
  if (q.search) u.set("search", q.search);
  if (q.path) u.set("path_prefix", q.path);
  for (const f of q.outside ?? []) u.append("exclude_path_prefix", f);
  // who made it (the hub's write stamps, vault#298: both doors read them)
  if (q.createdBy) u.set("created_by", q.createdBy);
  if (q.createdVia) u.set("created_via", q.createdVia);
  // field filters as the hub's JSON form, which keeps a value's type (`true`, `5`), unlike meta[field][op]=text
  if (q.where.length) {
    const m: Record<string, Record<string, unknown>> = Object.create(null);
    for (const w of q.where) (m[w.field] ??= Object.create(null))[w.op] = w.value;
    u.set("metadata", JSON.stringify(m));
  }
  if (q.sort && !q.search) {
    const by = q.sort.by === "updated" ? "updated_at" : q.sort.by === "created" ? "created_at" : q.sort.by;
    // the hub has no order by name or path: those are left to the newest first
    if (by !== "title" && by !== "path") { u.set("order_by", by); u.set("sort", q.sort.dir); } else { u.set("order_by", "updated_at"); u.set("sort", "desc"); }
  } else if (!q.search) { u.set("order_by", "updated_at"); u.set("sort", "desc"); }
  u.set("limit", String(q.limit + 1));
  if (q.offset) u.set("offset", String(q.offset));
  u.set(door === "records" ? "include_fields" : "include_metadata", "true");
  return `/${door}?${u.toString()}`;
}

type NameChange = { add?: string[]; remove?: string[] };
const namesOf = (v: unknown): string[] | null => Array.isArray(v) && v.length <= 20 && v.every((t) => typeof t === "string" && NAME.test(t)) ? v as string[] : null;
const changeOf = (v: unknown): NameChange | null => {
  if (!plain(v) || !hasOnly(v, ["add", "remove"])) return null;
  const add = v.add === undefined ? [] : namesOf(v.add), remove = v.remove === undefined ? [] : namesOf(v.remove);
  return add && remove ? { ...(add.length ? { add } : {}), ...(remove.length ? { remove } : {}) } : null;
};
/** Fields a change may set: as an applet's (vault.ts validateFields, the shapes an AI writes), `published` too. */
const fieldsOf = (v: unknown): Record<string, unknown> | null => { const r = validateFields(v, { published: true }); return r.ok ? r.fields : null; };
const BODY_MAX = 1_000_000;
const jsonOf = (bytes: unknown): Record<string, unknown> | null => {
  // an ArrayBuffer, from whichever realm made it
  if (Object.prototype.toString.call(bytes) !== "[object ArrayBuffer]" || (bytes as ArrayBuffer).byteLength > BODY_MAX + 100_000) return null;
  try { const v = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(bytes as ArrayBuffer))); return plain(v) ? v : null; } catch { return null; }
};
type Change = { if_updated_at: string; if_body_rev?: string; body?: string; fields?: Record<string, unknown>; types?: NameChange; tags?: NameChange };
function changeIn(v: Record<string, unknown>): Change | null {
  if (!hasOnly(v, ["if_updated_at", "if_body_rev", "body", "fields", "types", "tags"]) || !str(v.if_updated_at, 64)) return null;
  const c: Change = { if_updated_at: v.if_updated_at };
  if (v.if_body_rev !== undefined) { if (!str(v.if_body_rev, 64)) return null; c.if_body_rev = v.if_body_rev; }
  if (v.body !== undefined) { if (typeof v.body !== "string" || v.body.length > BODY_MAX) return null; c.body = v.body; }
  if (v.fields !== undefined) { const f = fieldsOf(v.fields); if (!f) return null; c.fields = f; }
  for (const k of ["types", "tags"] as const) if (v[k] !== undefined) { const n = changeOf(v[k]); if (!n) return null; c[k] = n; }
  return c;
}
type New = { path: string; body: string; types: string[]; tags: string[]; fields?: Record<string, unknown>; extension?: SafeCreateExtension };
function newIn(v: Record<string, unknown>): New | null {
  if (!hasOnly(v, ["path", "body", "types", "tags", "fields", "extension"]) || !writablePath(v.path) || typeof v.body !== "string" || v.body.length > BODY_MAX) return null;
  let extension: SafeCreateExtension | undefined;
  if (v.extension !== undefined) {
    if (typeof v.extension !== "string") return null;
    const norm = v.extension.replace(/^\./, "").trim().toLowerCase();
    if (!(SAFE_CREATE_EXTENSIONS as readonly string[]).includes(norm)) return null;
    extension = norm as SafeCreateExtension;
  }
  const types = v.types === undefined ? [] : namesOf(v.types), tags = v.tags === undefined ? [] : namesOf(v.tags);
  // a saved view keeps its settings in one field, `view`: a small object of its own (markdown only)
  const isView = typeof v.path === "string" && v.path.startsWith(VIEWS);
  if (isView && extension && extension !== "md") return null;
  const view = isView && plain(v.fields) && plain(v.fields.view) && Object.keys(v.fields).length === 1 && JSON.stringify(v.fields.view).length <= 4000;
  const fields = v.fields === undefined ? undefined : view ? v.fields as Record<string, unknown> : fieldsOf(v.fields);
  if (!types || !tags || fields === null) return null;
  return { path: v.path, body: v.body, types, tags, ...(fields ? { fields } : {}), ...(extension ? { extension } : {}) };
}

const refuse = (why: string) => new ContractError(ERROR_CODES.outOfScope, why);
/** A person's name as the hub takes one (core share-invites.ts `parseName`): 1 to 40 characters, no control, not "You". */
export const personName = (x: unknown): boolean => typeof x === "string" && [...x.trim()].length >= 1 && [...x.trim()].length <= 40 && !UNSEEN_IN_NAME.test(x) && !/^you$/i.test(x.trim());
/** Controls and invisible formatting (bidi, zero-width, line breaks), as the hub refuses them; the joiners stay. */
const UNSEEN_IN_NAME = /(?![\u200c\u200d])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const failed = (e: unknown) => {
  if (e instanceof ContractError) return e;
  // the native side fails with {code, message} (native.ts NativeError), as the hub's refusals of a signed request do
  if (e && typeof e === "object" && !(e instanceof Error) && typeof (e as { code?: unknown }).code === "string") {
    const { code, message } = e as { code: string; message?: string };
    return new ContractError(code === "not_owner" ? ERROR_CODES.notGranted : code === "invalid_name" ? ERROR_CODES.badParams : ERROR_CODES.failed, String(message ?? code).slice(0, 300));
  }
  const m = e instanceof Error ? e.message : String(e);
  // the person is asked to let Parachute change that vault: the applet hears it as refused, in the app's words
  if ((e as { name?: string })?.name === "NeedsWriteError") return new ContractError(ERROR_CODES.notGranted, m.slice(0, 300));
  // the vault refused this device's sign-in and the hub refused to refresh it (the shell says so: vaultsDeps.ts): no
  // longer reached (its owner may have ended the share, docs/design/SHARING.md, or the sign-in was ended elsewhere)
  if ((e as { name?: string })?.name === "NoReachError") return new ContractError(ERROR_CODES.failed, "no_reach");
  // structured working-rule refusals (vault/manage.ts WorkingRuleRefusalError): preserve the code prefix for the applet
  if ((e as { name?: string })?.name === "WorkingRuleRefusalError" && typeof (e as { code?: unknown }).code === "string") {
    const code = (e as { code: string }).code;
    return new ContractError(ERROR_CODES.failed, `${code}: ${m}`.slice(0, 300));
  }
  // a record put back where another now is (core's 409 path_conflict): not a change meanwhile, and not tried again
  if (/path_conflict/i.test(m)) return new ContractError(ERROR_CODES.failed, "path_taken: another record is at its place now");
  if (/conflict/i.test(m)) return new ContractError(ERROR_CODES.failed, "conflict: it changed since it was read");
  if (/not.?found|404/i.test(m)) return new ContractError(ERROR_CODES.failed, "not_found");
  return new ContractError(ERROR_CODES.failed, m.slice(0, 300));
};

/** The refusal for a vault the applet wasn't given (or this device doesn't hold). */
export const NOT_GIVEN = "not one of the vaults you gave it";

export function createVaultsModule(allowed: readonly AppWord[], deps: VaultsDeps): UniModule & { stop(): void } {
  const need = (w: AppWord) => { if (!allowed.includes(w)) throw new ContractError(ERROR_CODES.notGranted); };
  // only the vaults the person gave it (docs/ACCESS.md proposal 5: `list` is cut to its pick by the shell); one answer
  // for a vault not given and one not held, so it can't learn which vaults the device holds
  const held = (vault: string) => { const v = deps.list().find((x) => x.key === vault); if (!v) throw refuse(NOT_GIVEN); return v; };
  /** The names of a vault's people, for naming its writers (changes.ts `writer`); none where the shell can't ask. */
  const people = (vault: string) => (deps.names ? (bys: string[]) => deps.names!(vault, bys) : undefined);
  /** A vault's writers by name and the records its imports made (changes.ts `readWriters`, `readImports`): two reads,
   *  kept a minute for every screen that names a writer (vault/writersKept.ts; forgotten with the vault's sign-in). One
   *  that fails (a released core has no writers: 404) is kept as none for that minute too, so a list read again every
   *  few seconds doesn't ask again. Kept per account too: another account's sign-in never reads them. */
  const kept = keptWriters();
  const writersOf = (vault: string, door: "records" | "notes", charge: (n: number) => void, imports = true) => kept.get(`${vault} ${deps.account?.(vault) ?? ""}`, () => {
    const get = (path: string) => deps.request(vault, "GET", path);
    // the receipts only on the records door (a notes door has none), and only for a screen that names makers
    return { writers: readWriters(get), imports: imports ? readImports(get, door) : Promise.resolve(new Map() as Imports) };
  }, () => charge(imports && door === "records" ? 2 : 1), imports);
  /** When each stamp's name was last asked, per vault and sign-in, and the read under way for it: a stamp is asked once a
   *  minute at most, whatever came of it (the shell's read answers a refusal with no names, and never fails), and never
   *  twice at once. A read with no answer in 10 s is let go (no screen waits on it; its stamps are asked again after
   *  the minute). */
  const namesAsked = new Map<string, number>();
  type NamesRead = { read: Promise<PeopleNames>; got: PeopleNames | null; late: boolean };
  const namesPending = new Map<string, NamesRead>();
  // names that came after a screen stopped waiting: the frame told to draw again once a second at most, not once each
  // (as `get` tells it for the writers; a frame made again is still the module's, AppletScreen keeps it)
  let freshSoon = false;
  const drawAgain = () => {
    if (freshSoon) return;
    freshSoon = true;
    setTimeout(() => { freshSoon = false; deps.emit("vault.fresh", {}); }, 1000);
  };
  /** The people's names a screen draws with: only the stamps it needs, waited on `wait` ms at most (2 s for a list; `get`
   *  waits not at all), as the names live on the sharing hub, another door that may be slow. A read that goes out is
   *  charged. Past the wait the screen draws with the names known, and the frame is told to draw again when they come. */
  const namesOf = (vault: string, bys: string[], known: PeopleNames, charge: (n: number) => void, wait = 2000): Promise<PeopleNames> => {
    if (!deps.names) return Promise.resolve(known);
    const at = `${vault} ${deps.account?.(vault) ?? ""}`, now = Date.now();
    if (namesAsked.size > 5000) for (const [k, t] of namesAsked) if (now - t >= 60_000) namesAsked.delete(k);
    const need = bys.filter((b) => !known[b]);
    const fresh = need.filter((b) => !namesPending.has(`${at} ${b}`) && now - (namesAsked.get(`${at} ${b}`) ?? -Infinity) >= 60_000);
    // (the shell asks 100 stamps a read at most: the rest are asked on the next draw, which this read's answer asks for)
    const ask = fresh.slice(0, 100);
    // (a frame out of calls draws with the names known: its rows are read already)
    if (ask.length && (() => { try { charge(1); return true; } catch { return false; } })()) {
      const more = fresh.length > ask.length;
      const entry: NamesRead = { read: deps.names(vault, ask).catch(() => ({}) as PeopleNames), got: null, late: more };
      const done = () => { for (const b of ask) if (namesPending.get(`${at} ${b}`) === entry) namesPending.delete(`${at} ${b}`); };
      for (const b of ask) { namesAsked.set(`${at} ${b}`, now); namesPending.set(`${at} ${b}`, entry); }
      // let go after 10 s: no screen waits on it any longer (an answer after that still draws, once)
      const letGo = setTimeout(() => { entry.late = true; done(); }, 10_000);
      void entry.read.then((n) => { clearTimeout(letGo); entry.got = n; done(); if (entry.late && (more || Object.keys(n).length)) drawAgain(); });
    }
    const reads = [...new Set(need.flatMap((b) => namesPending.get(`${at} ${b}`) ?? []))];
    // `late`: a screen drew without the names this read brings, so they are drawn again when it comes
    if (wait <= 0) for (const r of reads) r.late = true;
    if (!reads.length || wait <= 0) return Promise.resolve(known);
    let late: ReturnType<typeof setTimeout> | undefined;
    // past the wait: the names of the reads that came, and the rest marked to draw again when they come
    const waited = new Promise<PeopleNames[]>((ok) => { late = setTimeout(() => { for (const r of reads) if (!r.got) r.late = true; ok(reads.flatMap((r) => (r.got ? [r.got] : []))); }, wait); });
    return Promise.race([Promise.all(reads.map((r) => r.read)), waited]).then((ns) => { clearTimeout(late); return Object.assign({ ...known }, ...ns); });
  };
  /** Who made each record of a list, by name (T-641), as `get` names one. The list waits for the vault's writers (kept a
   *  minute) and its people's names (`namesOf`: 2 s at most, each stamp asked once a minute at most), and emits no
   *  `vault.fresh` after (but for names past the 2 s), which would make every screen of the frame read again (an applet has 60 calls in 10 s: contract.ts LIMITS).  A record the hub stamped nothing
   *  on keeps no maker: the screen says what it knows of it (applets/vault/helpers.tsx `unstamped`). */
  const madeOf = async (vault: string, door: "records" | "notes", rows: Rec[], charge: (n: number) => void): Promise<Rec[]> => {
    if (!rows.some((r) => r.createdVia !== undefined)) return rows;
    const cid = deps.self?.(vault) ?? null, account = deps.account?.(vault) ?? null;
    // (with the imports' receipts, as `get` reads them: one read kept a minute for both, never one each)
    const named = writersOf(vault, door, charge);
    const bys = [...new Set(rows.flatMap((r) => (r.createdBy ? [r.createdBy] : [])))];
    const known = deps.knownNames?.(vault, bys) ?? {};
    const [writers, imports, names] = await Promise.all([named.writers.catch(() => new Map() as Writers), named.imports.catch(() => new Map() as Imports),
      namesOf(vault, bys, known, charge)]);
    return rows.map((r) => {
      if (r.createdVia === undefined || (!r.createdBy && !r.createdVia)) return r;
      const by = r.createdBy ?? null, via = r.createdVia ?? null, made = imports.get(r.id), mine = isSelf(cid, via);
      const maker = writer(by, via, mine, names, account, writers);
      const imported = !!made && made.via !== null && made.via === via;
      return { ...r, madeMine: mine, madeFrom: imported ? `import:${made!.receipt}|${via}` : writerKey(via, by, mine), madeBy: imported ? importName(made!.label, mine, maker) : maker,
        maker: makerOf(by, via, mine, names, account, writers) };
    });
  };
  /** Each vault's type names, as last read (a 0.8 door lists them among tags). */
  const typeNames = new Map<string, Set<string>>();
  const watches = new Map<string, () => void>();
  let watchN = 0;
  // ids of this module's own: a module made again (the applet's record re-read) never answers to an old id
  const prefix = Math.random().toString(36).slice(2, 8);
  const one = <T>(validate: (p: Record<string, unknown>) => T | null, word: AppWord = "vaults") => (p: unknown) => {
    need(word);
    if (!plain(p)) return { ok: false as const };
    const v = validate(p);
    return v === null ? { ok: false as const } : { ok: true as const, value: v };
  };
  const vaultOnly = (keys: string[] = []) => (p: Record<string, unknown>) => hasOnly(p, ["vault", ...keys]) && vaultOk(p.vault) ? p as { vault: string } & Record<string, unknown> : null;

  /** The vault's types and tags. `shows`: only to draw a record (which names are types), from the copy kept of the read
   *  where the shell keeps one; never for what a change is judged on (the types that publish). */
  async function types(vault: string, shows = false, via?: (vault: string, path: string) => Promise<unknown>, withTags = false): Promise<TypeRow[]> {
    const door = await deps.door(vault);
    const path = door === "records" ? "/types?include_schema=true" : "/tags?include_schema=true";
    const get = (p: string) => (via ? via(vault, p) : shows && deps.read ? deps.read(vault, p) : deps.request(vault, "GET", p));
    const rowsOf = (raw: unknown): unknown[] => (Array.isArray(raw) ? raw : plain(raw) && Array.isArray(raw.tags) ? raw.tags : []);
    const out: TypeRow[] = rowsOf(await get(path)).flatMap((r: unknown) => {
      if (!plain(r) || typeof r.name !== "string") return [];
      const fields = plain(r.fields) ? r.fields as TypeRow["fields"] : plain(r.schema) && plain((r.schema as Record<string, unknown>).fields) ? (r.schema as { fields: TypeRow["fields"] }).fields : {};
      // Schema 34's /types lists types alone with no `kind` on each row (§8.4), even with empty fields; pre-34 /types
      // carries explicit `kind: "tag"` on plain tags; 0.8 /tags has no `kind` and only schemas with fields are types.
      const kind = r.kind === "type" || (r.kind === undefined && (door === "records" || Object.keys(fields).length > 0)) ? "type" : "tag";
      return [{ name: r.name, kind, count: typeof r.count === "number" ? r.count : 0, description: strOr(r.description), fields }];
    });
    // on schema 34 the types door may list types alone: the vault's plain #tags are /tags' (T-700), each name there that
    // isn't listed already. Asked for the list a person reads (`withTags`), not for the checks that read the names
    if (withTags && door === "records" && (await deps.shape?.(vault).catch(() => null)) === "v34") {
      const listed = new Set(out.map((t) => t.name));
      const more = rowsOf(await get("/tags").catch(() => null));
      for (const r of more) if (plain(r) && typeof r.name === "string" && !listed.has(r.name)) { listed.add(r.name); out.push({ name: r.name, kind: "tag", count: typeof r.count === "number" ? r.count : 0, description: strOr(r.description), fields: {} }); }
    }
    // a plain `skill` type is the vault's working rules only below schema 34: on 34 it is a type the person made, and
    // an unknown shape says nothing (never relabelled on a guess)
    const skill = out.find((t) => t.name === "skill" && t.kind === "type");
    if (skill && (door === "notes" || (await deps.shape?.(vault).catch(() => null)) === "legacy")) skill.rules = true;
    // only the hub's answer is kept for the checks that read the names (a copy's draws one record, no more)
    if (!via && (!shows || !deps.read)) typeNames.set(vault, new Set(out.filter((t) => t.kind === "type").map((t) => t.name)));
    return out;
  }
  /** Type names whose schema gives `published` a default: the hub fills it in on a create or when the type is added,
   *  which would publish without the sheet (core applySchemaDefaults). */
  const publishingOf = (rows: TypeRow[]) => new Set(rows.filter((t) => t.fields && Object.prototype.hasOwnProperty.call(t.fields, PUBLISH_FIELD) && (t.fields[PUBLISH_FIELD] as { default?: unknown })?.default !== undefined).map((t) => t.name));
  const publishingTypes = async (vault: string) => publishingOf(await types(vault));
  /** The types that publish, judged for a write kept for later: the hub's answer, or offline the copy kept of its last
   *  answer; with neither, names can't be judged and the write isn't kept. */
  const publishingKept = async (vault: string) => {
    try { return await publishingTypes(vault); } catch { /* out of reach: the kept copy */ }
    if (!deps.kept) throw refuse("its types and tags can be checked only while your vault can be reached");
    try { return publishingOf(await types(vault, true, deps.kept)); }
    catch { throw refuse("its types and tags can be checked only once your vault has been read on this device"); }
  };
  const namesFor = async (vault: string, shows = false) => typeNames.get(vault) ?? new Set((await types(vault, shows)).filter((t) => t.kind === "type").map((t) => t.name));
  /** A record's attachments as the hub listed them in the last 10 s: a note's pictures ask once, not once each. */
  const lists = attachmentLists(async (key) => { const [vault, id] = JSON.parse(key) as [string, string]; return deps.request(vault, "GET", `/${await deps.door(vault)}/${encodeURIComponent(id)}/attachments`); });
  const attachmentsOf = (vault: string, id: string, ctx: { charge(n: number): void }) => lists(JSON.stringify([vault, id]), () => ctx.charge(1));
  /** Records a change found changed meanwhile: their next read for what shows is the hub's (the copy is from before). */
  const changedMeanwhile = new Set<string>();
  /** A record's GET for what shows: from what was read before, where the shell keeps it. */
  const shown = (vault: string, path: string) => (deps.read ? deps.read(vault, path) : deps.request(vault, "GET", path));
  /** A record: as it is now (`shows`: for what shows, which may be what was read before). */
  async function getRec(vault: string, id: string, body: boolean, shows = false): Promise<Rec> {
    const door = await deps.door(vault);
    const fresh = !shows || changedMeanwhile.delete(`${vault} ${id}`);
    const at = (withBody: boolean) => `/${door}/${encodeURIComponent(id)}?include_links=true${withBody ? "" : door === "records" ? "&include_body=false" : "&include_content=false"}`;
    let raw: unknown, widened = false;
    try { raw = await (fresh ? (v: string, p: string) => deps.request(v, "GET", p) : shown)(vault, at(body)); } catch (e) {
      // out of reach, and this device never kept the read without its words: the read with them, kept when the note
      // was opened, holds the same record (T-700 R2: an offline edit to a note read online was refused, not queued)
      // (never right after a conflict: that read has to be the hub's, and the kept one is from before; the mark stays
      // until the hub answers)
      if (shows && fresh && isOfflineFailure(e)) changedMeanwhile.add(`${vault} ${id}`);
      if (body || fresh || !isOfflineFailure(e)) throw e;
      raw = await shown(vault, at(true)).catch(() => { throw e; });
      widened = true;
    }
    const r = recOf(raw, await namesFor(vault, shows));
    if (!r) throw new ContractError(ERROR_CODES.failed, "not_found");
    if (widened) delete r.body;
    return r;
  }
  /** Parachute's trust records are no applet's, nor their history (T-625): a record's versions are judged on each
   *  version's path (`path: null`: a note with no path, named by its id). Only when a version says nothing of its path
   *  (a hub that keeps none) is the record read as it is now, and charged: refused when that is gone too. Resolves the
   *  record's path now when it was read. `now`: the record as read already. */
  async function historyOpen(vault: string, id: string, versions: readonly unknown[], charge: (n: number) => void, now?: () => Promise<Rec | null>): Promise<string | null> {
    const said = versions.map((v) => (plain(v) && "path" in v ? (v.path === null ? id : v.path) : undefined));
    let rec: Rec | null = null;
    if (said.some((p) => typeof p !== "string")) { if (!now) charge(1); rec = await (now ? now() : recNow(vault, id)); }
    const paths = [rec?.path, ...said].filter((p): p is string => typeof p === "string");
    if (!paths.length && versions.length) throw refuse("this record is private to Parachute");
    if (paths.some((p) => !canVaultsRead(p))) throw refuse("this record is private to Parachute");
    return rec?.path ?? null;
  }
  /** The record as it is now, or null when it is gone (any other failure is said). */
  const recNow = (vault: string, id: string) => getRec(vault, id, false).catch((e: unknown) => { if (gone(e)) return null; throw e; });
  /** On a door that keeps types among tags (0.8), a type's change is a tag's. */
  const bodyFor = (door: "records" | "notes", c: Partial<Change> & { path?: string; extension?: string; types?: unknown; tags?: unknown }) => {
    const out: Record<string, unknown> = {};
    if (c.path !== undefined) out.path = c.path;
    if (c.extension !== undefined) out.extension = c.extension;
    if (c.body !== undefined) out[door === "records" ? "body" : "content"] = c.body;
    if (c.fields !== undefined) out[door === "records" ? "fields" : "metadata"] = c.fields;
    if (c.if_updated_at !== undefined) out.if_updated_at = c.if_updated_at;
    if (c.if_body_rev !== undefined) out.if_body_rev = c.if_body_rev;
    if (door === "records") { if (c.types !== undefined) out.types = c.types; if (c.tags !== undefined) out.tags = c.tags; return out; }
    // notes words: one list of tags
    const t = c.types as NameChange | string[] | undefined, g = c.tags as NameChange | string[] | undefined;
    if (Array.isArray(t) || Array.isArray(g)) out.tags = [...(Array.isArray(t) ? t : []), ...(Array.isArray(g) ? g : [])];
    else if (t || g) out.tags = { add: [...(t?.add ?? []), ...(g?.add ?? [])], remove: [...(t?.remove ?? []), ...(g?.remove ?? [])] };
    return out;
  };

  const unqueue = deps.outbox && allowed.includes("vaults") ? deps.outbox.subscribe(() => { try { deps.emit("vaults.queued", deps.outbox!.list()); } catch { /* the screen went */ } }) : null;
  return {
    stop() { for (const s of watches.values()) s(); watches.clear(); kept.release(); unqueue?.(); },
    namespace: "vaults",
    methods: {
      list: { cap: null, validate: one((p) => (hasOnly(p, []) ? {} : null)), run: async () => (deps.listed ? deps.listed() : deps.list()) },
      hubs: { cap: null, validate: one((p) => (hasOnly(p, []) ? {} : null)), run: async () => (deps.hubs ? deps.hubs() : []) },
      ask: { cap: null, validate: one((p) => (hasOnly(p, []) ? {} : null)), run: async () => { if (!deps.ask) throw new ContractError(ERROR_CODES.notGranted); return { changed: await deps.ask() }; } },
      // T-476: Parachute's own Vault lists every vault the person reaches; any other applet is refused these
      others: { cap: null, validate: one((p) => (hasOnly(p, []) ? {} : null)), run: async () => { if (!deps.others) throw new ContractError(ERROR_CODES.notGranted); return deps.others(); } },
      settled: { cap: null, validate: one((p) => (hasOnly(p, []) ? {} : null)), run: async () => ({ changed: deps.settled ? await deps.settled() : false }) },
      hide: { cap: null, validate: one((p) => (hasOnly(p, ["ref", "hidden"]) && str(p.ref, 500) && typeof p.hidden === "boolean" ? p as { ref: string; hidden: boolean } : null)),
        run: async (p) => { if (!deps.hide) throw new ContractError(ERROR_CODES.notGranted); await deps.hide(p.ref, p.hidden); return { ok: true }; } },
      words: { cap: null, validate: one((p) => (hasOnly(p, ["vault"]) && str(p.vault, 500) ? p as { vault: string } : null)),
        run: async (p) => { if (!deps.words) throw new ContractError(ERROR_CODES.notGranted); return { words: await deps.words(p.vault) }; } },
      say: { cap: null, validate: one((p) => (hasOnly(p, ["vault", "line"]) && str(p.vault, 500) && typeof p.line === "string" && p.line.length <= 640 ? p as { vault: string; line: string } : null)),
        run: async (p) => { if (!deps.say) throw new ContractError(ERROR_CODES.notGranted); return { words: await deps.say(p.vault, p.line) }; } },
      // Move: a note to another folder of its vault, and a new name if given (T-568: any applet with `vaults`; the same
      // note, its id, history and links kept, as a change is). To another vault (a copy there, then the original
      // deleted: vault/move.ts), T-476: Parachute's own Vault only, during a tap. Never the app's own or code, never a
      // published note to another vault (its link would break: unpublish it first). `folder`: "" is no folder
      move: { cap: null,
        validate: one((p) => (hasOnly(p, ["vault", "id", "if_updated_at", "to", "folder", "name"]) && str(p.vault, 500) && typeof p.id === "string" && ID.test(p.id) && str(p.if_updated_at, 64)
          && str(p.to, 500) && typeof p.folder === "string" && p.folder.length <= 200 && (p.name === undefined || (typeof p.name === "string" && p.name.length <= 200))
          ? p as { vault: string; id: string; if_updated_at: string; to: string; folder: string; name?: string } : null)),
        async run(p: { vault: string; id: string; if_updated_at: string; to: string; folder: string; name?: string }, _s, ctx) {
          if (p.to !== p.vault) {
            if (!deps.moves) throw new ContractError(ERROR_CODES.notGranted);
            if (!deps.moves.tapped()) throw new ContractError(ERROR_CODES.failed, "it asks only while you tap in it");
          }
          // a new name: one plain name, no folder in it
          const name = p.name === undefined ? null : p.name.trim();
          if (name !== null && (!name || name.startsWith(".") || /[/\\\u0000-\u001f]/.test(name) || hasHidden(name))) throw refuse("that isn't a name a note can have");
          held(p.vault); held(p.to); ctx.charge(6);
          // both vaults held for writing: a move out of (or into) one held for reading is refused before anything is copied
          const lv = (k: string) => deps.list().find((x) => x.key === k)?.level ?? null;
          for (const k of [p.vault, p.to]) if (lv(k) !== "write") throw refuse(`you can only read ${deps.list().find((x) => x.key === k)?.name ?? "that vault"} here`);
          const folder = p.folder.trim() ? cleanFolder(p.folder) : "";
          if (folder === null) throw refuse("that isn't a folder a note can move into");
          let now: Rec;
          try { now = await getRec(p.vault, p.id, false); } catch (e) { throw failed(e); }
          if (guarded(now) || appsPath(now.path) || now.path.startsWith(VIEWS)) throw refuse("this record is the app's own: it stays where it is");
          // the version the person saw, as for any change
          if (p.if_updated_at !== now.updatedAt) { changedMeanwhile.add(`${p.vault} ${p.id}`); throw new ContractError(ERROR_CODES.failed, "conflict: it changed since it was read"); }
          const toPath = pathIn(folder, name ?? now.path);
          // (never into the saved views' or applet settings' folder: a note of the person's isn't a view)
          if (!writablePath(toPath) || toPath.startsWith(VIEWS) || /^parachute\/settings\//i.test(toPath)) throw refuse("that isn't a place a note can move to");
          const doors = { from: await deps.door(p.vault), to: await deps.door(p.to) };
          // within its vault, a published note keeps its link; it moves after the person's yes, as a change to it does
          if (p.to === p.vault && isPublic(now) && toPath !== now.path) {
            const v = held(p.vault);
            await askFirst(deps, { title: `Move “${sheetText(now.path)}”?`, body: `It is published from ${sheetText(v.name)} (${sheetText(v.host)}): anyone with its link reads it there, and the link stays the same.`, act: "Move it" });
          }
          if (p.to !== p.vault) {
            if (isPublic(now)) throw refuse("it is published: unpublish it first, then move it");
            // as create: never into a type that publishes what it is given there
            const pub = await publishingTypes(p.to);
            if ([...now.types, ...now.tags].some((t) => pub.has(t))) throw refuse("its type publishes what it is given in that vault: publishing is sharing's");
            // as remove: its deletion here must be one that can be put back
            try { await deps.request(p.vault, "GET", `/${doors.from}/${encodeURIComponent(now.id)}/versions?limit=1`); }
            catch { throw refuse("this vault keeps no history, so a note moved out of it couldn't be put back here"); }
          }
          try {
            const r = await moveRecord((v, m, path, body) => deps.request(v, m, path, body), doors, p.vault, now.id, p.to, toPath, p.if_updated_at);
            return { id: r.id, vault: p.to, path: toPath };
          } catch (e) {
            if ((e as { status?: number })?.status === 403) throw refuse(`you can only read ${deps.list().find((x) => x.key === p.to)?.name ?? "that vault"}`);
            throw failed(e);
          }
        } },
      newVault: { cap: null, validate: one((p) => (hasOnly(p, ["vault", "folder"]) && (p.vault === undefined || (str(p.vault, 500) && typeof p.folder === "string" && p.folder.length <= 200)) ? p as { vault?: string; folder?: string } : null)),
        run: async (p: { vault?: string; folder?: string }) => { if (!deps.newVault) throw new ContractError(ERROR_CODES.notGranted); if (p.vault) held(p.vault); await deps.newVault(p.vault ? { vault: p.vault, folder: p.folder ?? "" } : undefined); return { ok: true }; } },
      openOther: { cap: null, validate: one((p) => (hasOnly(p, ["ref"]) && str(p.ref, 500) ? p as { ref: string } : null)),
        run: async (p) => { if (!deps.openOther) throw new ContractError(ERROR_CODES.notGranted); await deps.openOther(p.ref); return { ok: true }; } },
      types: {
        cap: null, validate: one(vaultOnly()),
        run: async ({ vault }: { vault: string }, _s, ctx) => { held(vault); ctx.charge(1); return types(vault, false, undefined, true).catch((e) => { throw failed(e); }); },
      },
      // T-476: the folders that hold notes of no type, in one read of the vault (not paged out of its notes): [{ name, count }].
      // `under` a folder ("Notion/"): the folders in it, named in full ("Notion/Wren's notes"); a vault from before it
      // (it groups by the top folder whatever the prefix) gives none, so the folder is one list, as it was
      folders: {
        cap: null, validate: one((p) => (vaultOnly(["under"])(p) && (p.under === undefined || outsideOk(p.under)) ? p as { vault: string; under?: string } : null)),
        async run({ vault, under }: { vault: string; under?: string }, _s, ctx) {
          held(vault); ctx.charge(1);
          try {
            const door = await deps.door(vault);
            const u = new URLSearchParams({ "aggregate[group_by]": "folder", "aggregate[op]": "count" });
            if (under) u.set("path_prefix", under);
            // a note of a type is browsed by its type: the folders are of what has none (the first 80 types, the most the vault binds)
            const typed = [...await namesFor(vault)].slice(0, OUTSIDE_MAX);
            if (typed.length) u.set("exclude_tag", typed.join(","));
            const raw = await deps.request(vault, "GET", `/${door}?${u.toString()}`);
            if (!Array.isArray(raw)) throw new Error("the vault gave no folder list");
            // (a name that can't be left out of a read (a comma, a hidden character) is not listed: its notes stay in the list.
            // Past 80 folders the biggest 80 are kept: the vault takes no more to leave out of a read)
            const inside = (g: string) => !under || (g.length > under.length && g.toLowerCase().startsWith(under.toLowerCase()));
            return raw.flatMap((r: unknown) => plain(r) && typeof r.group === "string" && r.group && inside(r.group) && outsideOk(`${r.group}/`) && typeof r.value === "number" && !appsPath(`${r.group}/`) ? [{ name: r.group, count: r.value }] : [])
              .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, OUTSIDE_MAX)
              .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.name.localeCompare(b.name));
          } catch (e) { throw failed(e); }
        },
      },
      query: {
        cap: null, validate: one(queryOf),
        async run(q: Query, _s, ctx) {
          held(q.vault);
          // Tier 0 (.parachute/) and Tier 1 (Parachute/Approvals, Allowed, Keys, Approved) are hard-refused everywhere
          if (q.path && !canVaultsRead(q.path)) throw refuse("this folder is private to Parachute");
          ctx.charge(1);
          try {
            const door = await deps.door(q.vault);
            const names = await namesFor(q.vault);
            const raw = await deps.request(q.vault, "GET", queryPath(q, door));
            const all: unknown[] = Array.isArray(raw) ? raw : plain(raw) && Array.isArray(raw.records) ? raw.records : plain(raw) && Array.isArray(raw.notes) ? raw.notes : [];
            // `more` and `read` count the hub's rows (code and Tier 0/1 are left out of what shows, not out of the paging)
            const page = all.slice(0, q.limit);
            // a trust record (`parachute/approval`, `keys`, `allowed`) is never Vault's, wherever it is (tiers.ts type tiers)
            const rows = page.filter((x) => plain(x) && (typeof x.path !== "string" || canVaultsReadRecord(x as RecordRef)) && !isCodeExtension({ path: typeof x.path === "string" ? x.path : "", extension: typeof x.extension === "string" ? x.extension : null }))
              .map((x) => recOf(x, names)).filter((x): x is Rec => !!x);
            return { records: q.named ? await madeOf(q.vault, door, rows, (n) => ctx.charge(n)) : rows, more: all.length > q.limit, read: page.length };
          } catch (e) { throw failed(e); }
        },
      },
      get: {
        cap: null, validate: one((p) => (vaultOnly(["id"])(p) && typeof p.id === "string" && ID.test(p.id) ? p as { vault: string; id: string } : null)),
        async run({ vault, id }: { vault: string; id: string }, _s, ctx) {
          held(vault); ctx.charge(1);
          try {
            const r = await getRec(vault, id, true, true);
            if (!canVaultsReadRecord(r)) throw refuse("this record is private to Parachute");
            // who made it and who changed it last, by name (an AI by its key's name; this device's Parachute as you)
            const cid = deps.self?.(vault) ?? null, account = deps.account?.(vault) ?? null;
            if (r.createdVia === undefined) return r;
            const named = writersOf(vault, await deps.door(vault), (n) => ctx.charge(n));
            // never waited on: drawn with the writers' names when they are read, else as the stamps say, and the frame
            // told to draw again once they are (only when there are names to show)
            const { writers, imports } = named.settled ?? { writers: new Map() as Writers, imports: new Map() as Imports };
            if (!named.settled) void Promise.all([named.writers, named.imports]).then(([w, i]) => { if (w.size || i.size) deps.emit("vault.fresh", {}); }, () => {});
            // drawn at once (a record opened again comes from the copy kept): names known already, the rest asked behind
            const bys = [r.createdBy, r.updatedBy].filter((b): b is string => typeof b === "string");
            const names = deps.knownNames?.(vault, bys) ?? {};
            void namesOf(vault, bys, names, (n) => ctx.charge(n), 0);
            const made = imports.get(r.id), madeMine = isSelf(cid, r.createdVia ?? null);
            const maker = writer(r.createdBy ?? null, r.createdVia ?? null, madeMine, names, account, writers);
            return { ...r, madeMine, madeFrom: made && made.via !== null && made.via === r.createdVia ? `import:${made.receipt}|${r.createdVia}` : writerKey(r.createdVia ?? null, r.createdBy ?? null, madeMine),
              madeBy: made && made.via !== null && made.via === r.createdVia ? importName(made.label, madeMine, maker) : maker,
              changedBy: writer(r.updatedBy ?? null, r.updatedVia ?? null, isSelf(cid, r.updatedVia ?? null), names, account, writers) };
          } catch (e) { throw failed(e); }
        },
      },
      attachments: {
        cap: null,
        validate: one((p) => (vaultOnly(["id"])(p) && typeof p.id === "string" && ID.test(p.id) ? p as { vault: string; id: string } : null)),
        async run({ vault, id }: { vault: string; id: string }, _s, ctx) {
          held(vault); ctx.charge(1);
          // (after a restart, what waits is listed once the outbox has read the disk)
          await deps.outbox?.ready?.().catch(() => {});
          const pendingFor = (recordId: string): Attachment[] => {
            if (!deps.outbox) return [];
            const active = new Set(["waiting", "sending", "needs-sign-in"]);
            return deps.outbox.list(vault)
              .filter((r) => r.kind === "attach" && r.record === recordId && active.has(r.state) && r.refused !== "this-one" && !!r.attachment)
              .map((r) => ({
                id: null,
                path: "",
                name: r.attachment!.name,
                type: r.attachment!.type,
                kind: r.attachment!.kind,
                size: r.attachment!.size,
                embed: "",
                recordId,
                ...(r.attachment!.width !== undefined ? { width: r.attachment!.width } : {}),
                ...(r.attachment!.height !== undefined ? { height: r.attachment!.height } : {}),
                ...(r.attachment!.seconds !== undefined ? { seconds: r.attachment!.seconds } : {}),
                waiting: true,
                queuedId: r.id,
                ...(r.state === "needs-sign-in" ? { waitingOn: "sign-in" as const } : {}),
              }));
          };
          const own = deps.outbox?.ownCreate?.(vault, id);
          if (own) {
            if (!canVaultsRead(own.path)) throw refuse("this record is private to Parachute");
            return pendingFor(id);
          }
          let rec: Rec;
          try { rec = await getRec(vault, id, false, true); } catch (e) {
            if (isOfflineFailure(e)) { const p = pendingFor(id); if (p.length) return p; }
            throw failed(e);
          }
          if (!canVaultsReadRecord(rec)) throw refuse("this record is private to Parachute");
          let list: unknown[];
          try { list = await attachmentsOf(vault, rec.id, ctx); } catch (e) {
            if (isOfflineFailure(e)) { const p = pendingFor(rec.id); if (p.length) return p; }
            throw failed(e);
          }
          const listed = normalizeAttachments(list, { id: rec.id, fields: rec.fields });
          // (one sent but not yet marked done is the hub's now: listed once)
          return [...listed, ...pendingFor(rec.id).filter((p) => !listed.some((a) => a.name === p.name && a.size === p.size))];
        },
      },
      attach: {
        cap: null,
        validate: one((p) => {
          if (!vaultOnly(["id", "file", "uploadId"])(p) || typeof p.id !== "string" || !ID.test(p.id)) return null;
          if (typeof p.file !== "string" || !p.file || p.file.length > 80) return null;
          if (p.uploadId !== undefined && (typeof p.uploadId !== "string" || !p.uploadId || p.uploadId.length > 40)) return null;
          return { vault: p.vault as string, id: p.id, file: p.file, ...(p.uploadId ? { uploadId: p.uploadId as string } : {}) };
        }),
        async run({ vault, id, file, uploadId }: { vault: string; id: string; file: string; uploadId?: string }, _s, ctx) {
          const v = held(vault); ctx.charge(1);
          if (!deps.attachFile || !deps.files) throw new ContractError(ERROR_CODES.notGranted, "this screen takes no files here");
          const chosen = deps.files(file);
          if (!chosen) throw refuse("only a file picked on this screen");
          await deps.outbox?.ready?.().catch(() => {});
          const offlineNow = () => typeof navigator !== "undefined" && navigator.onLine === false;
          const queuePicked = async (targetId: string, targetPath: string | null, after: string[]): Promise<Attachment> => {
            if (!deps.outbox) throw new ContractError(ERROR_CODES.failed, ATTACH_OFFLINE);
            if (chosen.size > FILE_MAX || (chosen.file && chosen.file.size > FILE_MAX)) {
              throw new ContractError(ERROR_CODES.tooLarge, ATTACH_TOO_LARGE_OFFLINE);
            }
            if (!chosen.file || typeof chosen.file.arrayBuffer !== "function") {
              throw new ContractError(ERROR_CODES.failed, ATTACH_OFFLINE);
            }
            const bytes = await chosen.file.arrayBuffer();
            if (bytes.byteLength > FILE_MAX) throw new ContractError(ERROR_CODES.tooLarge, ATTACH_TOO_LARGE_OFFLINE);
            if (!bytes.byteLength) throw new ContractError(ERROR_CODES.badParams, "empty files can't be queued offline");
            const cleanName = bareName(chosen.name);
            const type = mediaType(chosen.type) ?? mediaType(chosen.file.type) ?? "application/octet-stream";
            const kind = fileKind({ mimeType: type, name: cleanName, bytes });
            const dims = kind === "image" ? imageDimensions(bytes) : null;
            if (ctx.closed()) throw new ContractError(ERROR_CODES.failed);
            let row: VaultsQueuedRow;
            try {
              row = await deps.outbox.queue(vault, {
                kind: "attach",
                id: targetId,
                path: targetPath,
                bytes,
                type,
                name: cleanName,
                ...(dims ? { width: dims.width, height: dims.height } : {}),
                after,
              });
            } catch (e) {
              if (e instanceof ContractError) throw e;
              const msg = e instanceof Error ? e.message : String(e);
              if (/at most|too large/i.test(msg)) throw new ContractError(ERROR_CODES.tooLarge, ATTACH_TOO_LARGE_OFFLINE);
              throw new ContractError(ERROR_CODES.failed, msg || ATTACH_OFFLINE);
            }
            return {
              id: null,
              path: "",
              name: cleanName,
              type,
              kind,
              size: bytes.byteLength,
              embed: "",
              recordId: targetId,
              ...(dims ? { width: dims.width, height: dims.height } : {}),
              waiting: true,
              queuedId: row.id,
              ...(row.state === "needs-sign-in" ? { waitingOn: "sign-in" as const } : {}),
            };
          };
          const resolveOffline = async (): Promise<{ targetId: string; path: string | null; after: string[] }> => {
            const own = deps.outbox?.ownCreate?.(vault, id);
            if (own) {
              if (!canVaultsWrite(own.path)) throw refuse("this record is the app's own: no applet changes it");
              return { targetId: id, path: own.path, after: [] };
            }
            let keptRec: Rec | null = null;
            if (deps.kept) {
              try {
                const door = await deps.door(vault);
                const raw = await deps.kept(vault, `/${door}/${encodeURIComponent(id)}`);
                keptRec = recOf(raw, await namesFor(vault));
              } catch { keptRec = null; }
            }
            if (!keptRec) throw new ContractError(ERROR_CODES.failed, ATTACH_OFFLINE);
            if (guarded(keptRec) || !canVaultsWrite(keptRec.path)) throw refuse("this record is the app's own: no applet changes it");
            if (isPublic(keptRec)) throw refuse("a published record can be changed only while your vault can be reached");
            return { targetId: keptRec.id, path: keptRec.path, after: [] };
          };
          if (deps.outbox && (deps.outbox.ownCreate?.(vault, id) || offlineNow())) {
            const t = await resolveOffline();
            return queuePicked(t.targetId, t.path, t.after);
          }
          let now: Rec;
          try { now = await getRec(vault, id, false); } catch (e) {
            if (deps.outbox && isOfflineFailure(e)) {
              const t = await resolveOffline();
              return queuePicked(t.targetId, t.path, t.after);
            }
            throw failed(e);
          }
          if (guarded(now) || !canVaultsWrite(now.path)) throw refuse("this record is the app's own: no applet changes it");
          if (isPublic(now)) await askFirst(deps, { title: `Attach to “${sheetText(now.path)}”?`, body: `It is published from ${sheetText(v.name)} (${sheetText(v.host)}): anyone with its link reads what is attached there.`, act: "Attach it" });
          if (ctx.closed()) throw new ContractError(ERROR_CODES.failed);
          const dims = fileKind({ mimeType: chosen.type, name: chosen.name }) === "image" && chosen.file && typeof chosen.file.slice === "function"
            ? await chosen.file.slice(0, 262144).arrayBuffer().then((b) => imageDimensions(b)).catch(() => null)
            : null;
          const say = (pr: Progress) => { if (uploadId && !ctx.closed()) deps.emit("vaults.upload", { id: uploadId, sent: pr.sent, size: pr.size }); };
          try {
            const manifest = await deps.attachFile(vault, now.id, chosen, say, ctx.closed);
            const first = manifest.parts[0];
            const path = first?.path ?? "";
            const name = bareName(manifest.name || chosen.name);
            const type = manifest.type || chosen.type || "application/octet-stream";
            return {
              id: first?.id ?? null,
              path,
              name,
              type,
              kind: fileKind({ mimeType: type, name, path }),
              size: manifest.size,
              embed: path && manifest.parts.length === 1 ? embedMarkdown(name, path) : "",
              recordId: now.id,
              ...(dims ? { width: dims.width, height: dims.height } : {}),
              ...(manifest.parts.length > 1 ? { parts: manifest.parts.length } : {}),
            };
          } catch (e) {
            if (deps.outbox && neverLanded(e)) return queuePicked(now.id, now.path, []);
            throw failed(e);
          } finally {
            lists.forget(JSON.stringify([vault, now.id]));
          }
        },
      },
      file: {
        cap: null,
        validate: one((p) => {
          if (!vaultOnly(["id", "path", "width"])(p) || typeof p.id !== "string" || !ID.test(p.id) || typeof p.path !== "string") return null;
          if (p.width !== undefined && (typeof p.width !== "number" || !Number.isFinite(p.width) || Math.round(p.width) < MIN_THUMB_WIDTH || Math.round(p.width) > MAX_THUMB_WIDTH)) return null;
          return { ...(p as { vault: string; id: string; path: string }), ...(typeof p.width === "number" ? { width: Math.round(p.width) } : {}) };
        }),
        // no more reach than `get`: check the record first (tier/scope), check listed size and kind before downloading,
        // and verify first-bytes magic numbers locally (refusing SVG so SVG can never execute in a frame).
        async run({ vault, id, path, width }: { vault: string; id: string; path: string; width?: number }, _s, ctx) {
          held(vault); ctx.charge(1);
          const want = storagePath(path);
          if (!want) throw refuse("not attached to this record");
          if (!deps.file) throw new ContractError(ERROR_CODES.notGranted, "this screen hands over no files");
          let rec: Rec;
          try { rec = await getRec(vault, id, false, true); } catch (e) { throw failed(e); }
          if (!canVaultsReadRecord(rec)) throw refuse("this record is private to Parachute");
          let list: unknown[];
          try { list = await attachmentsOf(vault, rec.id, ctx); } catch (e) { throw failed(e); }
          const { rule } = checkListedAttachment(want, list, { sounds: false, text: true });
          const fetchVerified = () => attachedVaultsMedia(want, list, (p) => deps.file!(vault, p), failed);
          if (deps.mediaCache) {
            return deps.mediaCache.resolve(vault, want, { width, isImage: rule.kind === "image", kind: rule.kind }, fetchVerified);
          }
          const res = await fetchVerified();
          return width && rule.kind === "image" ? resizeImage(res.bytes, res.type, width) : res;
        },
      },
      view: {
        cap: null,
        validate: one((p) => {
          if (!vaultOnly(["id", "path", "among"])(p) || typeof p.id !== "string" || !ID.test(p.id) || typeof p.path !== "string") return null;
          let among: { recordId?: string; path: string }[] | undefined;
          if (p.among !== undefined) {
            if (!Array.isArray(p.among) || p.among.length > 100) return null;
            among = [];
            for (const entry of p.among) {
              if (typeof entry === "string") {
                if (!entry || entry.length > 500) return null;
                among.push({ path: entry });
              } else if (plain(entry) && hasOnly(entry, ["recordId", "path"]) && typeof entry.path === "string" && entry.path.length > 0 && entry.path.length <= 500
                && (entry.recordId === undefined || (typeof entry.recordId === "string" && ID.test(entry.recordId)))) {
                among.push({ ...(entry.recordId ? { recordId: entry.recordId } : {}), path: entry.path });
              } else {
                return null;
              }
            }
          }
          return { vault: p.vault as string, id: p.id, path: p.path, among };
        }),
        async run({ vault, id, path, among }: { vault: string; id: string; path: string; among?: { recordId?: string; path: string }[] }, _s, ctx) {
          held(vault); ctx.charge(1);
          if (!deps.view) throw new ContractError(ERROR_CODES.notGranted, "this screen has no media viewer");
          if (!deps.file) throw new ContractError(ERROR_CODES.notGranted, "this screen hands over no files");
          const want = storagePath(path);
          if (!want) throw refuse("not attached to this record");

          type Entry = { rec: Rec; raw: unknown[]; atts: Attachment[] };
          const loaded = new Map<string, Entry | null>();
          const loadRec = async (recId: string): Promise<Entry | null> => {
            if (loaded.has(recId)) return loaded.get(recId) ?? null;
            if (loaded.size >= 20) return null;
            let rec: Rec;
            try { rec = await getRec(vault, recId, false, true); } catch { loaded.set(recId, null); return null; }
            if (!canVaultsReadRecord(rec)) { loaded.set(recId, null); return null; }
            let raw: unknown[];
            try { raw = await attachmentsOf(vault, rec.id, ctx); } catch { loaded.set(recId, null); return null; }
            const atts = normalizeAttachments(raw, { id: rec.id, fields: rec.fields });
            const entry = { rec, raw, atts };
            loaded.set(recId, entry);
            loaded.set(rec.id, entry);
            return entry;
          };

          const primary = await loadRec(id);
          if (!primary) throw refuse("not attached to this record");
          const targetAtt = primary.atts.find((a) => a.path === want);
          if (!targetAtt) throw refuse("not attached to this record");

          const makeItem = (recEntry: Entry, att: Attachment): MediaViewerItem => {
            const fetchRaw = (segPath: string) => async (): Promise<{ type: string; bytes: ArrayBuffer }> => {
              // held whole in memory to draw, save or share it: MEDIA_MAX at most (a phone's webview runs out well before a large video)
              const pull = async () => {
                if (segPath === att.path && typeof att.size === "number" && att.size > MEDIA_MAX) throw new Error(TOO_LARGE);
                const blob = await deps.file!(vault, segPath);
                const bytes = await cappedBytes(blob);
                return { type: mediaType(blob.type) ?? att.type ?? "application/octet-stream", bytes };
              };
              if (deps.mediaCache && (att.kind === "image" || att.kind === "text" || att.kind === "audio")) {
                return deps.mediaCache.resolve(vault, segPath, { isImage: false, kind: `viewer:${att.kind}` }, pull);
              }
              return pull();
            };
            const fetchBytes = fetchRaw(att.path);
            const segPaths = att.kind === "audio" ? audioSegmentPaths(att.path, recEntry.raw) : [];
            return {
              vault,
              recordId: recEntry.rec.id,
              attachment: att,
              fetchBytes,
              ...(att.kind === "text" ? {
                fetchText: async (offset = 0, length = DEFAULT_TEXT_WINDOW) => {
                  const { bytes } = await fetchBytes();
                  if (!isSafeTextBytes(bytes)) throw refuse("not a safe text file");
                  return sliceTextWindow(new TextDecoder("utf-8", { fatal: false }).decode(bytes), offset, length);
                },
              } : {}),
              ...(segPaths.length ? { audioSegments: segPaths.map((sp) => ({ path: sp, fetchBytes: fetchRaw(sp) })) } : {}),
            };
          };

          const items: MediaViewerItem[] = [];
          const seen = new Set<string>();
          const pushItem = (recEntry: Entry, att: Attachment) => {
            const key = `${recEntry.rec.id}\u0000${att.path}`;
            if (seen.has(key)) return;
            seen.add(key);
            items.push(makeItem(recEntry, att));
          };

          if (among && among.length) {
            for (const entry of among) {
              const sp = storagePath(entry.path);
              if (!sp) continue;
              const recEntry = !entry.recordId || entry.recordId === id || entry.recordId === primary.rec.id
                ? primary
                : await loadRec(entry.recordId).catch(() => null);
              if (!recEntry) continue;
              const hit = recEntry.atts.find((a) => a.path === sp);
              if (hit) pushItem(recEntry, hit);
            }
          }
          const targetKey = `${primary.rec.id}\u0000${targetAtt.path}`;
          if (!seen.has(targetKey)) {
            items.unshift(makeItem(primary, targetAtt));
          }
          const index = Math.max(0, items.findIndex((it) => it.recordId === primary.rec.id && it.attachment.path === targetAtt.path));
          if (ctx.closed()) return null;
          deps.view({ vault, items, index });
          return null;
        },
      },
      history: {
        cap: null, validate: one((p) => (vaultOnly(["id"])(p) && typeof p.id === "string" && ID.test(p.id) ? p as { vault: string; id: string } : null)),
        async run({ vault, id }: { vault: string; id: string }, _s, ctx) {
          held(vault); ctx.charge(1);
          const door = await deps.door(vault);
          // a hub that keeps no history (404) has none; any other failure is said, not shown as none
          const raw = await deps.request(vault, "GET", `/${door}/${encodeURIComponent(id)}/versions?limit=50`).catch((e: unknown) => {
            if ((e as { status?: number })?.status === 404 || (e as { name?: string })?.name === "VaultNotFoundError") return null;
            throw failed(e);
          });
          const list = plain(raw) && Array.isArray(raw.versions) ? raw.versions : [];
          await historyOpen(vault, id, list, (n) => ctx.charge(n));
          const cid = deps.self?.(vault) ?? null, account = deps.account?.(vault) ?? null;
          const [names, writers] = await Promise.all([peopleNamesOf(people(vault), list.map((v: unknown) => (plain(v) ? strOr(v.actor) : null))),
            writersOf(vault, door, (n) => ctx.charge(n), false).writers]);
          const rows = list.flatMap((v: unknown) => (plain(v) && typeof v.superseded_at === "string" && typeof v.version_ix === "number" ? [(() => {
            const via = strOr(v.via), actor = strOr(v.actor), mine = isSelf(cid, via);
            return { ix: v.version_ix as number, at: v.superseded_at as string, actor, via, op: typeof v.op === "string" ? v.op : "update", kind: strOr(v.via_kind), mine,
              who: writer(actor, via, mine, names, account, writers), from: writerKey(via, actor, mine) };
          })()] : []));
          // (two writers shown alike are numbered by the screen, with the record's maker: applets/vault.tsx `numberedWho`)
          return rows as Version[];
        },
      },
      version: {
        cap: null, validate: one((p) => (vaultOnly(["id", "ix"])(p) && typeof p.id === "string" && ID.test(p.id) && Number.isInteger(p.ix) && (p.ix as number) >= 0 ? p as { vault: string; id: string; ix: number } : null)),
        async run({ vault, id, ix }: { vault: string; id: string; ix: number }, _s, ctx) {
          held(vault); ctx.charge(1);
          const door = await deps.door(vault);
          const raw = await deps.request(vault, "GET", `/${door}/${encodeURIComponent(id)}/versions/${ix}`).catch((e) => { throw failed(e); });
          const v = plain(raw) && plain(raw.version) ? raw.version : raw;
          if (!plain(v)) throw new ContractError(ERROR_CODES.failed, "not_found");
          await historyOpen(vault, id, [v], (n) => ctx.charge(n));
          const body = typeof v.body === "string" ? v.body : typeof v.content === "string" ? v.content : "";
          const fields = plain(v.fields) ? v.fields : plain(v.metadata) ? v.metadata : null;
          return { ix, body, fields, at: strOr(v.superseded_at) };
        },
      },
      changes: {
        cap: null,
        validate: one((p) => (vaultOnly(["since", "offset"])(p) && typeof p.since === "string" && ISO.test(p.since) && Date.now() - Date.parse(p.since) <= CHANGES_DAYS * 864e5
          && (p.offset === undefined || (Number.isInteger(p.offset) && (p.offset as number) >= 0 && (p.offset as number) <= 10_000)) ? p as { vault: string; since: string; offset?: number } : null)),
        async run({ vault, since, offset }: { vault: string; since: string; offset?: number }, _s, ctx) {
          held(vault);
          try {
            const door = await deps.door(vault);
            const cid = deps.self?.(vault) ?? null;
            const named = writersOf(vault, door, (n) => ctx.charge(n));
            return await readChanges({
              get: (path) => deps.request(vault, "GET", path), door, since, offset, charge: (n) => ctx.charge(n),
              self: (via) => isSelf(cid, via), account: deps.account?.(vault) ?? null,
              own: ownKind,
              people: people(vault), writers: () => named.writers, imports: () => named.imports,
            });
          } catch (e) { throw failed(e); }
        },
      },
      compare: {
        cap: null,
        validate: one((p) => (vaultOnly(["id", "before", "after"])(p) && typeof p.id === "string" && ID.test(p.id) && [p.before, p.after].every((x) => x === null || (Number.isInteger(x) && (x as number) >= 0))
          ? p as { vault: string; id: string; before: number | null; after: number | null } : null)),
        async run({ vault, id, before, after }: { vault: string; id: string; before: number | null; after: number | null }, _s, ctx) {
          held(vault); ctx.charge(2);
          try {
            const door = await deps.door(vault);
            // the record's path now, read once for both sides (a trust record's versions are judged on it too)
            let currentP: Promise<Rec | null> | null = null;
            const current = () => (currentP ??= recNow(vault, id));
            const side = async (ix: number | null): Promise<Side | null> => {
              if (ix === null) {
                // as it is now; none when it is gone
                const now = await getRec(vault, id, true).catch((e: unknown) => { if (gone(e)) return null; throw e; });
                if (!now) return null;
                if (!canVaultsReadRecord(now)) throw refuse("this record is private to Parachute");
                if (isCodeExtension({ path: now.path, extension: now.extension })) throw refuse("an applet's code isn't handed over");
                return { path: now.path, body: clip(now.body ?? ""), fields: now.fields, types: now.types, tags: now.tags };
              }
              const raw = await deps.request(vault, "GET", `/${door}/${encodeURIComponent(id)}/versions/${ix}`);
              const v = plain(raw) && plain(raw.version) ? raw.version : raw;
              if (!plain(v)) throw new ContractError(ERROR_CODES.failed, "not_found");
              const now = await historyOpen(vault, id, [v], () => {}, current);
              const path = typeof v.path === "string" ? v.path : now ?? id;
              if (isCodeExtension({ path, extension: typeof v.extension === "string" ? v.extension : null })) throw refuse("an applet's code isn't handed over");
              const names = (k: string) => (Array.isArray(v[k]) ? (v[k] as unknown[]).filter((t): t is string => typeof t === "string") : undefined);
              return { path, body: clip(typeof v.body === "string" ? v.body : typeof v.content === "string" ? v.content : ""), fields: plain(v.fields) ? v.fields : plain(v.metadata) ? v.metadata : {},
                // kept on a version only by a hub that keeps them (core 0.9.4's revisions); else not known
                ...(names("types") ? { types: names("types") } : {}), ...(names("tags") ? { tags: names("tags") } : {}) };
            };
            // a change with no before was the record's making; one whose after is gone was its deletion
            const [b, a] = await Promise.all([before === null ? null : side(before), side(after)]);
            return { before: b, after: a };
          } catch (e) { throw failed(e); }
        },
      },
      restore: {
        cap: null,
        validate: one((p) => (vaultOnly(["id", "ix", "if_updated_at"])(p) && typeof p.id === "string" && ID.test(p.id) && Number.isInteger(p.ix) && (p.ix as number) >= 0
          && (p.if_updated_at === undefined || str(p.if_updated_at, 64)) ? p as { vault: string; id: string; ix: number; if_updated_at?: string } : null)),
        async run({ vault, id, ix, if_updated_at }: { vault: string; id: string; ix: number; if_updated_at?: string }, _s, ctx) {
          const v = held(vault); ctx.charge(4);
          const door = await deps.door(vault);
          let now: (Rec & { extension?: unknown }) | null;
          try { now = await getRec(vault, id, false); } catch (e) { if (gone(e)) now = null; else throw failed(e); }
          let was: Record<string, unknown>;
          try {
            const raw = await deps.request(vault, "GET", `/${door}/${encodeURIComponent(id)}/versions/${ix}`);
            const x = plain(raw) && plain(raw.version) ? raw.version : raw;
            if (!plain(x)) throw new ContractError(ERROR_CODES.failed, "not_found");
            was = x;
          } catch (e) { throw failed(e); }
          const wasPath = typeof was.path === "string" ? was.path : "";
          const wasFields = plain(was.fields) ? was.fields : plain(was.metadata) ? was.metadata : {};
          // judged on the record as it is now, and on what comes back: never code, an applet's, a component's or the
          // app's own (its records come back where they were: their folder)
          if (now) {
            if (guarded(now) || appsPath(now.path)) throw refuse("this record is the app's own: no applet changes it");
            if (if_updated_at !== now.updatedAt) { changedMeanwhile.add(`${vault} ${id}`); throw new ContractError(ERROR_CODES.failed, "conflict: it changed since it was read"); }
          } else if (if_updated_at !== undefined) { changedMeanwhile.add(`${vault} ${id}`); throw new ContractError(ERROR_CODES.failed, "conflict: it was deleted since it was read"); }
          if (isCodeExtension({ path: wasPath, extension: typeof was.extension === "string" ? was.extension : null }) || appsPath(wasPath) || wasPath.startsWith(VIEWS) || ownNamed(was)) throw refuse("this record is the app's own: no applet changes it");
          // a deleted record comes back at its tombstone's place (core), which may not be where version ix was: judge that too
          if (!now) {
            let tomb: Record<string, unknown> | null = null;
            try { const raw = await deps.request(vault, "GET", `/${door}/${encodeURIComponent(id)}/versions?limit=1`); const l = plain(raw) && Array.isArray(raw.versions) ? raw.versions : []; tomb = plain(l[0]) ? l[0] : null; } catch (e) { throw failed(e); }
            const tp = tomb && typeof tomb.path === "string" ? tomb.path : "";
            if (!tomb || isCodeExtension({ path: tp, extension: typeof tomb.extension === "string" ? tomb.extension : null }) || appsPath(tp) || tp.startsWith(VIEWS) || ownNamed(tomb)) throw refuse("this record is the app's own: no applet changes it");
          }
          // what comes back published, or a change to one that is: the person says yes first
          const wasPublic = wasFields[PUBLISH_FIELD] === true;
          if ((now && isPublic(now)) || wasPublic) await askFirst(deps, {
            title: `Put back “${sheetText(now?.path ?? wasPath)}”?`,
            body: wasPublic && !(now && isPublic(now)) ? `It comes back published in ${sheetText(v.name)} (${sheetText(v.host)}): anyone with its link can read it.` : `It is published from ${sheetText(v.name)} (${sheetText(v.host)}): anyone with its link reads what is written there.`,
            act: "Put it back" });
          try {
            const raw = await deps.request(vault, "POST", `/${door}/${encodeURIComponent(id)}/restore`, { version_ix: ix, ...(now ? { if_updated_at: now.updatedAt } : {}) });
            return recOf(raw, await namesFor(vault));
          } catch (e) { throw failed(e); }
        },
      },
      remove: {
        cap: null,
        validate: one((p) => (vaultOnly(["id", "if_updated_at", "ask"])(p) && typeof p.id === "string" && ID.test(p.id) && str(p.if_updated_at, 64) && (p.ask === undefined || p.ask === true) ? p as { vault: string; id: string; if_updated_at: string; ask?: true } : null)),
        async run({ vault, id, if_updated_at, ask }: { vault: string; id: string; if_updated_at: string; ask?: true }, _s, ctx) {
          held(vault); ctx.charge(4);
          let now: Rec & { extension?: unknown };
          try { now = await getRec(vault, id, false); } catch (e) { throw failed(e); }
          if (guarded(now) || appsPath(now.path) || now.path.startsWith(VIEWS)) throw refuse("this record is the app's own: no applet changes it");
          if (if_updated_at !== now.updatedAt) { changedMeanwhile.add(`${vault} ${id}`); throw new ContractError(ERROR_CODES.failed, "conflict: it changed since it was read"); }
          const door = await deps.door(vault);
          // what putting back takes away goes without asking: a record another app or AI made (not this device's Parachute,
          // not one with no maker recorded), or one a put back re-made from deletion (its newest version a restore right
          // after a delete). A vault that answers no history at all (404) deletes nothing here. One with history turned off still answers (no
          // versions), so there a delete is for good: docs/VAULT.md gap 12.
          let rows: Record<string, unknown>[];
          try { const raw = await deps.request(vault, "GET", `/${door}/${encodeURIComponent(now.id)}/versions?limit=2`); rows = (plain(raw) && Array.isArray(raw.versions) ? raw.versions : []).filter(plain); }
          catch { throw refuse("this vault keeps no history: a record deleted here couldn't be put back"); }
          const recreated = rows[0]?.op === "restore" && rows[1]?.op === "delete";
          const maker = now.createdVia ?? null;
          // the person's own (or one with no maker recorded) is never taken away by putting back; any the person deletes
          // (`ask`: a note's Delete) goes only after their yes on the app's own sheet, during a tap of theirs (T-700)
          if (!ask && !recreated && (!maker || isSelf(deps.self?.(vault) ?? null, maker))) throw refuse("only a record another app or AI made, or one a put back brought back, is taken away here");
          if (ask) {
            const v = held(vault);
            // (no promise that Changes can put it back: whether the vault keeps history now, the hub doesn't say,
            // docs/VAULT.md gap 12)
            await askFirst(deps, { title: `Delete “${sheetText(now.path)}”?`, body: `It goes from ${sheetText(v.name)}.${isPublic(now) ? " Its link stops working." : ""}`, act: "Delete" });
            // changed while the sheet was open (an AI wrote into it): not deleted unseen
            let then: Rec;
            ctx.charge(1);
            try { then = await getRec(vault, id, false); } catch (e) { throw failed(e); }
            if (then.updatedAt !== now.updatedAt) { changedMeanwhile.add(`${vault} ${id}`); throw new ContractError(ERROR_CODES.failed, "conflict: it changed since it was read"); }
          }
          // a plain delete: the vault keeps its tombstone, so it can be put back in turn
          try { await deps.request(vault, "DELETE", `/${door}/${encodeURIComponent(now.id)}`); return { removed: true }; } catch (e) { throw failed(e); }
        },
      },
      update: {
        cap: null,
        validate: one((p) => {
          if (!vaultOnly(["id", "bytes"])(p) || typeof p.id !== "string" || !ID.test(p.id)) return null;
          const j = jsonOf(p.bytes);
          const c = j ? changeIn(j) : null;
          return c ? { vault: p.vault as string, id: p.id, change: c } : null;
        }),
        async run({ vault, id, change }: { vault: string; id: string; change: Change }, _s, ctx) {
          const v = held(vault); ctx.charge(2);
          const named = [...(change.types?.add ?? []), ...(change.types?.remove ?? []), ...(change.tags?.add ?? []), ...(change.tags?.remove ?? [])];
          if (named.some(appsOwn)) throw refuse("an applet can't give or take away the app's own names");
          if (named.some(publishName) || (change.fields && PUBLISH_FIELD in change.fields)) throw refuse("publishing is sharing's, and the person says yes to it");
          const adding = [...(change.types?.add ?? []), ...(change.tags?.add ?? [])];
          if (adding.length) {
            let p: Set<string>;
            try { p = await publishingTypes(vault); } catch (e) { throw failed(e); }
            if (adding.some((t) => p.has(t))) throw refuse("that type publishes what it is given: publishing is sharing's");
          }
          let now: Rec;
          try { now = await getRec(vault, id, false); } catch (e) { throw failed(e); }
          // judged on the record as it is now: never code, an applet, a component or Tier 0/1/2 (saved views and applet settings allowed)
          if (guarded(now) || !canVaultsWrite(now.path)) throw refuse("this record is the app's own: no applet changes it");
          if (now.path.startsWith(VIEWS) && change.types?.remove?.length) throw refuse("a saved view keeps its names");
          // a saved view's name only on a saved view, in its own folder
          if (!now.path.startsWith(VIEWS) && adding.some(viewName)) throw refuse("saved views live in Parachute/Views/, tagged parachute-view");
          // the change is to the version judged above, or none
          if (change.if_updated_at !== now.updatedAt) { changedMeanwhile.add(`${vault} ${id}`); throw new ContractError(ERROR_CODES.failed, "conflict: it changed since it was read"); }
          // what is written into a published record anyone with its link reads: the person says yes first
          if (isPublic(now)) await askFirst(deps, { title: `Change “${sheetText(now.path)}”?`, body: `It is published from ${sheetText(v.name)} (${sheetText(v.host)}): anyone with its link reads what is written there.`, act: "Change it" });
          try {
            const door = await deps.door(vault);
            const raw = await deps.request(vault, "PATCH", `/${door}/${encodeURIComponent(now.id)}`, bodyFor(door, change));
            const out = recOf(raw, await namesFor(vault));
            // a change without a body hands back no body_rev: it is of the hub's body now, not of the words the applet holds
            if (out && change.body === undefined) delete out.body_rev;
            return out;
          } catch (e) {
            const f = failed(e);
            if (/^conflict:/i.test(f.message)) changedMeanwhile.add(`${vault} ${id}`);
            throw f;
          }
        },
      },
      create: {
        cap: null,
        validate: one((p) => {
          if (!vaultOnly(["bytes"])(p)) return null;
          const j = jsonOf(p.bytes);
          const n = j ? newIn(j) : null;
          return n ? { vault: p.vault as string, rec: n } : null;
        }),
        async run({ vault, rec }: { vault: string; rec: New }, _s, ctx) {
          held(vault); ctx.charge(2);
          const view = rec.path.startsWith(VIEWS);
          if ([...rec.types, ...rec.tags].some((t) => appsOwn(t))) throw refuse("an applet can't give the app's own names");
          if ([...rec.types, ...rec.tags].some(publishName) || (rec.fields && PUBLISH_FIELD in rec.fields)) throw refuse("publishing is sharing's, and the person says yes to it");
          if (rec.types.length || rec.tags.length) {
            let p: Set<string>;
            try { p = await publishingTypes(vault); } catch (e) { throw failed(e); }
            if ([...rec.types, ...rec.tags].some((t) => p.has(t))) throw refuse("that type publishes what it is given: publishing is sharing's");
          }
          // a saved view is a record of its own kind, in its own folder, and nothing else goes there
          if (view !== [...rec.tags, ...rec.types].some(viewName)) throw refuse("saved views live in Parachute/Views/, tagged parachute-view");
          try {
            const door = await deps.door(vault);
            const raw = await deps.request(vault, "POST", `/${door}`, bodyFor(door, { path: rec.path, body: rec.body, ...(rec.extension ? { extension: rec.extension } : {}), ...(rec.fields ? { fields: rec.fields } : {}), types: rec.types, tags: rec.tags } as never));
            return recOf(raw, await namesFor(vault));
          } catch (e) { throw failed(e); }
        },
      },
      queue: {
        cap: null,
        validate: one((p) => {
          if (!vaultOnly(["bytes"])(p)) return null;
          const raw = jsonOf(p.bytes);
          if (!raw || !hasOnly(raw, ["record", "after", "madeAt"]) || !plain(raw.record)) return null;
          const after = raw.after === undefined ? [] : raw.after;
          if (!Array.isArray(after) || after.length > 20 || !after.every((a) => typeof a === "string" && /^[0-9A-HJKMNP-TV-Z]{26}$/.test(a))) return null;
          const madeAt = raw.madeAt === undefined ? undefined : (typeof raw.madeAt === "string" && raw.madeAt.length <= 40 && !Number.isNaN(Date.parse(raw.madeAt)) ? raw.madeAt : null);
          if (madeAt === null) return null;
          return { vault: p.vault as string, record: raw.record as Record<string, unknown>, after: after as string[], madeAt };
        }),
        async run({ vault, record, after, madeAt }: { vault: string; record: Record<string, unknown>; after: string[]; madeAt?: string }, _s, ctx) {
          held(vault); ctx.charge(1);
          if (!deps.outbox) throw refuse("this screen keeps no writes for later");
          if (!("id" in record)) {
            const rec = newIn(record);
            if (!rec) throw new ContractError(ERROR_CODES.badParams);
            const view = rec.path.startsWith(VIEWS);
            if ([...rec.types, ...rec.tags].some((t) => appsOwn(t))) throw refuse("an applet can't give the app's own names");
            if ([...rec.types, ...rec.tags].some(publishName) || (rec.fields && PUBLISH_FIELD in rec.fields)) throw refuse("publishing is sharing's, and the person says yes to it");
            if (view !== [...rec.tags, ...rec.types].some(viewName)) throw refuse("saved views live in Parachute/Views/, tagged parachute-view");
            if (rec.extension) throw refuse("a file of its own kind is saved while your vault can be reached");
            if (rec.types.length || rec.tags.length) { const p = await publishingKept(vault); if ([...rec.types, ...rec.tags].some((t) => p.has(t))) throw refuse("that type publishes what it is given: publishing is sharing's"); }
            const row = await deps.outbox.queue(vault, { kind: "create", path: rec.path, body: rec.body, types: rec.types, tags: rec.tags, fields: rec.fields, after, madeAt });
            return { id: row.record, path: row.path, waiting: true, queuedId: row.id };
          }
          const id = record.id;
          if (typeof id !== "string" || !ID.test(id)) throw new ContractError(ERROR_CODES.badParams);
          const rawPath = record.path;
          if (rawPath !== undefined && (typeof rawPath !== "string" || !canVaultsWrite(rawPath) || isCodeExtension({ path: rawPath }))) throw new ContractError(ERROR_CODES.badParams);
          const rest: Record<string, unknown> = { ...record };
          delete rest.id;
          delete rest.path;
          const askedAt = typeof rest.if_updated_at === "string" && rest.if_updated_at ? rest.if_updated_at : null;
          const askedRev = typeof rest.if_body_rev === "string" && rest.if_body_rev ? rest.if_body_rev : null;
          if (!askedAt) rest.if_updated_at = "-";
          const change = changeIn(rest);
          if (!change) throw new ContractError(ERROR_CODES.badParams);
          const names = [...(change.types?.add ?? []), ...(change.types?.remove ?? []), ...(change.tags?.add ?? []), ...(change.tags?.remove ?? [])];
          if (names.some(appsOwn)) throw refuse("an applet can't give or take away the app's own names");
          if (names.some(publishName) || (change.fields && PUBLISH_FIELD in change.fields)) throw refuse("publishing is sharing's, and the person says yes to it");
          const adding = [...(change.types?.add ?? []), ...(change.tags?.add ?? [])];
          if (adding.length) { const p = await publishingKept(vault); if (adding.some((t) => p.has(t))) throw refuse("that type publishes what it is given: publishing is sharing's"); }
          // its own create not sent yet: the change is laid on it (no version of its own: it has none yet). Any other
          // record is judged as it was read on this device (never on a path the applet names)
          const own = deps.outbox.ownCreate?.(vault, id) ?? null;
          let now: Rec | null = null;
          if (!own) {
            // (the hub answered that it is gone: said as deleted, not as being offline)
            // ("gone" from what this device was shown may be an old answer: said deleted only when the hub says so now)
            try { now = await getRec(vault, id, false, true); } catch (e) {
              now = null;
              if (gone(e) && !isOfflineFailure(e)) {
                ctx.charge(1);
                const live = await getRec(vault, id, false).catch((x: unknown) => (gone(x) && !isOfflineFailure(x) ? "gone" as const : null));
                if (live === "gone") throw new ContractError(ERROR_CODES.failed, `not_found: ${NOTE_DELETED.toLowerCase()}`);
                now = live;
              }
            }
            if (!now) throw refuse("it can be changed offline only once it has been read on this device");
            if (guarded(now) || !canVaultsWrite(now.path)) throw refuse("this record is the app's own: no applet changes it");
            if (isPublic(now)) throw refuse("published notes are saved while your vault can be reached");
          }
          const base = now ? { updatedAt: askedAt ?? now.updatedAt ?? "", bodyRev: askedRev ?? now.body_rev ?? null } : null;
          const row = await deps.outbox.queue(vault, {
            kind: "change",
            id,
            path: now?.path ?? own?.path ?? null,
            ...(change.body !== undefined ? { body: change.body } : {}),
            ...(change.fields ? { fields: change.fields } : {}),
            ...(change.types ? { types: change.types } : {}),
            ...(change.tags ? { tags: change.tags } : {}),
            base,
            after,
          });
          return { id, path: row.path, waiting: true, queuedId: row.id };
        },
      },
      queued: {
        cap: null,
        validate: one((p) => (hasOnly(p, ["vault"]) && (p.vault === undefined || vaultOk(p.vault)) ? { vault: p.vault as string | undefined } : null)),
        async run({ vault }: { vault?: string }) {
          if (vault !== undefined) held(vault);
          await deps.outbox?.ready?.().catch(() => {});
          return deps.outbox?.list(vault) ?? [];
        },
      },
      openCompare: {
        cap: null,
        validate: one((p) => (vaultOnly(["id"])(p) && typeof p.id === "string" && /^[0-9A-HJKMNP-TV-Z]{26}$/.test(p.id) ? { vault: p.vault as string, id: p.id as string } : null)),
        async run({ vault, id }: { vault: string; id: string }) {
          held(vault);
          if (!deps.openCompare) throw refuse("this Parachute can't open compare from here");
          await deps.openCompare(vault, id);
          return null;
        },
      },
      watch: {
        cap: null, validate: one((p) => (vaultOnly(["type"])(p) && (p.type === undefined || (typeof p.type === "string" && NAME.test(p.type))) ? p as { vault: string; type?: string } : null)),
        async run({ vault, type }: { vault: string; type?: string }, _s, ctx) {
          held(vault); ctx.charge(1);
          if (watches.size >= 8) throw new ContractError(ERROR_CODES.tooManyPending, "eight watches at most");
          const id = `w${prefix}${++watchN}`;
          const names = await namesFor(vault).catch(() => new Set<string>());
          // the frame that asked went while the vault's names were read: no watch for it
          if (ctx.closed()) throw new ContractError(ERROR_CODES.failed, "the applet's screen went");
          const stop = deps.watch(vault, type ?? null, (e) => {
            // the frame that asked is gone: nothing more goes to it
            if (ctx.closed()) { watches.get(id)?.(); watches.delete(id); return; }
            if ("upsert" in e && e.upsert) {
              const r = recOf(e.upsert, names);
              if (r && canVaultsReadRecord(r) && !isCodeExtension({ path: r.path, extension: r.extension })) deps.emit("vaults.events", { id, upsert: r });
            } else if ("remove" in e && e.remove) deps.emit("vaults.events", { id, remove: e.remove });
          });
          watches.set(id, stop);
          return { id };
        },
      },
      unwatch: {
        cap: null, validate: one((p) => (hasOnly(p, ["id"]) && typeof p.id === "string" && /^w[a-z0-9]{1,6}\d{1,9}$/.test(p.id) ? p as { id: string } : null)),
        run: async ({ id }: { id: string }) => { watches.get(id)?.(); watches.delete(id); return null; },
      },
      // Parachute's own starter packs, and the packs a vault has (packs.ts)
      ...packMethods(deps, () => need("vaults"), held),
      applets: {
        cap: null, validate: one(vaultOnly()),
        run: async ({ vault }: { vault: string }, _s, ctx) => { held(vault); ctx.charge(1); return deps.applets(vault); },
      },
      access: {
        cap: null, validate: one(vaultOnly(), "sharing"),
        run: async ({ vault }: { vault: string }, _s, ctx) => { held(vault); ctx.charge(1); return deps.access(vault); },
      },
      publish: {
        cap: null, validate: one((p) => (vaultOnly(["id", "on"])(p) && typeof p.id === "string" && ID.test(p.id) && typeof p.on === "boolean" ? p as { vault: string; id: string; on: boolean } : null), "sharing"),
        async run({ vault, id, on }: { vault: string; id: string; on: boolean }, _s, ctx) {
          const v = held(vault); ctx.charge(2);
          let now: Rec;
          try { now = await getRec(vault, id, false); } catch (e) { throw failed(e); }
          if (guarded(now) || appsPath(now.path) || now.path.startsWith(VIEWS)) throw refuse("this record is the app's own: no applet changes it");
          // nothing to do: says so; and in any case hands back nothing of the record (sharing alone reads no fields)
          if (isPublic(now) === on) return { published: on, changed: false };
          // a Parachute with no page for published records (view null: Parachute Cloud for now) has no link to give: the
          // ask would promise one, and the field would be left on the record for nothing (11-29 walks)
          if (on && v.view === null) throw refuse("this Parachute doesn't show published records to others yet: there is no link to send");
          // making it readable by anyone is the person's to say, on the app's own sheet; taking that back isn't asked
          if (on) await askFirst(deps, { title: `Publish “${sheetText(now.path)}”?`, body: `Anyone with its link can read “${sheetText(now.path)}”, from ${sheetText(v.name)} (${sheetText(v.host)}), without signing in. You can unpublish it later.`, act: "Publish" });
          const door = await deps.door(vault);
          // the field works whatever tag a vault names for publishing; off takes away the field and the default tags
          const fields = door === "records" ? "fields" : "metadata";
          const body = on ? { [fields]: { [PUBLISH_FIELD]: true }, if_updated_at: now.updatedAt }
            // the records door keeps a type apart from tags; the notes door (0.8) has only tags, a type's name among them
            : door === "records"
              ? { fields: { [PUBLISH_FIELD]: null }, ...(now.tags.some(publishName) ? { tags: { remove: now.tags.filter(publishName) } } : {}),
                ...(now.types.some(publishName) ? { types: { remove: now.types.filter(publishName) } } : {}), if_updated_at: now.updatedAt }
              : { metadata: { [PUBLISH_FIELD]: null }, ...([...now.tags, ...now.types].some(publishName) ? { tags: { remove: [...now.tags, ...now.types].filter(publishName) } } : {}), if_updated_at: now.updatedAt };
          try {
            await deps.request(vault, "PATCH", `/${door}/${encodeURIComponent(now.id)}`, body);
            return { published: on, changed: true };
          } catch (e) { throw failed(e); }
        },
      },
      revoke: {
        cap: null, validate: one((p) => (vaultOnly(["noteId"])(p) && typeof p.noteId === "string" && ID.test(p.noteId) ? p as { vault: string; noteId: string } : null), "sharing"),
        async run({ vault, noteId }: { vault: string; noteId: string }, _s, ctx) {
          const v = held(vault); ctx.charge(1);
          const a = (await deps.access(vault)).applets.find((x) => x.noteId === noteId);
          if (!a) throw refuse("no applet allowed there by that note");
          await askFirst(deps, { title: `Revoke ${sheetText(a.name)}?`, body: `${sheetText(a.name)} stops in ${sheetText(v.name)} (${sheetText(v.host)}), and asks again before it runs. With your key, your other devices take it back too.`, act: "Revoke" });
          await deps.revoke(vault, noteId);
          return null;
        },
      },
      reach: {
        cap: null, validate: one(vaultOnly(), "sharing"),
        async run({ vault }: { vault: string }, _s, ctx) {
          held(vault); ctx.charge(1);
          if (!deps.reach) throw refuse("this Parachute can't list who reaches a vault");
          try {
            const rows = await deps.reach(vault);
            return rows === false ? { managing: false, rows: null, lists: false } : { managing: rows !== null, rows, lists: true };
          } catch (e) { throw failed(e); }
        },
      },
      manage: {
        cap: null, validate: one((p) => (vaultOnly(["record"])(p) && (p.record === undefined || (typeof p.record === "string" && ID.test(p.record))) ? p as { vault: string; record?: string } : null), "sharing"),
        async run({ vault, record }: { vault: string; record?: string }, _s, ctx) {
          const v = held(vault); ctx.charge(1);
          if (!deps.manage) throw refuse("this Parachute can't manage who reaches a vault");
          if (record) {
            await askFirst(deps, { title: `Manage working rules in ${sheetText(v.name)}?`, body: `Your Parachute (${sheetText(v.host)}) lets Parachute update the working rules in ${sheetText(v.name)} until you finish. On your Parachute's page, make sure its admin box is ticked, then Approve.`, act: "Continue" });
            await deps.manage(vault, record);
            return null;
          }
          await askFirst(deps, { title: `Manage who reaches ${sheetText(v.name)}?`, body: `Your Parachute (${sheetText(v.host)}) lets Parachute see every key, AI and app that reaches ${sheetText(v.name)}, make a key for an AI, and end one, until you leave Sharing. On your Parachute's page, make sure its admin box is ticked, then Approve.`, act: "Continue" });
          await deps.manage(vault);
          return null;
        },
      },
      workingRules: {
        // (a record's words, and the rules' names, are `vaults`' to read: sharing alone learns only how many there are)
        cap: null, validate: one((p) => { if (p.id !== undefined) need("vaults"); return vaultOnly(["id"])(p) && (p.id === undefined || (typeof p.id === "string" && ID.test(p.id))) ? p as { vault: string; id?: string } : null; }, "sharing"),
        async run({ vault, id }: { vault: string; id?: string }, _s, ctx) {
          held(vault); ctx.charge(id ? 2 : 1);
          if (!deps.workingRules) return { supported: false, rev: null, count: 0, skills: [], managing: false };
          try {
            const all = await deps.workingRules(vault);
            const snap = allowed.includes("vaults") ? all : { ...all, skills: [] };
            if (!id) return snap;
            const r = await getRec(vault, id, true, false);
            if (!canVaultsReadRecord(r)) throw refuse("this record is private to Parachute");
            const cid = deps.self?.(vault) ?? null, account = deps.account?.(vault) ?? null;
            // (no stamp of who last changed it, by person or by writer: nothing to say of them)
            if (!r.updatedBy && !r.updatedVia) return { ...snap, record: r };
            const door = await deps.door(vault);
            const named = writersOf(vault, door, (n) => ctx.charge(n), false);
            const bys = [r.createdBy, r.updatedBy].filter((b): b is string => typeof b === "string");
            const known = deps.knownNames?.(vault, bys) ?? {};
            const [writers, names] = await Promise.all([named.writers.catch(() => new Map() as Writers), namesOf(vault, bys, known, (n) => ctx.charge(n))]);
            const updMine = isSelf(cid, r.updatedVia ?? null);
            const editor = makerOf(r.updatedBy ?? null, r.updatedVia ?? null, updMine, names, account, writers);
            const changedBy = writer(r.updatedBy ?? null, r.updatedVia ?? null, updMine, names, account, writers);
            const changedByOther = !!(r.updatedBy || r.updatedVia) && !editor.you;
            return { ...snap, record: { ...r, changedBy, changedByOther } };
          } catch (e) { throw failed(e); }
        },
      },
      useAsWorkingRules: {
        cap: null,
        validate: one((p) => {
          // (it reads the record's words to keep them as they are: `vaults`' too)
          need("vaults");
          if (!vaultOnly(["id", "bytes"])(p) || typeof p.id !== "string" || !ID.test(p.id)) return null;
          const j = jsonOf(p.bytes);
          if (!j || !hasOnly(j, ["body", "description", "if_updated_at", "if_skills_rev"])) return null;
          if (typeof j.body !== "string" || j.body.length > BODY_MAX) return null;
          if (typeof j.description !== "string" || !j.description.trim() || j.description.trim().length > 500 || hasHidden(j.description)) return null;
          if (!str(j.if_updated_at, 64) || !str(j.if_skills_rev, 128)) return null;
          return { vault: p.vault as string, id: p.id, body: j.body, description: j.description.trim(), ifUpdatedAt: j.if_updated_at, ifSkillsRev: j.if_skills_rev };
        }, "sharing"),
        async run({ vault, id, body, description, ifUpdatedAt, ifSkillsRev }: { vault: string; id: string; body: string; description: string; ifUpdatedAt: string; ifSkillsRev: string }, _s, ctx) {
          const v = held(vault); ctx.charge(2);
          if (!deps.useAsWorkingRules) throw refuse("this Parachute can't update working rules yet");
          let now: Rec;
          try { now = await getRec(vault, id, true); } catch (e) { throw failed(e); }
          if (guarded(now) || appsPath(now.path) || now.path.startsWith(VIEWS) || !canVaultsWrite(now.path)) throw refuse("this record is the app's own: no applet changes it");
          // the text the person read is the text kept: an applet can't send other words under this admin write
          if (ifUpdatedAt !== now.updatedAt || body !== (now.body ?? "")) {
            changedMeanwhile.add(`${vault} ${id}`);
            throw new ContractError(ERROR_CODES.failed, "conflict: this note changed while you were reading");
          }
          await askFirst(deps, {
            title: `Use “${sheetText(now.path)}” as working rules?`,
            body: `Your AI will use its text as working rules in ${sheetText(v.name)} (${sheetText(v.host)}), with this description: “${sheetText(description)}”. It begins: “${sheetText(body.replace(/\s+/g, " ").trim())}${body.replace(/\s+/g, " ").trim().length > 200 ? "…" : ""}” Anyone else in ${sheetText(v.name)} reads them before their AI uses them.`,
            act: "Use as working rules",
          });
          try {
            const out = await deps.useAsWorkingRules(vault, { id: now.id, body, description, ifUpdatedAt, ifSkillsRev });
            changedMeanwhile.add(`${vault} ${id}`);
            return out;
          } catch (e) {
            const f = failed(e);
            if (/^(?:conflict|skills_changed):/i.test(f.message)) changedMeanwhile.add(`${vault} ${id}`);
            throw f;
          }
        },
      },
      giveKey: {
        cap: null,
        validate: one((p) => {
          if (!vaultOnly(["name", "can", "types"])(p) || typeof p.name !== "string" || !KEY_NAME.test(p.name) || (p.can !== "read" && p.can !== "write")) return null;
          const t = p.types;
          if (t !== null && (!Array.isArray(t) || t.length === 0 || t.length > 64 || t.some((x) => typeof x !== "string" || !GRANT_TYPE.test(x)) || new Set(t).size !== t.length)) return null;
          return p as { vault: string; name: string; can: "read" | "write"; types: string[] | null };
        }, "sharing"),
        async run({ vault, name, can, types: only }: { vault: string; name: string; can: "read" | "write"; types: string[] | null }, _s, ctx) {
          const v = held(vault); ctx.charge(2);
          // the secret is shown only on the app's own sheet: without one, no key is made (it would be shown to nobody)
          if (!deps.giveKey || !deps.reveal) throw refuse("this Parachute can't make a key");
          const what = can === "write" ? "read, add, change and delete" : "read";
          const which = only ? `${only.map(sheetText).join(", ")} records` : "every record";
          await askFirst(deps, { title: `Give ${sheetText(name)} a key to ${sheetText(v.name)}?`, body: `${sheetText(name)} can ${what} ${which} in ${sheetText(v.name)} (${sheetText(v.host)}) for a year, or until you end it here. Whoever holds the key can do the same, and what it reads goes to them.`, act: "Make the key" });
          let made: GivenKey;
          try { made = await deps.giveKey(vault, { name, can, types: only }); } catch (e) { throw failed(e); }
          // the secret goes to the person on the app's own sheet, never into the applet's frame; the call answers now, while
          // the sheet stays up as long as the person needs it (copying a key into an AI takes longer than a call may)
          void deps.reveal?.({ name: made.name, vault: v.name, token: made.token, address: made.address, until: made.until }).catch(() => {});
          return { name: made.name, until: made.until, types: made.types, address: made.address };
        },
      },
      endReach: {
        // a row's id is the hub's name for that key (an app's, a person's: not always a name a key could be given here)
        cap: null, validate: one((p) => (vaultOnly(["id"])(p) && str(p.id, 200) ? p as { vault: string; id: string } : null), "sharing"),
        async run({ vault, id }: { vault: string; id: string }, _s, ctx) {
          const v = held(vault); ctx.charge(1);
          if (!deps.reach || !deps.endReach) throw refuse("this Parachute can't end what reaches a vault");
          let rows: ReachRow[] | null | false;
          try { rows = await deps.reach(vault); } catch (e) { throw failed(e); }
          if (rows === false) throw refuse("this vault's Parachute has no list of who reaches it");
          if (rows === null) throw new ContractError(ERROR_CODES.failed, "managing_ended: managing this vault has ended; ask again to see who reaches it");
          const r = rows.find((x) => x.id === id);
          if (!r) throw refuse("nothing by that name reaches the vault now");
          const who = r.app ? (r.app === "Parachute" ? "Parachute on another device" : r.app) : r.name;
          // a person: the same sheet as ending them from their key's list (`end`), with their key shown
          if (r.member) {
            const short = r.member.key ? ` (key ${r.member.key.slice(0, 8)}…)` : "";
            await askFirst(deps, { title: `End ${sheetText(who)}'s access to ${sheetText(v.name)}?`, body: `${sheetText(who)}${short} can no longer read or change ${sheetText(v.name)} (${sheetText(v.host)}), on any device. What they wrote stays, under their name.`, act: "End" });
            try { await deps.endReach(vault, id); } catch (e) { throw failed(e); }
            return null;
          }
          await askFirst(deps, { title: `End ${sheetText(who)}?`, body: r.self ? `This is Parachute on a device of yours: ending it signs that device out of ${sheetText(v.name)}.` : `${sheetText(who)} can no longer reach ${sheetText(v.name)} (${sheetText(v.host)}): its next request is refused. This can't be undone; you can make a new key.`, act: "End it" });
          try { await deps.endReach(vault, id); } catch (e) { throw failed(e); }
          return null;
        },
      },
      stopManaging: {
        cap: null, validate: one(vaultOnly(), "sharing"),
        run: async ({ vault }: { vault: string }) => { held(vault); deps.stopManaging?.(vault); return null; },
      },
      readOnly: {
        cap: null, validate: one(vaultOnly(), "sharing"),
        async run({ vault }: { vault: string }, _s, ctx) {
          const v = held(vault); ctx.charge(1);
          await askFirst(deps, { title: `Let Parachute only read ${sheetText(v.name)}?`, body: `${sheetText(v.name)} (${sheetText(v.host)}): a change there, yours or an applet's, asks you again on your Parachute.`, act: "Read only" });
          await deps.readOnly(vault);
          return null;
        },
      },
      people: {
        cap: null, validate: one(vaultOnly(), "sharing"),
        async run({ vault }: { vault: string }, _s, ctx) {
          held(vault); ctx.charge(1);
          if (!deps.people) return { people: null, invites: null, why: "no_key" };
          try { return await deps.people(vault); } catch (e) { throw failed(e); }
        },
      },
      invite: {
        cap: null,
        validate: one((p) => (vaultOnly(["name", "from", "email", "can"])(p) && personName(p.name)
          && (p.from === undefined || p.from === null || personName(p.from))
          && (p.email === undefined || (typeof p.email === "string" && EMAIL.test(p.email.trim()) && p.email.length <= 254))
          && (p.can === undefined || p.can === "read" || p.can === "write")
          ? p as { vault: string; name: string; from?: string | null; email?: string; can?: "read" | "write" } : null), "sharing"),
        async run({ vault, name, from, email, can }: { vault: string; name: string; from?: string | null; email?: string; can?: "read" | "write" }, _s, ctx) {
          const v = held(vault); ctx.charge(2);
          if (!deps.invite) throw refuse("inviting people needs your key: use Parachute on your phone or Mac");
          const signed = from?.trim() ? ` It says it is from ${sheetText(from.trim())}.` : "";
          // letting someone in is the person's own act, on the app's own sheet: an applet never does it unasked
          if (email !== undefined) {
            const what = can === "read" ? "read everything" : "read and change everything";
            await askFirst(deps, { title: `Invite ${sheetText(name)} to ${sheetText(v.name)}?`,
              body: `Parachute mails ${sheetText(email.trim())} an invite. Only someone who can read that inbox gets in: they type a code we mail them. They can ${what} in ${sheetText(v.name)}, for 7 days to accept, and you can end it any time.${signed}`, act: "Send" });
            try { return await deps.invite(vault, name.trim(), from?.trim() || null, { email: email.trim(), can: can ?? "write" }); } catch (e) { throw failed(e); }
          }
          await askFirst(deps, { title: `Invite ${sheetText(name)} to ${sheetText(v.name)}?`,
            body: `You get a link to send ${sheetText(name)}. Whoever opens it with their own key can read and change everything in ${sheetText(v.name)} (${sheetText(v.host)}). It works once, for 7 days, and you can end it any time.${signed}`, act: "Make the link" });
          try { return await deps.invite(vault, name.trim(), from?.trim() || null); } catch (e) { throw failed(e); }
        },
      },
      leave: {
        cap: null, validate: one(vaultOnly(), "sharing"),
        async run({ vault }: { vault: string }, _s, ctx) {
          const v = held(vault); ctx.charge(2);
          if (!deps.leave || !v.cloud) throw refuse("leaving is for a vault someone shared with you on Parachute Cloud");
          await askFirst(deps, { title: `Leave ${sheetText(v.name)}?`, body: `You can no longer read or change ${sheetText(v.name)} (${sheetText(v.host)}), on any device. What you wrote stays there, under your name. To come back, its owner invites you again.`, act: "Leave" });
          try { return { left: await deps.leave(vault) }; } catch (e) { throw failed(e); }
        },
      },
      copy: {
        cap: null, validate: one(vaultOnly(), "sharing"),
        async run({ vault }: { vault: string }, _s, ctx) {
          const v = held(vault); ctx.charge(2);
          if (!deps.copy) throw refuse("this Parachute can't save a copy here");
          // everything the person can read there, into their downloads: theirs to say, on the app's own sheet
          await askFirst(deps, { title: `Save a copy of ${sheetText(v.name)}?`, body: `Everything you can read in ${sheetText(v.name)} (${sheetText(v.host)}), as Markdown files in one .tar, into your downloads.`, act: "Save" });
          try { await deps.copy(vault); return null; } catch (e) { throw failed(e); }
        },
      },
      takeBack: {
        cap: null, validate: one((p) => (vaultOnly(["id"])(p) && typeof p.id === "string" && /^(?:[0-9a-f]{64}|[A-Za-z0-9_-]{16})$/.test(p.id) ? p as { vault: string; id: string } : null), "sharing"),
        async run({ vault, id }: { vault: string; id: string }, _s, ctx) {
          held(vault); ctx.charge(1);
          if (!deps.takeBack) throw refuse("this needs your key");
          try { return { takenBack: await deps.takeBack(vault, id) }; } catch (e) { throw failed(e); }
        },
      },
      end: {
        cap: null, validate: one((p) => (vaultOnly(["key", "name"])(p) && typeof p.key === "string" && (/^[0-9a-f]{64}$/.test(p.key) || UUID.test(p.key)) && (p.name === undefined || typeof p.name === "string") ? p as { vault: string; key: string; name?: string } : null), "sharing"),
        async run({ vault, key }: { vault: string; key: string }, _s, ctx) {
          const v = held(vault); ctx.charge(2);
          if (!deps.end || !deps.people) throw refuse("this needs your key");
          // the sheet names the person as the hub has them, never as the applet says, and always shows the key
          const listed = await deps.people(vault).catch((e: unknown) => { throw failed(e); });
          const person = listed.people?.find((x) => x.key === key);
          if (!person) throw refuse("no one with that key is in this vault");
          const short = `${key.slice(0, 8)}…`;
          const who = person.name ? sheetText(person.name) : `The key ${short}`;
          // on Cloud a person is their address (T-476); on a box, their key
          const known = person.email ? sheetText(person.email) : `key ${short}`;
          await askFirst(deps, { title: `End ${who}'s access to ${sheetText(v.name)}?`, body: `${who} (${known}) can no longer read or change ${sheetText(v.name)} (${sheetText(v.host)}), on any device. What they wrote stays, under their name.`, act: "End" });
          try { return { ended: await deps.end(vault, key) }; } catch (e) { throw failed(e); }
        },
      },
    },
  };
}
