// The outbox's sender talks to a vault's hub through the same fetch every client of that vault sends on
// (vault/client.ts: the record door, the current token, the read copies told of a write), and reads the answers
// itself: the status and the hub's own words (`error_type: "id_conflict"`), which surface-client's errors don't keep.
import { clientFor, hubFetchFor, refreshOnce, versionsOf } from "../client";
import { findVault, vaultUrlOf, type VaultRecord } from "../store";
import { canWrite } from "../writeAsk";
import type { HubAnswer, OutboxHub } from "./flusher";

/** Who a sign-in is: the subject its token names, when the token is one the app can read (a JWT); else null. */
export function accountOf(rec: Pick<VaultRecord, "accessToken">): string | null {
  const part = rec.accessToken?.split(".")[1];
  if (!part) return null;
  try {
    const json = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "="))) as { sub?: unknown };
    return typeof json.sub === "string" && json.sub ? json.sub : null;
  } catch { return null; }
}

const retryAfter = (res: Response): number | null => {
  const h = res.headers.get("retry-after");
  if (!h) return null;
  const n = Number(h);
  if (Number.isFinite(n)) return Math.min(3600, Math.max(0, n));
  const t = Date.parse(h);
  return Number.isNaN(t) ? null : Math.min(3600, Math.max(0, (t - Date.now()) / 1000));
};

export function hubFor(rec: VaultRecord, f: typeof fetch = hubFetchFor(rec)): OutboxHub {
  const base = `${vaultUrlOf(rec).replace(/\/+$/, "")}/api`;
  const call = async (method: string, path: string, body?: unknown): Promise<HubAnswer> => {
    // a vault this device only reads is refused here, before it is sent (the hub would): it waits for a sign-in with write
    if (method !== "GET" && !canWrite(rec.key)) return { status: 403, body: { message: "this device only reads this vault" } };
    const token = findVault(rec.key)?.accessToken ?? rec.accessToken;
    let res: Response;
    try {
      res = await f(`${base}${path}`, { method, headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(body !== undefined ? { "Content-Type": "application/json" } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}), cache: "no-store" });
    } catch { return { status: 0, body: null }; }
    let json: unknown = null;
    try { json = res.status === 204 ? null : await res.json(); } catch { json = null; }
    return { status: res.status, body: json, retryAfter: res.status === 429 || res.status === 503 ? retryAfter(res) : null };
  };
  return {
    create: (b) => call("POST", "/notes", b),
    get: (ref) => call("GET", `/notes/${encodeURIComponent(ref)}?include_content=true`),
    patch: (id, b) => call("PATCH", `/notes/${encodeURIComponent(id)}`, b),
    versions: async (id) => (await versionsOf(rec, id))?.flatMap((v) => (v.content_hash ? [{ hash: v.content_hash.replace(/^sha256:/, ""), at: v.superseded_at }] : [])) ?? null,
    attach: async (id, bytes, type) => {
      if (!canWrite(rec.key)) return { status: 403, body: null };
      const c = clientFor(rec);
      try {
        const up = await c.uploadStorageFile(new File([bytes], `file.${(type.split("/")[1] ?? "bin").replace(/[^a-z0-9]/g, "").slice(0, 8) || "bin"}`, { type }));
        const a = await c.addAttachment(id, { path: up.path, mimeType: type });
        return { status: 201, body: a };
      } catch (e) {
        const status = typeof (e as { status?: unknown })?.status === "number" ? (e as { status: number }).status : 0;
        return { status, body: { message: e instanceof Error ? e.message : String(e) } };
      }
    },
    refresh: async () => !!(await refreshOnce(rec.key)),
  };
}
