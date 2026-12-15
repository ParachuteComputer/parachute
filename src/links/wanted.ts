// The address a person came for, kept across a sign-in (T-476). A link an AI hands out (`/v/<vault>/n/<id>`,
// `/v/<vault>/a/<applet>[?note=…]`) may be opened in a browser that holds no such vault yet: the first screen shows
// (no vault at all), or the screen says the vault isn't here and offers to add a Parachute. When that sign-in comes
// back, the app goes to the address they came for, if this device
// now holds its vault, instead of the start. Kept in this tab only (sessionStorage), for half an hour, used once.
// Only the app's own record and applet addresses are kept: nothing else is ever navigated to from here.
import { registerVaultForgetter } from "../vault/forget";

const KEY = "parachute.wanted.v1";
const MAX_AGE_MS = 30 * 60 * 1000;
const ADDRESS = /^\/v\/([^/]+)\/(?:n|a)\/[^/]+$/;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const store = (): Store | null => { try { return typeof sessionStorage === "undefined" ? null : sessionStorage; } catch { return null; } };

/** The vault's key in a record's or an applet's address; null for any other path. */
export function wantedVault(pathname: string): string | null {
  const m = ADDRESS.exec(pathname);
  if (!m) return null;
  try { return decodeURIComponent(m[1]); } catch { return null; }
}

/** Keep the address, when it is a record's or an applet's. */
export function keepWanted(loc: { pathname: string; search: string }, s: Store | null = store(), now = Date.now()): void {
  if (!s || wantedVault(loc.pathname) === null || loc.search.length > 500) return;
  try { s.setItem(KEY, JSON.stringify({ to: loc.pathname + loc.search, at: now })); } catch { /* a full or closed store keeps nothing */ }
}

/** The kept address, once, when `holds` says this device now holds its vault; null otherwise. Forgotten either way
 *  once it is too old or its vault is held. */
export function takeWanted(holds: (vaultKey: string) => boolean, s: Store | null = store(), now = Date.now()): string | null {
  if (!s) return null;
  let kept: { to?: unknown; at?: unknown } | null = null;
  try { kept = JSON.parse(s.getItem(KEY) ?? "null"); } catch { kept = null; }
  if (!kept || typeof kept.to !== "string" || typeof kept.at !== "number") return null;
  const path = kept.to.split("?")[0];
  const vault = wantedVault(path);
  if (vault === null || now - kept.at > MAX_AGE_MS || now < kept.at) { s.removeItem(KEY); return null; }
  if (!holds(vault)) return null;
  s.removeItem(KEY);
  return kept.to;
}

registerVaultForgetter("wanted", (scope) => {
  const s = store();
  if (!s) return;
  const raw = s.getItem(KEY);
  if (!raw) return;
  try {
    const kept = JSON.parse(raw) as { to?: unknown } | null;
    const path = typeof kept?.to === "string" ? kept.to.split("?")[0] : "";
    if (!path || wantedVault(path) === scope.vaultKey) s.removeItem(KEY);
  } catch { s.removeItem(KEY); }
});
