// Was an applet made by the person's own AI (shell/newApplets.ts)? Pure, and apart, so the bar's pins
// (homeSettings.ts pinApplet) ask the same question without importing the New places.
import { isSelf } from "../applet/changes";
import type { Made } from "../applet/useApplets";

/** One of a vault's writers, as the hub lists them. */
export type Writer = { name: string | null; kind: "app" | "agent" | "person" | "service" | null };
/** A vault's writers by their `via`; null: the hub keeps no such list (the rule alone decides). */
export type Writers = ReadonlyMap<string, Writer> | null;

/** What the stamps alone allow: a named key that isn't this device's Parachute, for the person's account when it is
 *  known. Whether it is an AI's then waits on the writers (madeByOwnAi). */
export function maybeOwnAi(made: Made | undefined, self: string | null, account: string | null): boolean {
  const via = made?.via ?? null;
  if (!via || !/^key:./.test(via) || isSelf(self, via)) return false;
  return !account || made?.by === account;
}

/** Was this applet made by the person's own AI? `self`: this device's Parachute's client id; `account`: the person's
 *  account on that hub, or null when this device can't tell; `writers`: the hub's list, when it has one. With the
 *  account known, a writer the list calls a person (the person's own Parachute on another device) doesn't count. With
 *  it unknown, only a writer the list calls an app or an agent does: the stamps can't say whose the write was. */
export function madeByOwnAi(made: Made | undefined, self: string | null, account: string | null, writers: Writers): boolean {
  if (!maybeOwnAi(made, self, account)) return false;
  const kind = writers?.get(made!.via!)?.kind;
  if (!account) return kind === "app" || kind === "agent";
  return kind !== "person";
}
