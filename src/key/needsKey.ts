// Which applets need the person's key (DESIGN-t570.md A): one that talks on a Nostr relay (Buzz), signs requests to a
// server as the person (NIP-98, which approve and join ops ride on), or acts on Techne. A device with no key is offered
// one when it opens such an applet, and nowhere before.
import type { Service } from "../applet/services";
import type { Techne } from "../applet/techne";

export type KeyNeed = { buzz: boolean; techne: boolean; signed: boolean };

/** What the applet needs the key for, or null when it doesn't. */
export function needsKey(entry: { services: readonly Service[]; techne?: Techne | null }): KeyNeed | null {
  const buzz = entry.services.some((s) => s.kind === "nostr-relay");
  const signed = entry.services.some((s) => s.kind === "http" && s.auth === "nip98");
  const techne = !!entry.techne;
  return buzz || signed || techne ? { buzz, techne, signed } : null;
}

/** Why, in a sentence: "It talks on Buzz and Techne as you". */
export function needWords(n: KeyNeed): string {
  const places = [n.buzz ? "Buzz" : null, n.techne ? "Techne" : null].filter(Boolean);
  return places.length ? `It talks on ${places.join(" and ")} as you` : "It signs what it sends as you";
}

/** An address inside the app to come back to (`/v/…`), never another site's (`//host`, `https:`). */
export function backPath(raw: string | null): string | null {
  return raw && raw.startsWith("/") && !raw.startsWith("//") && !raw.startsWith("/\\") ? raw : null;
}
