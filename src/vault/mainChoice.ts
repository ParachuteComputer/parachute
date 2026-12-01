// The person's main vault, the same on each of their devices (T-476, several vaults: DESIGN §2). Chosen in Settings, it
// is signed with their key and kept in every vault of theirs (approvalStore.ts signMain); a device that checks
// approvals follows the newest signed choice it finds in any vault of theirs it holds (followMain), when the app opens,
// when its vaults change and when it comes back into view. A device without the key or an anchor keeps its own choice,
// as before. The door is told at each (vault/words.ts tellMain, through setHome).
import { homeVault, setHome } from "../shell/frameSource";
import { signedMain, signMain, signsHere } from "../applet/approvalStore";
import { listVaults, originOf, type VaultRecord } from "./store";
import { isMine } from "./whose";

/** The person chose `rec` as their main vault: here at once, then signed for their other devices where this one holds
 *  the key. Resolves to a line to show when the other devices won't follow (null: they will, or there are none to). */
export async function chooseMain(rec: VaultRecord): Promise<string | null> {
  setHome(rec.key);
  if (!(await signsHere().catch(() => false))) return null;
  try {
    const n = await signMain(rec);
    return n ? null : "Chosen on this device. Your other devices follow once one of your vaults takes the change.";
  } catch (e) {
    return `Chosen on this device only: ${e instanceof Error ? e.message : String(e)}`;
  }
}

let following: Promise<void> | null = null;
/** Follow the newest signed choice of main vault: a vault of the person's own this device holds becomes main here. */
export function followMain(): Promise<void> {
  return following ??= (async () => {
    const ref = await signedMain().catch(() => null);
    if (!ref) return;
    const rec = listVaults().find((v) => originOf(v.issuer) === ref.hub && v.vault === ref.vault && isMine(v));
    if (rec && homeVault()?.key !== rec.key) setHome(rec.key);
  })().finally(() => { following = null; });
}
