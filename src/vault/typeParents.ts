// What a record's types are beneath. A vault's types name their parents (`parent_names` in `GET /api/types`), and a record
// lists only its own; one record's read through the record door (records.ts) carries the rest beside them, as
// `type_ancestors`: the parents first, then theirs, each once, at its nearest. An applet that opens `person` then claims
// a `contact` wherever a note is judged (applet/opens.ts claimOf), also in the frame and from a copy kept of the read.
//
// The vault's types are asked at the first read of a record of a person's own type, a few seconds at most, and kept for
// the session: asked again at once when the app changes one, and behind a read once they are a minute old. When they
// can't be read the record comes without `type_ancestors`, and is claimed by its own types alone.

import { isBuiltinType } from "./builtins";
import { registerVaultForgetter } from "./forget";

type Parents = ReadonlyMap<string, readonly string[]>;
const WAIT_MS = 4000, FOR_MS = 60_000;
const kept = new Map<string, { parents: Parents; at: number }>();
const asking = new Map<string, Promise<Parents | null>>();

/** What `types` are beneath, by how far up: never one of `types` itself, each name once (so a cycle ends). */
export function ancestorsOf(types: readonly string[], parents: Parents): string[][] {
  const seen = new Set(types), out: string[][] = [];
  for (let at: readonly string[] = types; ;) {
    const up = [...new Set(at.flatMap((t) => parents.get(t) ?? []))].filter((t) => !seen.has(t));
    if (!up.length) return out;
    up.forEach((t) => seen.add(t));
    out.push(up);
    at = up;
  }
}

function ask(vaultApi: string, auth: string | null, f: typeof fetch): Promise<Parents | null> {
  const running = asking.get(vaultApi);
  if (running) return running;
  const mine = () => asking.get(vaultApi) === p;
  const p: Promise<Parents | null> = (async () => {
    try {
      const r = await f(`${vaultApi}/types?include_schema=true`, { headers: auth ? { authorization: auth } : {}, signal: AbortSignal.timeout(WAIT_MS) });
      const rows = r.ok ? await r.json() as unknown : null;
      if (!Array.isArray(rows)) return null;
      const parents = new Map<string, string[]>();
      for (const x of rows as ({ name?: unknown; parent_names?: unknown } | null)[]) {
        if (typeof x?.name === "string" && Array.isArray(x.parent_names)) parents.set(x.name, x.parent_names.filter((t): t is string => typeof t === "string" && !!t));
      }
      // (forgotten or changed meanwhile: this answer may be from before)
      if (mine()) kept.set(vaultApi, { parents, at: Date.now() });
      return parents;
    } catch { return null; }
  })().finally(() => { if (mine()) asking.delete(vaultApi); });
  asking.set(vaultApi, p);
  return p;
}

/** One record, as read, with what its types are beneath; anything else (a list, a refusal, a record of no type of the
 *  person's own) as it is. Never throws. */
export async function withAncestors(a: unknown, vaultApi: string, auth: string | null, f: typeof fetch): Promise<unknown> {
  const r = a as { id?: unknown; types?: unknown } | null;
  if (!r || typeof r !== "object" || typeof r.id !== "string" || !Array.isArray(r.types)) return a;
  const types = r.types.filter((t): t is string => typeof t === "string" && !isBuiltinType(t));
  if (!types.length) return a;
  const had = kept.get(vaultApi);
  if (had && had.at < Date.now() - FOR_MS) void ask(vaultApi, auth, f);
  const parents = had?.parents ?? await ask(vaultApi, auth, f);
  const up = parents ? ancestorsOf(types, parents) : [];
  return up.length ? { ...r, type_ancestors: up } : a;
}

/** A vault's types are read again at the next record (the app changed one). */
export const typesChanged = (vaultApi: string) => { kept.delete(vaultApi); asking.delete(vaultApi); };
export const forgetTypeParents = () => { kept.clear(); asking.clear(); };
registerVaultForgetter("type-parents", ({ vaultApi, origin, isLastVaultOnHub }) => {
  for (const k of [...kept.keys(), ...asking.keys()]) if (k === vaultApi || (isLastVaultOnHub && k.startsWith(`${origin}/`))) typesChanged(k);
});
