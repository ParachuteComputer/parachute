// Which applets need the person's key (DESIGN-t570.md A): one that talks on a Nostr relay (Buzz), or signs requests to a
// server as the person (NIP-98, which approve and join ops ride on). A device with no key is offered one when it opens
// such an applet, and nowhere before. Techne isn't one: it signs in on Techne's own page (email, phone, passkey or key;
// docs/design/TECHNE.md), and the key is only "Use your key instead", in Settings → Techne.
import type { Service } from "../applet/services";
import type { Techne } from "../applet/techne";

export type KeyNeed = { buzz: boolean; signed: boolean };

/** What the applet needs the key for, or null when it doesn't. */
export function needsKey(entry: { services: readonly Service[]; techne?: Techne | null }): KeyNeed | null {
  const buzz = entry.services.some((s) => s.kind === "nostr-relay");
  const signed = entry.services.some((s) => s.kind === "http" && s.auth === "nip98");
  return buzz || signed ? { buzz, signed } : null;
}

/** Why, in a sentence: "It talks on Buzz and Techne as you". */
export function needWords(n: KeyNeed): string {
  return n.buzz ? "It talks on Buzz as you" : "It sends requests as you";
}

/** An address inside the app to come back to (`/v/…`), never another site's (`//host`, `https:`). */
export function backPath(raw: string | null): string | null {
  return raw && raw.startsWith("/") && !raw.startsWith("//") && !raw.startsWith("/\\") ? raw : null;
}
