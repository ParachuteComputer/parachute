// How this device signs in to Techne (docs/design/TECHNE.md, "Signing in on Techne's own page"): on Techne's own page
// (email, phone, passkey or key: "page"), or with the person's Nostr key as a program ("key"). The person can choose in
// Settings → Techne; until they do, a device whose key Techne already lets in keeps using it with no prompt, and every
// other device gets the page. Which account each way signed in as is noted (a DID is public), so switching between two
// different Techne accounts is said before it happens. Per device; nothing here is a secret.
export type TechneRoute = "page" | "key";
export type Seen = { did: string; handle?: string | null };
type Kept = { route?: TechneRoute; keyRefused?: Record<string, boolean>; seen?: Record<string, Partial<Record<TechneRoute, Seen>>> };

export const ROUTE_KEY = "parachute.techne.route";
type Store = Pick<Storage, "getItem" | "setItem">;
const store = (): Store | null => (typeof localStorage === "undefined" ? null : localStorage);
function read(s: Store | null = store()): Kept {
  try { const v = JSON.parse(s?.getItem(ROUTE_KEY) ?? "{}"); return v && typeof v === "object" ? v as Kept : {}; } catch { return {}; }
}
function write(k: Kept, s: Store | null = store()) { s?.setItem(ROUTE_KEY, JSON.stringify(k)); }

/** What the person chose in Settings, or null (the default). */
export const chosenRoute = (s?: Store | null): TechneRoute | null => read(s ?? store()).route ?? null;
export function chooseRoute(r: TechneRoute | null, s?: Store | null) { const k = read(s ?? store()); if (r) k.route = r; else delete k.route; write(k, s ?? store()); }

/** The way to try now, for the Techne at `at`. A choice wins (the key only where there is one); by default, the key
 *  where this device has one and Techne hasn't refused it (a device where it works keeps working, unasked), else the
 *  page. */
export function routeFor(at: string, hasKey: boolean, s?: Store | null): TechneRoute {
  const k = read(s ?? store());
  if (k.route) return k.route === "key" && !hasKey ? "page" : k.route;
  return hasKey && !k.keyRefused?.[at] ? "key" : "page";
}

/** Techne said this key can't sign in (403 access_denied). With no choice made, the page is used from now on, here. */
export function keyRefused(at: string, s?: Store | null): boolean {
  const k = read(s ?? store());
  if (k.route) return false;
  k.keyRefused = { ...k.keyRefused, [at]: true };
  write(k, s ?? store());
  return true;
}

/** Note who a way signed in as. */
export function noteSeen(at: string, route: TechneRoute, who: Seen, s?: Store | null) {
  const k = read(s ?? store());
  k.seen = { ...k.seen, [at]: { ...k.seen?.[at], [route]: { did: who.did, handle: who.handle ?? null } } };
  write(k, s ?? store());
}
export const seenAs = (at: string, s?: Store | null): Partial<Record<TechneRoute, Seen>> => read(s ?? store()).seen?.[at] ?? {};

const name = (x: Seen) => (x.handle ? `@${x.handle}` : x.did);
/** Before switching to `to`: the words to say when the two ways are known to reach different Techne accounts, else
 *  null. (Both reach one account only when the key is on that account.) */
export function switchWarning(at: string, to: TechneRoute, s?: Store | null): string | null {
  const seen = seenAs(at, s);
  const from: TechneRoute = to === "key" ? "page" : "key";
  const a = seen[from], b = seen[to];
  if (!a || !b || a.did === b.did) return null;
  const words = { key: "your key", page: "Techne's sign-in page" };
  return `These are two different Techne accounts: ${words[from]} signed you in as ${name(a)}, and ${words[to]} as ${name(b)}. Applets will act as ${name(b)} from now on.`;
}

/** Every Techne this device has met (signed in to, or had a key refused at), with techne.computer first. */
export function knownInstances(first = "https://techne.computer/", s?: Store | null): string[] {
  const k = read(s ?? store());
  return [...new Set([first, ...Object.keys(k.seen ?? {}), ...Object.keys(k.keyRefused ?? {})])];
}
