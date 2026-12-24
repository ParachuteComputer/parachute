// What a record's types are beneath. A vault's types name their parents (`parent_names` in `GET /api/types`), and a record
// lists only its own; one record's read through the record door (records.ts) carries the rest beside them, as
// `type_ancestors`: the parents first, then theirs, each once, at its nearest. An applet that opens `person` then claims
// a `contact` wherever a note is judged (applet/opens.ts claimOf), also in the frame and from a copy kept of the read.
//
// The vault's types are asked at the first read of a record of a person's own type, which waits a second for them at
// most (so does any read meanwhile, the same second), and kept for the session: asked again at once when the app changes one, and behind a read once they are a minute
// old (ten seconds, when they couldn't be read). Until they are known a record comes with `type_ancestors: null`,
// and is claimed by its own types alone; a tap leaves it to the note's route (shell/frameDeps.ts vaultAtTap).

import { isBuiltinType } from "./builtins";
import { registerVaultForgetter } from "./forget";

type Parents = ReadonlyMap<string, readonly string[]>;
const ASK_MS = 10_000, WAIT_MS = 1000, FOR_MS = 60_000, FAILED_FOR_MS = 10_000;
/** `parents`: null when they couldn't be read. `by`: until when a read waits for the ask, whichever read made it. */
type Ask = { answer: Promise<Parents | null>; by: number };
const kept = new Map<string, { parents: Parents | null; until: number }>();
const asking = new Map<string, Ask>();

/** A type and the ones its name is under: a `contact/work` is a `contact` (opens.ts hasType), and what a contact is. */
const named = (t: string) => t.split("/").map((_, i, all) => all.slice(0, i + 1).join("/"));
/** What `types` are beneath, by how far up: never one of `types` itself, each name once (so a cycle ends). */
export function ancestorsOf(types: readonly string[], parents: Parents): string[][] {
  const seen = new Set(types), out: string[][] = [];
  for (let at: readonly string[] = types; ;) {
    const up = [...new Set(at.flatMap(named).flatMap((t) => parents.get(t) ?? []))].filter((t) => !seen.has(t));
    if (!up.length) return out;
    up.forEach((t) => seen.add(t));
    out.push(up);
    at = up;
  }
}

async function readParents(vaultApi: string, auth: string | null, f: typeof fetch): Promise<Parents | null> {
  try {
    const r = await f(`${vaultApi}/types?include_schema=true`, { headers: auth ? { authorization: auth } : {}, signal: AbortSignal.timeout(ASK_MS) });
    const rows = r.ok ? await r.json() as unknown : null;
    if (!Array.isArray(rows)) return null;
    const parents = new Map<string, string[]>();
    for (const x of rows as ({ name?: unknown; parent_names?: unknown } | null)[]) {
      if (typeof x?.name === "string" && Array.isArray(x.parent_names)) parents.set(x.name, x.parent_names.filter((t): t is string => typeof t === "string" && !!t));
    }
    return parents;
  } catch { return null; }
}
/** Asked once at a time; an ask that fails keeps what was known, and is made again soon. */
function ask(vaultApi: string, auth: string | null, f: typeof fetch): Ask {
  const running = asking.get(vaultApi);
  if (running) return running;
  const mine: Ask = { by: Date.now() + WAIT_MS, answer: readParents(vaultApi, auth, f).then((read) => {
    const parents = read ?? kept.get(vaultApi)?.parents ?? null;
    // (forgotten or changed meanwhile: this answer may be from before)
    if (asking.get(vaultApi) === mine) { asking.delete(vaultApi); kept.set(vaultApi, { parents, until: Date.now() + (read ? FOR_MS : FAILED_FOR_MS) }); }
    return parents;
  }) };
  asking.set(vaultApi, mine);
  return mine;
}
/** A promise's answer, or null when it takes longer than `ms`. */
const within = <T,>(p: Promise<T>, ms: number): Promise<T | null> => new Promise((res) => { const t = setTimeout(() => res(null), ms); void p.then((x) => { clearTimeout(t); res(x); }); });

/** One record, as read, with what its types are beneath; anything else (a list, a refusal, a record of no type of the
 *  person's own) as it is. Never throws. */
export async function withAncestors(a: unknown, vaultApi: string, auth: string | null, f: typeof fetch): Promise<unknown> {
  const r = a as { id?: unknown; types?: unknown } | null;
  if (!r || typeof r !== "object" || typeof r.id !== "string" || !Array.isArray(r.types)) return a;
  const types = r.types.filter((t): t is string => typeof t === "string" && !isBuiltinType(t));
  if (!types.length) return a;
  const had = kept.get(vaultApi);
  const now = !had || had.until < Date.now() ? ask(vaultApi, auth, f) : null;
  const parents = had?.parents ?? (now && await within(now.answer, now.by - Date.now()));
  if (!parents) return { ...r, type_ancestors: null };
  const up = ancestorsOf(types, parents);
  return up.length ? { ...r, type_ancestors: up } : a;
}

/** A vault's types are read again at the next record (the app changed one). */
export const typesChanged = (vaultApi: string) => { kept.delete(vaultApi); asking.delete(vaultApi); };
export const forgetTypeParents = () => { kept.clear(); asking.clear(); };
registerVaultForgetter("type-parents", ({ vaultApi, origin, isLastVaultOnHub }) => {
  for (const k of [...kept.keys(), ...asking.keys()]) if (k === vaultApi || (isLastVaultOnHub && k.startsWith(`${origin}/`))) typesChanged(k);
});
