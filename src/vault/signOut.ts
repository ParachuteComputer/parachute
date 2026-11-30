// Signing out of one vault on this device (Settings), and leaving one shared with you (Sharing, T-476): what the vault
// leaves here goes with it, one routine for both.
import { removeVault, type VaultRecord } from "./store";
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

/** Signing out of a vault ends what its applets were allowed on this device too, and the embeds on its pages or from it;
 *  what those applets saved here (drafts) goes with them. */
const revokeVaultGrants = (key: string) => { const g = deviceGrants(); for (const s of g.subjects()) if (grantInVault(s, subjectOf(key, ""), key)) { g.revoke(s); if (!isEmbedSubject(s)) forgetSaved(s); } };

/** What a vault leaves on this device, gone with it: its client, its applets' grants and the embeds from it, its
 *  "Always" choices, its frame, its home applet, its settings and theme. */
export const forgetVault = (key: string) => { dropClient(key); forgetApplets(key); revokeVaultGrants(key); clearDefaults(key); forgetVaultFrame(key); forgetVaultStart(key); forgetVaultSettings(key); forgetVaultTheme(key); };

/** Sign out of one vault: off this device, and its sign-in ended at the hub. */
export function signOutVault(v: VaultRecord) {
  forgetOwnWrite(v);
  removeVault(v.key);
  forgetVault(v.key);
  void revoke(v);
}
