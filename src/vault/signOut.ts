// Signing out of one vault on this device (Settings), and leaving one shared with you (Sharing, T-476): what the vault
// leaves here goes with it, one routine for both.
import { removeVault, type VaultRecord } from "./store";
import { forgetDrafts } from "./drafts";
import { dropClient } from "./client";
import { revoke } from "./oauth";
import { forgetOwnWrite } from "./reach";
import { forgetVaultFrame } from "../shell/frameSource";
import { clearDefaults } from "../open/defaults";
import { forgetVaultStart } from "../shell/start";
import { forgetVaultSettings } from "../shell/homeSettings";
import { forgetVaultTheme } from "../theme/store";
import { forgetApplets } from "../applet/useApplets";
import { deviceGrants, subjectOf } from "../applet/grants";
import { grantInVault, isEmbedSubject } from "../applet/embeds";
import { forgetSaved } from "../shell/saved";
import { OFFICIAL_NAMES, RETIRED } from "../applet/parachuteSource";
import { appletsNow } from "../applet/useApplets";
import { discardVault } from "./outbox";
import { wipeVaultKept } from "./kept/lifecycle";
import { forgetVaultMedia } from "./mediaCache";
import { closeMediaViewerForVault } from "../shell/mediaViewerState";
import { shellAudio } from "../shell/audioPlayer";

/** Signing out of a vault ends what its applets were allowed on this device too, and the embeds on its pages or from it;
 *  what those applets saved here (drafts) goes with them. */
const revokeVaultGrants = (key: string) => { const g = deviceGrants(); for (const s of g.subjects()) if (grantInVault(s, subjectOf(key, ""), key)) { g.revoke(s); if (!isEmbedSubject(s)) forgetSaved(s); } };

/** Parachute's own applets run with no card, so no grant names what they saved (T-679 0.5): each one's (and each
 *  retired one's, and a Make it mine copy's still as shipped) in this vault goes too (Capture's draft with it), and
 *  every draft of this vault kept anywhere else on this device (vault/drafts.ts: the editor's, and what Vault, running
 *  in another vault, kept of this one). Never the long recordings: the device keeps them (shell/recorder) until the
 *  person removes them, whatever vault is signed out of. */
function forgetOwnSaved(key: string) {
  const known = appletsNow(key);
  const copies = known?.state === "ok" ? known.found.entries.filter((e) => e.shipped).map((e) => e.noteId) : [];
  for (const id of [...[...OFFICIAL_NAMES, ...Object.keys(RETIRED)].map((n) => `parachute:${n}`), ...copies]) forgetSaved(subjectOf(key, id));
  void forgetDrafts(key);
}

/** What a vault leaves on this device, gone with it: its client, its applets' grants and the embeds from it, what its
 *  applets and Parachute's own saved for it (its drafts, wherever kept), its "Always" choices, its frame, its home
 *  applet, its settings and theme. */
export const forgetVault = (key: string) => { closeMediaViewerForVault(key); shellAudio.stopForVault(key); forgetVaultMedia(key); void wipeVaultKept(key).catch(() => {}); forgetOwnSaved(key); dropClient(key); forgetApplets(key); revokeVaultGrants(key); clearDefaults(key); forgetVaultFrame(key); forgetVaultStart(key); forgetVaultSettings(key); forgetVaultTheme(key); };

/** Sign out of one vault: off this device, and its sign-in ended at the hub. What waited on this device to go there goes
 *  too (vault/outbox), and its unsaved drafts (vault/drafts.ts): the person was asked first when any of either was there
 *  (shell/Outbox.tsx useSignOutGuard). A sign-in the hub refused is not a sign-out: nothing of the outbox goes then, and
 *  it is sent once they sign in again. */
export function signOutVault(v: VaultRecord) {
  void discardVault(v.key);
  forgetOwnWrite(v);
  removeVault(v.key);
  forgetVault(v.key);
  void revoke(v);
}
