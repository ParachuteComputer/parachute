// A record body's revision (core #210, T-476): the first 16 hex of the SHA-256 of its UTF-8 text, as core's
// `bodyRevision` makes it. A whole-body save sends it as `if_body_rev`, and the hub refuses the save (409 conflict) when
// the body moved since the read, including the writes that leave `updatedAt` alone (a transcript, a trigger's webhook).
//
// Core returns `body_rev` only on `lines`/`find` reads and line-edit replies, not on a plain read, so the app makes it
// here from the body the hub answered with, for every record-door answer that carries a whole body (`bodyRevFetch`,
// in the chain vault/client.ts builds). A hub before #210 ignores `if_body_rev` (core 0.9 ignores a key it doesn't
// know); 0.8 has no record door, and gets none.

/** The body's revision, or null where this place has no Web Crypto (an http page that isn't localhost). */
export async function bodyRev(body: string): Promise<string | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  const h = new Uint8Array(await subtle.digest("SHA-256", new TextEncoder().encode(body)));
  let out = "";
  for (let i = 0; i < 8; i++) out += h[i].toString(16).padStart(2, "0");
  return out;
}

const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** A record (or a list of them, or `{records: [...]}`) with a whole `body` and no `body_rev`: given one. */
export async function withBodyRevs(a: unknown): Promise<unknown> {
  const one = async (r: unknown) => {
    if (!plain(r) || typeof r.id !== "string" || typeof r.body !== "string" || typeof r.body_rev === "string") return r;
    const rev = await bodyRev(r.body);
    return rev ? { ...r, body_rev: rev } : r;
  };
  if (Array.isArray(a)) return Promise.all(a.map(one));
  if (plain(a) && Array.isArray(a.records)) return { ...a, records: await Promise.all(a.records.map(one)) };
  return one(a);
}

const RECORDS = /\/api\/records(?:\/[^/]+)?$/;
// a read of part of the body, or the body with its links written in, isn't the stored body: no revision from it
const PARTIAL = ["lines", "find", "body_offset", "body_length", "expand_links"];

/** A fetch whose record-door answers carry `body_rev` wherever they carry a whole body. */
export function bodyRevFetch(base: typeof fetch): typeof fetch {
  return async (input, init) => {
    const res = await base(input, init);
    let u: URL;
    try { u = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url); } catch { return res; }
    if (!RECORDS.test(u.pathname) || PARTIAL.some((k) => u.searchParams.has(k)) || !res.ok || [204, 205].includes(res.status)) return res;
    if (!(res.headers.get("content-type") ?? "").includes("json")) return res;
    const text = await res.clone().text();
    let json: unknown;
    try { json = JSON.parse(text); } catch { return res; }
    const out = await withBodyRevs(json);
    if (out === json) return res;
    const headers = new Headers(res.headers);
    headers.delete("content-length"); headers.delete("content-encoding");
    return new Response(JSON.stringify(out), { status: res.status, statusText: res.statusText, headers });
  };
}
