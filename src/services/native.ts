// The native side of the broker (src-tauri/src/services.rs): every use of the key, and every signed request, happens
// there. The web side registers an allowed applet's services for its session, then names only the session and a
// service. Rust checks each call against that registration again (docs/design/SERVICES.md). Bytes cross as base64.
//
// In a web build made for the end-to-end tests (VITE_E2E_SIGNER=1) the same calls are answered in JavaScript with a key
// the test gives (e2eNative.ts); that file is not in any other build.
import type { Service, Template } from "../applet/services";

export type SignedEvent = { id: string; pubkey: string; created_at: number; kind: number; tags: string[][]; content: string; sig: string };
export type HttpReq = { method: string; path: string; headers: Record<string, string>; body?: string /* base64 */ };
export type { LevelsStatus } from "../shell/levelRules";
import type { Asked, Levels, LevelsStatus } from "../shell/levelRules";
export type HttpRes = { status: number; headers: Record<string, string>; body: string /* base64 */; graced?: boolean };
/** `at`: unix seconds. Oldest first. */
export type LogLine = { at: number; applet: string; service: string; what: string; id?: string; count?: number };
/** How a native call fails: `code` (no_key, no_session, not_granted, out_of_scope, bad_service, bad_event, no_token, needs_sign_in,
 *  too_large, unreachable, failed, unsendable, storage, refused, hub_known, hub_listed, hub_probe, hub_unsure, hub_path) and words. */
export type NativeError = { code: string; message: string };

/** One request on Uni's card, as Rust checked it (docs/design/KEYRING.md). Never the data key. */
export type CardRow = {
  rid: string; action: string; credential: string; class: "routine" | "powerful"; scope: string; ttl_s: number; uses: number;
  payload: unknown; request_digest: string; expires: number; answer: { decision: "approve" | "deny"; at: number; until: number | null; sent: boolean } | null;
  always_unlock: boolean; asked: number; reach: string | null; read_key: string | null;
};
/** A card: its rows when every check passed, else the one line why and nothing to tap. */
export type CardView = { kind: "single" | "morning" | null; event_id: string; refused: string | null; rows: CardRow[];
  /** The author (hex), when the grant names it for approvals and only this device's trust is missing: the card may offer it. */
  trust?: string };
/** What an answer hands back to the shell: the wraps to publish (never to the frame), and whether a grace let it through. */
export type Answered = { wraps: { rid: string; wrap: SignedEvent }[]; graced: boolean; summary: string };
/** One open card of an applet's queue, as Rust reads it (cards.rs `Queued`). `routine`: no row always asks a fresh unlock. */
export type Queued = { card: string; rids: string[]; title: string; reason: string; routine: boolean };
/** How "Approve all" went, card by card (cards.rs `AnsweredAll`). */
export type AnsweredAll = { cards: { card: string; wraps: { rid: string; wrap: SignedEvent }[]; failed?: string }[]; graced: boolean; summary: string };
/** A secret request, for the shell's sheet: who asks (the trusted list's name), and Uni's words for it. */
export type SecretView = { requester: string; rid: string; name: string; label: string; purpose: string; store: string; keep_days: number; expires: number };
export type Approver = { name: string; pubkey: string };
export type KeyringStatus = { everyday: string; approval: string; same: boolean; seal_pub: string; approvers: Approver[] };

export interface Native {
  /** Register an allowed applet's services for a frame's session. `hubs`: the Parachute hub origins the web side knows
   *  (the person's list, and the hubs of the vaults on this device). Resolves who signs: `null` when the device has no
   *  key and the applet's services are all `none` and `token` http ones (they need none). */
  open(session: string, applet: { name: string; subject: string }, services: Service[], hubs: string[]): Promise<{ pubkey: string | null }>;
  close(session: string): Promise<void>;
  /** NIP-42: kind 22242 for the session's declared relay and this challenge. */
  relayAuth(session: string, service: string, challenge: string): Promise<SignedEvent>;
  signEvent(session: string, service: string, template: Template): Promise<SignedEvent>;
  /** `passcode`: the Parachute PIN typed on the shell's own sheet, when it is what confirms here (Confirm with the PIN)
   *  and the op's level confirms; refused with code `passcode` until it is given. */
  http(session: string, service: string, req: HttpReq, passcode?: string | null, pressed?: boolean): Promise<HttpRes>;
  /** The bytes as given (base64). `fit`: the applet asked to fit the server (ask it first, BUD-06; shrink a picture only
   *  when it says too large). */
  upload(session: string, service: string, body: string, type: string, fit?: boolean): Promise<unknown>;
  /** A picture (base64) without its hidden metadata, upright (media.rs `clean`); anything else as it is. No key used. */
  cleanImage(body: string): Promise<string>;
  media(session: string, service: string, sha256: string, ext: string): Promise<{ type: string; body: string }>;
  privateOpen(session: string, service: string, event: SignedEvent): Promise<string>;
  privateSave(session: string, service: string, d: string, text: string): Promise<SignedEvent>;
  /** Keep (or with null, forget) a token for an applet's `token` service. */
  tokenSet(subject: string, service: Service, token: string | null): Promise<void>;
  tokenHas(subject: string, service: Service): Promise<boolean>;
  /** Notice when `service-tokens.json` was corrupt and copied to `*.corrupt-<ts>` (or refused as a symlink or non-regular file). */
  tokensProblem?(): Promise<string | null>;
  /** Delete `*.corrupt-*` backup files beside `service-tokens.json` without touching the live file. */
  tokensClearBackups?(): Promise<void>;
  /** An `oauth2` service's sign-in (oauth.ts, src-tauri/src/oauth2.rs). Begin opens the server's page in the system
   *  browser and answers with the sign-in's `state`; `press`: a name for this attempt, to stop it by; `hubs`: this
   *  device's Parachute hubs, never signed in to. */
  oauthBegin(press: string, subject: string, service: Service, hubs: string[]): Promise<string>;
  /** The return link, checked and used once. */
  oauthFinish(url: string): Promise<{ state: string | null; ok: boolean; code: string | null; message: string | null }>;
  /** The person stopped this attempt: no page opens, and what comes back is no longer taken. */
  oauthStop(press: string): Promise<void>;
  /** Signed in for this service as declared; with null, for any this applet ever declared. */
  oauthStatus(subject: string, service: Service | null): Promise<boolean>;
  /** Sign out: deleted here first. `remote`: whether `host` confirmed it ended there too. */
  oauthRevoke(subject: string, service: Service): Promise<{ held: boolean; remote: boolean; host: string }>;
  /** Sign an applet out of every server, but for the services in `keep`. Answers with the hosts that didn't confirm. */
  oauthForget(subject: string, keep: Service[]): Promise<string[]>;
  log(subject: string): Promise<LogLine[]>;
  /** Uni's card in this event, checked (author on the grant's list and the device's, the box opens, digests, replay). */
  cardView(session: string, service: string, event: SignedEvent): Promise<CardView>;
  /** Trust the card's author for approvals on this device: only a key the grant names, under the name the person gave
   *  on the shell's sheet, behind the device unlock. */
  cardTrust(session: string, service: string, event: SignedEvent, name: string, passcode?: string | null): Promise<void>;
  /** Answer rows of a card: the device unlock first (native), the answers kept, the wraps handed back to publish. */
  cardAnswer(session: string, service: string, event: SignedEvent, decision: "approve" | "deny", rids: string[], passcode?: string | null, pressed?: boolean): Promise<Answered>;
  /** Which of these cards (the ones the applet handed the shell this session) are still open to approve, as Rust reads
   *  them now: open rows, the unlock prompt's words, routine or not. Read only (cards.rs `svc_card_queue`). */
  cardQueue(session: string, service: string, events: SignedEvent[]): Promise<Queued[]>;
  /** "Approve all": routine cards only, every one checked and the batch refused whole if one can't go, then this
   *  device's level once (cards.rs `svc_card_answer_all`). `pressed`: the person pressed it on the shell's sheet. */
  cardAnswerAll(session: string, service: string, cards: { event: SignedEvent; rids: string[] }[], passcode: string | null, pressed: boolean): Promise<AnsweredAll>;
  /** What answering those rows would do, in Rust's words from the checked card (the unlock prompt's own): read only,
   *  for the shell's sheet before a second answer inside one tap's few seconds. Refused as an answer would be. */
  cardSummary(session: string, service: string, event: SignedEvent, decision: "approve" | "deny", rids: string[]): Promise<{ title: string; reason: string }>;
  /** The relay took this row's wrap. */
  cardSent(session: string, service: string, card: string, rid: string): Promise<void>;
  secretView(session: string, service: string, event: SignedEvent): Promise<SecretView>;
  /** Seal what the person typed on the shell's sheet: the wrap to publish. */
  secretSend(session: string, service: string, event: SignedEvent, value: string): Promise<SignedEvent>;
  secretForget(session: string, service: string, event: SignedEvent): Promise<SignedEvent>;
  keyring(): Promise<KeyringStatus>;
  /** Sign an approval of an applet's exact code (applet/approvals.ts) with the person's key: what confirms here, always
   *  (the device unlock, or with Confirm with the PIN, the PIN alone). `d`: hub|vault|record; `name`: the applet's, for the prompt. */
  approvalSign(content: string, d: string, name: string, passcode: string | null): Promise<SignedEvent>;
  /** Set, change or remove this device's Parachute PIN (whether it keeps one: `levelsStatus`): a new one is 6 to 32
   *  digits; changing or removing one asks it (src-tauri/src/pin.rs). */
  passcodeSet(old: string | null, next: string | null): Promise<void>;
  /** What confirms an action on this device: its unlock, or the Parachute PIN alone. Asks what confirms now. */
  pinConfirmWith(confirm: "unlock" | "pin", passcode: string | null): Promise<void>;
  /** Forgot the PIN: a new one, with this device's recovery key (never the device unlock). */
  pinReset(recovery: string, next: string): Promise<void>;
  /** This device's security levels and the idle lock (src-tauri/src/levels.rs; docs/design/APP-RECORD.md). */
  levelsStatus(): Promise<LevelsStatus>;
  /** Raise to what a record (or the person) asks, where that is stricter. Never lowers; asks nothing. */
  levelsRaise(asked: Asked): Promise<Levels>;
  /** Lower (or set) them: the person's approval of exactly these levels, signed here after what confirms here (the
   *  device unlock, or the Parachute PIN alone). The signed approval, for the home vault. */
  levelsLower(content: string, d: string, passcode: string | null): Promise<SignedEvent>;
  /** Take another device's signed lowering: only one signed with this device's key, newer than its last change. */
  levelsAdopt(event: SignedEvent): Promise<Levels>;
  /** A real touch (the shell's own input, or an applet's call during the person's activation). */
  idleTouch(): Promise<LevelsStatus>;
  /** Open Parachute after the idle lock: the device unlock, or with Confirm with the PIN, the PIN. */
  idleUnlock(passcode?: string | null): Promise<LevelsStatus>;
  /** Lock Parachute now (Settings → Security): the idle lock's cover at once. Refused with Confirm with the PIN and no
   *  PIN kept here. */
  idleLockNow(): Promise<LevelsStatus>;
  /** Sharing a vault with a friend (docs/design/SHARING.md): one of the hub's four sharing tools at its account MCP (and its create-vault, for New vault),
   *  signed by the key (NIP-98); the body is built from checked fields on the native side. The tool's answer; a
   *  refusal rejects with a NativeError (`not_owner`, `unknown_key`, `no_key`, ...). */
  sharingTool?(hub: string, tool: SharingTool, args: Record<string, string>): Promise<unknown>;
  /** Accept an invite on `hub` with the key (NIP-98): what it lets you into; `no_invite` when it isn't open. */
  acceptInvite?(hub: string, code: string): Promise<InviteView>;
}
export type SharingTool = "list-access" | "invite-to-vault" | "take-back-invite" | "revoke-access" | "create-vault";
/** An invite, as the hub reads it to whoever holds it (core api-share-invites.ts). */
export type InviteView = { vault: string; from: string | null; name: string; can: string; expires_at: string;
  /** Parachute Cloud's invite (T-476): the address it was sent to, which Join mails a code to */
  join?: "email"; email?: string };

import { inShell } from "../vault/oauth";
import { shellNative } from "./shellNative";

const TOKENS_DISMISSED_KEY = "parachute.tokens-problem-dismissed.v1";
export const isTokensBackupNotice = (msg: string) => msg.includes(".corrupt-");
export function isTokensNoticeDismissed(msg: string): boolean {
  if (!isTokensBackupNotice(msg)) return false;
  try { return localStorage.getItem(TOKENS_DISMISSED_KEY) === msg; } catch { return false; }
}
export function dismissTokensNotice(msg: string) {
  if (!isTokensBackupNotice(msg)) return;
  try { localStorage.setItem(TOKENS_DISMISSED_KEY, msg); } catch { /* session only */ }
}
export function clearDismissedTokensNotice() {
  try { localStorage.removeItem(TOKENS_DISMISSED_KEY); } catch { /* storage off */ }
}

let e2e: Native | null | undefined;
let e2eFor: string | null | undefined;
/** The native side here: the app's on a device; in a test build, the test signer when the test gave a key; else none
 *  (a browser has no key: services that sign need the app). */
export async function nativeNow(): Promise<Native | null> {
  if (inShell()) return shellNative;
  if (import.meta.env.VITE_E2E_SIGNER === "1") {
    // the test's key on the page, or the key its stand-in key store holds now (e2eKeys.ts: made, pasted or removed
    // during the test), whose signer changes with it
    const w = window as unknown as { __parachuteE2EKey?: string; __parachuteE2EKeyStore?: boolean };
    const key = w.__parachuteE2EKeyStore === true ? (await import("./e2eKeys")).storedKey() : w.__parachuteE2EKey;
    if (e2e !== undefined && e2eFor === key) return e2e;
    e2eFor = key;
    if (typeof key !== "string" || !/^[0-9a-f]{64}$/.test(key)) return (e2e = null);
    const { e2eNative } = await import("./e2eNative");
    return (e2e = e2eNative(key));
  }
  return null;
}
