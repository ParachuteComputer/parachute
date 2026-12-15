// The person's main vault, the same on each of their devices (T-476, several vaults: DESIGN §2). Chosen in Settings, it
// is signed with their key and kept in every vault of theirs (approvalStore.ts signMain); a device that checks
// approvals follows the newest signed choice it finds in any vault of theirs it holds (followMain), when the app opens,
// when its vaults change and when it comes back into view. A device without the person's key keeps its own choice,
// as before. The door is told at each (vault/words.ts tellMain, through setHome).
import { homeVault, setHome } from "../shell/frameSource";
import { floorOf, MAIN_SUBJECT, signedMain, signMain, signsHere } from "../applet/approvalStore";
import { listVaults, originOf, type VaultRecord } from "./store";
import { isMine } from "./whose";
import { registerVaultForgetter } from "./forget";

/** A choice made on this device that isn't signed (the unlock cancelled, no vault took it): the signed choice it set
 *  aside, by number, so following never undoes it; a newer signed choice (made on another device since) still wins. */
const LOCAL_KEY = "parachute.main.local.v1";
const localOver = (): number | null => { try { const v = JSON.parse(localStorage.getItem(LOCAL_KEY) ?? "null") as { over?: unknown } | null; return typeof v?.over === "number" ? v.over : null; } catch { return null; } };
let signing = 0;

/** The person chose `rec` as their main vault: here at once, then signed for their other devices where this one holds
 *  the key. Resolves to a line to show when the other devices won't follow (null: they will, or there are none to). */
export async function chooseMain(rec: VaultRecord): Promise<string | null> {
  signing++;
  try {
    setHome(rec.key);
    // the newest signed choice seen so far (its number): one this choice sets aside unless it is signed
    // (or now, whichever is later: a choice signed elsewhere before this one never overrides it)
    const seen = floorOf(MAIN_SUBJECT);
    const over = Math.max(seen ?? 0, Math.floor(Date.now() / 1000));
    const keepHere = (said: string) => { try { localStorage.setItem(LOCAL_KEY, JSON.stringify({ over })); } catch { /* this session */ } return said; };
    if (!(await signsHere().catch(() => false))) return seen !== null ? keepHere("Chosen on this device only: your key is on another device.") : null;
    try {
      const n = await signMain(rec);
      if (!n) return keepHere("Chosen on this device. Your other devices follow once Parachute can save this in one of your vaults.");
      try { localStorage.removeItem(LOCAL_KEY); } catch { /* none kept */ }
      return null;
    } catch (e) {
      return keepHere(`Chosen on this device only: ${e instanceof Error ? e.message : String(e)}`);
    }
  } finally { signing--; }
}

let following: Promise<void> | null = null;
/** Follow the newest signed choice of main vault: a vault of the person's own this device holds becomes main here.
 *  Never while a choice is being made here, nor back to a choice this device's own unsigned one set aside. */
export function followMain(): Promise<void> {
  if (signing > 0) return Promise.resolve();
  return following ??= (async () => {
    const got = await signedMain().catch(() => null);
    if (!got || signing > 0) return;
    const over = localOver();
    if (over !== null && got.n <= over) return;
    if (over !== null) { try { localStorage.removeItem(LOCAL_KEY); } catch { /* none kept */ } }
    const rec = listVaults().find((v) => originOf(v.issuer) === got.ref.hub && v.vault === got.ref.vault && isMine(v));
    if (rec && homeVault()?.key !== rec.key) setHome(rec.key);
  })().finally(() => { following = null; });
}

registerVaultForgetter("main-choice", (scope) => {
  if ((scope.wasHome || scope.isLastVaultOnDevice) && typeof localStorage !== "undefined") {
    localStorage.removeItem(LOCAL_KEY);
  }
});
