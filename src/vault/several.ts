// One vault is invisible (T-476, several vaults: DESIGN §6). With exactly one vault of the person's own on this device,
// and nothing else they reach (no vault of theirs on its Parachute that isn't opened here, nothing shared with them), no
// screen talks of vaults: no vault's name as a heading, no "Vaults it reaches", no main vault, no reach lines. A person
// who owns nothing and is a guest in one vault is not this case: they always see who else is in it.
import { useSyncExternalStore } from "react";
import { listVaults, subscribeVaults } from "./store";
import { isMine, subscribeWhose } from "./whose";
import { elsewhereOn, newVaultsOn, sharedOn, subscribeNewVaults } from "./newVaults";

/** Does the person reach more than one vault (or one that isn't theirs)? No vault at all is not several. */
export function severalVaults(): boolean {
  const held = listVaults();
  if (held.length !== 1) return held.length > 1;
  const [v] = held;
  return !isMine(v) || newVaultsOn(v.issuer).length > 0 || sharedOn(v.issuer).length > 0 || elsewhereOn(v.issuer).length > 0;
}

/** The same, drawn again when the vaults held, whose they are, or what a listing found change. */
export function useSeveral(): boolean {
  return useSyncExternalStore((f) => { const a = subscribeVaults(f), b = subscribeWhose(f), c = subscribeNewVaults(f); return () => { a(); b(); c(); }; }, severalVaults);
}
