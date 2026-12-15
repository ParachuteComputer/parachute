// The person's Parachutes (docs/design/ONE-SIGN-IN.md): the hubs this device is signed in to, and the ones their home
// vault's settings note lists (homeSettings.ts `hubs`), which this device may not be signed in to yet. And what follows
// a sign-in to a Parachute: the home vault chosen when this device had none, and the Parachute put on the list.
import { useSyncExternalStore } from "react";
import { CLOUD, CLOUD_NAME } from "../vault/parachute";
import { originOf, listVaults, subscribeVaults, hostOf, type VaultRecord } from "../vault/store";
import { homeVault } from "./frameSource";
import { levelIn } from "../vault/parachute";
import { listHub, readSettings, settingsNow, subscribeSettings } from "./homeSettings";
import { registerVaultForgetter } from "../vault/forget";

export type ParachuteLine = {
  /** the Parachute's address (its issuer origin) */
  hub: string;
  host: string;
  /** what to call it: the list's name, Cloud's, else its host */
  name: string;
  /** the vaults this device holds there */
  vaults: VaultRecord[];
  /** it holds the home vault */
  home: boolean;
};


/** The Parachutes in order: the home's first, then the others this device is signed in to (as first signed in), then
 *  the ones the list names that this device isn't signed in to (as listed). */
export function parachutesNow(list: readonly VaultRecord[] = listVaults(), home: VaultRecord | null = homeVault(list)): ParachuteLine[] {
  const listed = settingsNow().hubs;
  // a name from the list (an agent can write it) only for a Parachute this device isn't signed in to; one it is
  // signed in to is called by its address, so a record can't relabel it
  const nameOf = (hub: string, signedIn: boolean) => (hub === CLOUD ? CLOUD_NAME : !signedIn && listed.find((h) => h.hub === hub)?.name) || hostOf(hub);
  const byHub = new Map<string, VaultRecord[]>();
  for (const v of [...list].sort((a, b) => a.addedAt.localeCompare(b.addedAt) || a.vault.localeCompare(b.vault))) {
    const h = originOf(v.issuer);
    byHub.set(h, [...(byHub.get(h) ?? []), v]);
  }
  const lines: ParachuteLine[] = [...byHub].map(([hub, vaults]) => ({ hub, host: hostOf(hub), name: nameOf(hub, true), vaults, home: !!home && vaults.some((v) => v.key === home.key) }));
  lines.sort((a, b) => Number(b.home) - Number(a.home));
  for (const h of listed) if (!byHub.has(h.hub)) lines.push({ hub: h.hub, host: hostOf(h.hub), name: nameOf(h.hub, false), vaults: [], home: false });
  return lines;
}

let rev = 0;
subscribeVaults(() => { rev++; });
subscribeSettings(() => { rev++; });
export function useParachutes(): ParachuteLine[] {
  useSyncExternalStore((f) => { const a = subscribeVaults(f), b = subscribeSettings(f); return () => { a(); b(); }; }, () => rev);
  return parachutesNow();
}

/** After a sign-in to a Parachute (docs/design/SCOPES.md): the Parachute goes on the person's list in the home vault,
 *  when Parachute may write there (the sign-in asks to read only: the list waits for the first time the person lets it
 *  change notes in their home, vault/reach.ts). No bundle is chosen for anyone here: a settings note that names none
 *  opens Parachute's own starting layout (shell/bundles.ts; until 11-30 a new person on Cloud was written "simple").
 *  Best effort: the sign-in stands either way. */
export async function afterSignIn(hub: string): Promise<void> {
  await readSettings();
  if (!homeVault()) return;
  await listThisHub(hub);
}

/** Put a Parachute on the person's list when the home may be written; else it waits (listWaiting, after the person
 *  lets Parachute change notes in their home). */
async function listThisHub(hub: string) {
  if (settingsNow().hubs.some((h) => h.hub === hub)) return;
  const home = homeVault();
  if (!home || levelIn(home.scope, home.vault) !== "write") { wait(hub); return; }
  try { await listHub(hub, true, hub === CLOUD ? CLOUD_NAME : undefined); unwait(hub); } catch { wait(hub); }
}

const WAITING_KEY = "parachute.hubs.waiting.v1";
type Waiting = { hub: string }[];
const waiting = (): Waiting => { try { const v = JSON.parse(localStorage.getItem(WAITING_KEY) ?? "[]") as unknown; return Array.isArray(v) ? v.filter((w): w is Waiting[number] => !!w && typeof (w as Waiting[number]).hub === "string").slice(0, 20) : []; } catch { return []; } };
const setWaiting = (w: Waiting) => {
  try {
    if (w.length) localStorage.setItem(WAITING_KEY, JSON.stringify(w));
    else localStorage.removeItem(WAITING_KEY);
  } catch { /* this session */ }
};
function wait(hub: string) { setWaiting([...waiting().filter((w) => w.hub !== hub), { hub }]); }
function unwait(hub: string) { setWaiting(waiting().filter((w) => w.hub !== hub)); }

registerVaultForgetter("parachutes-waiting", (scope) => {
  if (!scope.isLastVaultOnHub || typeof localStorage === "undefined") return;
  if (localStorage.getItem(WAITING_KEY) === null) return;
  const next = waiting().filter((w) => originOf(w.hub) !== scope.origin);
  if (next.length) localStorage.setItem(WAITING_KEY, JSON.stringify(next));
  else localStorage.removeItem(WAITING_KEY);
});

/** The home may be written now: the Parachutes that waited go on the list. */
export async function listWaiting(): Promise<void> {
  for (const w of waiting()) await listThisHub(w.hub).catch(() => undefined);
}

