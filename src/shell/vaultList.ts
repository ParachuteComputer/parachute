// Vault's list of every vault the person reaches (T-476, several vaults; Aaron's call 2, 11-30): the vaults this device
// holds (vaultsDeps.ts heldVaults), and here the ones it doesn't: a vault of theirs the hub listed at sign-in and they
// haven't opened here (vault/newVaults.ts), one someone shared with them on Parachute Cloud, and one on another Parachute
// their AI reaches through Cloud's account door. Listing reads nothing; a tap opens a vault for reading, through the hub's
// own consent, as Settings' "Open" line does.
import type { OtherVault } from "../applet/modules/vaults";
import { refKey } from "../applet/vaultPick";
import { elsewhereOn, frontOf, newVaultsOn, opensAs, sharedOn, startAddVault } from "../vault/newVaults";
import { inShell } from "../vault/oauth";
import { CLOUD } from "../vault/parachute";
import { onCloud } from "../vault/onCloud";
import { askVault } from "../vault/signInFlow";
import { hostOf, listVaults, originOf, runsCloudWorkers } from "../vault/store";

type Other = OtherVault & { open: ((back: string) => Promise<string>) | null };

/** Parachute Cloud's front door for a hub when no sign-in listing recorded one yet. */
export const cloudFrontFor = (hub: string): string => frontOf(hub) ?? (originOf(hub) === originOf(CLOUD) ? "https://my.parachute.computer" : originOf(hub));

/** Where the person says what their AI may do in a vault shared with them (Parachute Cloud's account pages, T-476):
 *  one on the same door, by its name; one on another door, as the account door names it (`<name>@<host>`). */
export const aiPageFor = (front: string, vault: string, elsewhere = false) =>
  `${front}/account/${elsewhere ? "door-share" : "shared-vault"}?vault=${encodeURIComponent(vault)}`;

function others(hidden: ReadonlySet<string>): Other[] {
  const hubs = [...new Set(listVaults().map((v) => originOf(v.issuer)))];
  const held = new Set(listVaults().map((v) => refKey({ hub: originOf(v.issuer), vault: v.vault })));
  const shell = inShell();
  // Parachute Cloud authorizes only its web app for a vault shared with the person: in the installed app, the browser
  const cloudHub = (hub: string) => originOf(hub) === originOf(CLOUD) || listVaults().some((v) => originOf(v.issuer) === hub && (v.door === "cloud" || onCloud(v)));
  const out: Other[] = [];
  const add = (o: Other) => { if (!held.has(o.ref) && !out.some((x) => x.ref === o.ref)) out.push(o); };
  for (const hub of hubs) {
    const front = frontOf(hub);
    for (const vault of newVaultsOn(hub)) {
      const ref = refKey({ hub, vault });
      add({ ref, name: vault, host: hostOf(hub), mine: opensAs(hub, vault).whose === "mine", may: null, hidden: hidden.has(ref), elsewhere: false, page: null,
        open: () => startAddVault(hub, vault) });
    }
    for (const s of sharedOn(hub)) {
      const ref = refKey({ hub, vault: s.name });
      if (shell && cloudHub(hub)) {
        add({ ref, name: s.name, host: hostOf(hub), mine: false, may: s.may, hidden: hidden.has(ref), elsewhere: false, page: cloudFrontFor(hub), browserOnly: true, open: null });
      } else {
        // (on Cloud's workers, a personal door too, the page is on its front, as for a held vault: vaultsDeps heldVaults)
        const at = front ?? (listVaults().some((v) => originOf(v.issuer) === hub && (onCloud(v) || runsCloudWorkers(v.door))) ? cloudFrontFor(hub) : null);
        add({ ref, name: s.name, host: hostOf(hub), mine: false, may: s.may, hidden: hidden.has(ref), elsewhere: false, page: at ? aiPageFor(at, s.name) : null,
          open: (back) => askVault({ issuer: hub, vault: s.name }, "read", "open", back) });
      }
    }
    for (const e of elsewhereOn(hub)) {
      const ref = refKey({ hub: e.door, vault: e.name });
      add({ ref, name: e.name, host: hostOf(e.door), mine: false, may: e.may, hidden: hidden.has(ref), elsewhere: true, page: front ? aiPageFor(front, e.ref, true) : null, open: null });
    }
  }
  return out;
}

/** The vaults the person reaches that this device doesn't hold, as Vault lists them. */
export const otherVaults = (hidden: ReadonlySet<string>): OtherVault[] => others(hidden).map(({ open: _open, ...o }) => o);

/** Open one for reading: resolves to the hub's address to go to. A vault on another Parachute isn't opened in the app. */
export async function openOtherVault(ref: string, back: string): Promise<string> {
  const o = others(new Set()).find((x) => x.ref === ref);
  if (!o?.open) throw new Error(o?.browserOnly ? "Opens in your browser for now." : o ? "That vault is reached through your AI, not opened here yet." : "That vault isn't on offer here.");
  return o.open(back);
}
