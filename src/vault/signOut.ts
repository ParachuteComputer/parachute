// Signing out of one vault on this device (Settings), and leaving one shared with you (Sharing, T-476): what the vault
// leaves here goes with it, one routine for both.
import { listVaults, removeVault, type VaultRecord } from "./store";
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
import { deviceSaved, forgetSaved } from "../shell/saved";
import { OFFICIAL_NAMES, RETIRED } from "../applet/parachuteSource";
import { appletsNow } from "../applet/useApplets";
import { discardVault } from "./outbox";
import { wipeVaultKept } from "./kept/lifecycle";

/** Signing out of a vault ends what its applets were allowed on this device too, and the embeds on its pages or from it;
 *  what those applets saved here (drafts) goes with them. */
const revokeVaultGrants = (key: string) => { const g = deviceGrants(); for (const s of g.subjects()) if (grantInVault(s, subjectOf(key, ""), key)) { g.revoke(s); if (!isEmbedSubject(s)) forgetSaved(s); } };

/** Parachute's own applets run with no card, so no grant names what they saved (T-679 0.5): each one's (and each
 *  retired one's, and a Make it mine copy's still as shipped) in this vault goes too, and what Vault, running in another
 *  vault, kept of this one (where it was, its puts). Never the long recordings: the device keeps them (shell/recorder)
 *  until the person removes them, whatever vault is signed out of. */
function forgetOwnSaved(key: string) {
  const known = appletsNow(key);
  const copies = known?.state === "ok" ? known.found.entries.filter((e) => e.shipped).map((e) => e.noteId) : [];
  for (const id of [...[...OFFICIAL_NAMES, ...Object.keys(RETIRED)].map((n) => `parachute:${n}`), ...copies]) forgetSaved(subjectOf(key, id));
  const saved = deviceSaved();
  for (const v of listVaults()) {
    if (v.key === key) continue;
    const s = subjectOf(v.key, "parachute:vault");
    void saved.read(s).then((all) => {
      const at = all.at as { vault?: unknown } | null | undefined;
      const drop: Record<string, null> = { ...(Object.hasOwn(all, `puts:${key}`) ? { [`puts:${key}`]: null } : {}), ...(at && typeof at === "object" && at.vault === key ? { at: null } : {}) };
      return Object.keys(drop).length ? saved.put(s, drop) : undefined;
    }).catch(() => {});
  }
}

/** Clear durable NoteEdit drafts kept in localStorage for one vault when signing out. */
function forgetEditorDrafts(key: string) {
  try {
    const prefix = `parachute.editor-draft.v1:${key}:`;
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && k.startsWith(prefix)) localStorage.removeItem(k);
    }
  } catch { /* no storage */ }
}

/** What a vault leaves on this device, gone with it: its client, its applets' grants and the embeds from it, what its
 *  applets and Parachute's own saved for it, its "Always" choices, its frame, its home applet, its settings and theme. */
export const forgetVault = (key: string) => { void wipeVaultKept(key).catch(() => {}); forgetOwnSaved(key); forgetEditorDrafts(key); dropClient(key); forgetApplets(key); revokeVaultGrants(key); clearDefaults(key); forgetVaultFrame(key); forgetVaultStart(key); forgetVaultSettings(key); forgetVaultTheme(key); };

/** Sign out of one vault: off this device, and its sign-in ended at the hub. What waited on this device to go there goes
 *  too (vault/outbox): the person was asked first when any of it was unsent (shell/Outbox.tsx useSignOutGuard). A
 *  sign-in the hub refused is not a sign-out: nothing of the outbox goes then, and it is sent once they sign in again. */
export function signOutVault(v: VaultRecord) {
  void discardVault(v.key);
  forgetOwnWrite(v);
  removeVault(v.key);
  forgetVault(v.key);
  void revoke(v);
}
