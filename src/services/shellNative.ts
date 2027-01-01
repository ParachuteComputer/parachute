// The native side in the app on a device: Tauri commands (src-tauri/src/services.rs).
import type { Native } from "./native";

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

/** A grant's subject joins vault and note with a NUL (applet/grants.ts subjectOf); the native side takes plain text. */
export const plainSubject = (subject: string) => subject.replace(/\u0000/g, " | ");

export const shellNative: Native = {
  open: (session, applet, services, hubs) => invoke("svc_open", { session, applet: { ...applet, subject: plainSubject(applet.subject) }, services, hubs }),
  close: (session) => invoke("svc_close", { session }),
  relayAuth: (session, service, challenge) => invoke("svc_relay_auth", { session, service, challenge }),
  signEvent: (session, service, template) => invoke("svc_sign_event", { session, service, template }),
  http: (session, service, req, passcode, pressed) => invoke("svc_http", { session, service, req, passcode: passcode ?? null, pressed: pressed === true }),
  upload: (session, service, body, type, fit) => invoke("svc_upload", { session, service, body, type, fit: fit ?? false }),
  cleanImage: (body) => invoke("svc_clean_image", { body }),
  media: (session, service, sha256, ext) => invoke("svc_media", { session, service, sha256, ext }),
  privateOpen: (session, service, event) => invoke("svc_private_open", { session, service, event }),
  privateSave: (session, service, d, text) => invoke("svc_private_save", { session, service, d, text }),
  tokenSet: (subject, service, token) => invoke("svc_token_set", { subject: plainSubject(subject), service, token }),
  tokenHas: (subject, service) => invoke("svc_token_has", { subject: plainSubject(subject), service }),
  tokensProblem: () => invoke("svc_tokens_problem"),
  tokensClearBackups: () => invoke("svc_tokens_clear_backups"),
  oauthBegin: (press, subject, service, hubs) => invoke("svc_oauth_begin", { press, subject: plainSubject(subject), service, hubs }),
  oauthFinish: (url) => invoke("svc_oauth_finish", { url }),
  oauthStop: (press) => invoke("svc_oauth_stop", { press }),
  oauthStatus: (subject, service) => invoke("svc_oauth_status", { subject: plainSubject(subject), service }),
  oauthRevoke: (subject, service) => invoke("svc_oauth_revoke", { subject: plainSubject(subject), service }),
  oauthForget: (subject, keep) => invoke("svc_oauth_forget", { subject: plainSubject(subject), keep }),
  log: (subject) => invoke("svc_log", { subject: plainSubject(subject) }),
  cardView: (session, service, event) => invoke("svc_card_view", { session, service, event }),
  cardTrust: (session, service, event, name, passcode) => invoke("svc_card_trust", { session, service, event, name, passcode: passcode ?? null }),
  cardAnswer: (session, service, event, decision, rids, passcode, pressed) => invoke("svc_card_answer", { session, service, event, decision, rids, passcode: passcode ?? null, pressed: pressed === true }),
  cardQueue: (session, service, events) => invoke("svc_card_queue", { session, service, events }),
  cardAnswerAll: (session, service, cards, passcode, pressed) => invoke("svc_card_answer_all", { session, service, cards, passcode, pressed }),
  cardSummary: (session, service, event, decision, rids) => invoke("svc_card_summary", { session, service, event, decision, rids }),
  cardSent: (session, service, card, rid) => invoke("svc_card_sent", { session, service, card, rid }),
  secretView: (session, service, event) => invoke("svc_secret_view", { session, service, event }),
  secretSend: (session, service, event, value) => invoke("svc_secret_send", { session, service, event, value }),
  secretForget: (session, service, event) => invoke("svc_secret_forget", { session, service, event }),
  keyring: () => invoke("keyring_status"),
  approvalSign: (content, d, name, passcode) => invoke("approval_sign", { content, d, name, passcode }),
  passcodeSet: (old, next) => invoke("passcode_set", { old, new: next }),
  pinConfirmWith: (confirm, passcode) => invoke("pin_confirm_with", { with: confirm, passcode }),
  pinReset: (recovery, next) => invoke("pin_reset", { recovery, new: next }),
  levelsStatus: () => invoke("levels_status"),
  levelsRaise: (asked) => invoke("levels_raise", { asked }),
  levelsLower: (content, d, passcode) => invoke("levels_lower", { content, d, passcode }),
  levelsAdopt: (event) => invoke("levels_adopt", { event }),
  idleTouch: () => invoke("idle_touch"),
  idleUnlock: (passcode) => invoke("idle_unlock", { passcode: passcode ?? null }),
  idleLockNow: () => invoke("idle_lock_now"),
  sharingTool: (hub, tool, args) => invoke("hub_sharing_tool", { hub, tool, args }),
  acceptInvite: (hub, code) => invoke("hub_accept_invite", { hub, code }),
};
