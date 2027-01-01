// Who reaches a vault, and changing it: Vault > Sharing (applets/vault.tsx) through the `sharing` words
// (applet/modules/vaults.ts). The hub answers that with three calls a whole-vault admin may make for that vault
// (core vault-grants.ts and account-keys.ts, T-476): the list of every key, AI, app and person that reaches the vault,
// a key made for an AI (all the vault's types, or some; the hub lists it as an agent's), and ending one (a person's
// row ends their membership).
//
// The app holds no admin anywhere (docs/design/SCOPES.md): managing asks the hub for this vault's admin, once, when the
// person asks to (`askManage`, the hub's own page or the key door), and holds it only while they are managing, for the
// applet that asked and no other. It is never the vault's own token: it lives in this page's memory only, is never
// stored in Web Storage, is never refreshed, and is ended at the hub (its access token and its refresh token) when the
// applet leaves Sharing, when the shell leaves or hides that applet (AppletScreen), when the page goes (`pagehide`: a
// reload, the tab closed), or when it runs out (the hub's access tokens last 15 minutes; an Android app sent to the
// background usually fires no `pagehide`, so there that limit is what ends it).
import type { TokenResponse } from "@openparachute/surface-client";
import type { Pending } from "./oauth";
import { onOrigin } from "./oauth";
import { findVault, originOf, vaultUrlNow, type VaultRecord } from "./store";
import { refreshOnce, withCurrentToken } from "./client";
import { titleOf } from "./notes";
import { rulesTypeOf, shapeSure } from "./shape";
import { registerVaultForgetter } from "./forget";

export type Held = { issuer: string; vault: string; applet: string; clientId: string; access: string; refresh?: string; revocationEndpoint?: string; until: number };
type Where = Pick<VaultRecord, "issuer" | "vault">;

// Temporary managing tokens live strictly in module memory (never sessionStorage or localStorage).
let held: Held[] = [];
// Drop any legacy entry left in sessionStorage by an earlier version of the app.
try {
  if (typeof sessionStorage !== "undefined") sessionStorage.removeItem("parachute.manage");
} catch { /* storage off */ }
const all = (): Held[] => held;
const save = (list: Held[]) => { held = list; };
const same = (h: Held, rec: Where) => originOf(h.issuer) === originOf(rec.issuer) && h.vault === rec.vault;

/** End one at the hub: its refresh token and its access token (a hub may keep the access token alive past a refresh
 *  token's revoke). keepalive, so it reaches the hub as the page goes. */
function end(h: Held): void {
  if (!h.revocationEndpoint || !onOrigin(h.revocationEndpoint, h.issuer)) return;
  for (const [token, hint] of [[h.refresh, "refresh_token"], [h.access, "access_token"]] as const) {
    if (!token) continue;
    try {
      void fetch(h.revocationEndpoint, { method: "POST", redirect: "error", keepalive: true, headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token, token_type_hint: hint, client_id: h.clientId }).toString() }).catch(() => {});
    } catch { /* offline: it runs out by itself within the hub's 15 minutes */ }
  }
}

/** End a manage step's tokens that were never held (the vault left the device meanwhile): access and refresh. */
export function endUnheld(p: Pick<Pending, "issuer" | "clientId" | "revocationEndpoint">, token: TokenResponse): void {
  end({ issuer: p.issuer, vault: "", applet: "", clientId: p.clientId, access: token.access_token, ...(token.refresh_token ? { refresh: token.refresh_token } : {}),
    ...(p.revocationEndpoint ? { revocationEndpoint: p.revocationEndpoint } : {}), until: 0 });
}

let listening = false;
/** The page going ends everything held (a reload, the tab closed). */
function listen(): void {
  if (listening || typeof addEventListener !== "function") return;
  listening = true;
  addEventListener("pagehide", () => endAllManage());
}

/** Keep the admin the hub just gave for managing one vault (signInFlow.ts finishStep), ending any held before. */
export function holdManage(pending: Pick<Pending, "issuer" | "clientId" | "revocationEndpoint" | "applet">, token: TokenResponse, vault: string, now = Date.now()): void {
  const rest = all().filter((h) => {
    if (h.issuer === pending.issuer && h.vault === vault) { end(h); return false; }
    return true;
  });
  // a minute short of the hub's own end, so a call is never made with a token about to run out
  const life = (token.expires_in ?? 900) * 1000 - 60_000;
  rest.push({ issuer: pending.issuer, vault, applet: pending.applet ?? "", clientId: pending.clientId, access: token.access_token, ...(token.refresh_token ? { refresh: token.refresh_token } : {}),
    ...(pending.revocationEndpoint ? { revocationEndpoint: pending.revocationEndpoint } : {}), until: now + Math.max(life, 30_000) });
  save(rest);
  listen();
}

/** The admin held for managing this vault, for this applet, when it is still good; one that ran out is ended and
 *  dropped. Another applet gets nothing. */
export function manageHeld(rec: Where, applet: string, now = Date.now()): Held | null {
  listen();
  const list = all();
  const h = list.find((x) => same(x, rec)) ?? null;
  if (h && h.until <= now) {
    end(h);
    save(list.filter((x) => x !== h));
    return null;
  }
  return h && h.applet === applet ? h : null;
}

/** Stop managing this vault: the admin held for it is ended at the hub and dropped here. */
export function endManage(rec: Where): void {
  const list = all();
  for (const h of list.filter((x) => same(x, rec))) end(h);
  save(list.filter((x) => !same(x, rec)));
}

/** The shell left or hid an applet: whatever it was managing ends. */
export function endManageFor(applet: string): void {
  const list = all();
  for (const h of list.filter((x) => x.applet === applet)) end(h);
  save(list.filter((x) => x.applet !== applet));
}

/** End everything held in this tab. */
export function endAllManage(): void {
  for (const h of all()) end(h);
  save([]);
}

registerVaultForgetter("manage", (scope) => {
  endManage({ issuer: scope.origin, vault: scope.vaultName });
  if (scope.isLastVaultOnHub) lists.delete(scope.origin);
});

const lists = new Map<string, Promise<boolean>>();
/** Does this hub list who reaches a vault (core T-476)? Asked once a session, with no credential: a hub that has the
 *  list answers its route with a 401 any origin may read; an older hub (or Parachute Cloud, for now) has no such route,
 *  or doesn't let this app read the answer. Only then does Sharing offer to manage. */
export function hubLists(rec: Where): Promise<boolean> {
  const hub = originOf(rec.issuer);
  let p = lists.get(hub);
  if (!p) {
    p = fetch(`${hub}/account/vaults/${encodeURIComponent(rec.vault)}/statements`, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(4000) })
      .then((r) => r.status === 401, (e: unknown) => {
        // too slow to say: not "no list" (Sharing shows the error, with Retry), and asked again at once next time
        if ((e as { name?: string })?.name === "TimeoutError") { lists.delete(hub); throw new Error("Your Parachute didn't answer in time."); }
        // refused, or not readable from here: an older hub (a blocked read and a dropped line look the same)
        return false;
      });
    lists.set(hub, p);
    // "no list" is asked again after a minute
    void p.then((yes) => { if (!yes) setTimeout(() => lists.delete(hub), 60_000); }, () => {});
  }
  return p;
}

export class ManageEndedError extends Error {
  constructor() { super("Managing this vault has ended. Ask again to see who reaches it."); }
}

/** One call to the hub with the held admin. A refusal of the token itself (it ran out, or was ended) drops it. */
async function call<T>(rec: Where, applet: string, method: string, path: string, body?: unknown): Promise<T> {
  const h = manageHeld(rec, applet);
  if (!h) throw new ManageEndedError();
  const res = await fetch(`${originOf(rec.issuer)}${path}`, {
    method,
    cache: "no-store",
    redirect: "error",
    headers: { authorization: `Bearer ${h.access}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  let json: unknown = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (res.status === 401) { endManage(rec); throw new ManageEndedError(); }
  if (!res.ok) {
    const m = (json as { message?: unknown } | null)?.message;
    throw new Error(typeof m === "string" && m ? m : `Your Parachute answered ${res.status}.`);
  }
  return json as T;
}

/** A row of the hub's list (core vault-grants.ts): one credential that reaches the vault, or one person it is shared
 *  with (`by: "self"`, `grantee` their key, their sign-ins in their row; core T-476 one list). */
export type HubGrantRow = { id: string; state: string; types: Record<string, string[]>; expires_at: string | null; name: string; kind: string;
  app: string | null; client: string | null; admin?: boolean; export?: boolean; created_at: string; last_used_at: string | null;
  by?: string; grantee?: string | null; member?: { role?: string };
  /** whose key it is, when a person's other than the hub's owner (a key a member made): their row's id, their name */
  person?: { id: string | null; name: string } };

export const listReach = (rec: Where, applet: string) =>
  call<{ grants: HubGrantRow[] }>(rec, applet, "GET", `/account/vaults/${encodeURIComponent(rec.vault)}/statements`).then((r) => r.grants ?? []);

export const makeKey = (rec: Where, applet: string, k: { name: string; can: "read" | "write"; types: string[] | null }) =>
  call<{ name: string; token: string; expires_at: string; types?: string[] }>(rec, applet, "POST", "/account/keys", { name: k.name, vault: rec.vault, can: k.can, ...(k.types ? { types: k.types } : {}), kind: "agent" });

export const endReach = (rec: Where, applet: string, id: string) =>
  call<{ id: string; revoked_at: string }>(rec, applet, "DELETE", `/account/vaults/${encodeURIComponent(rec.vault)}/statements/${encodeURIComponent(id)}`);

/** One working rule item as returned by `GET /api/skills` (T-641 A2). */
export type WorkingRuleItem = {
  id: string;
  path: string;
  title: string;
  description: string | null;
  hash: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
};

/** Current working rules snapshot from `GET /api/skills`; null on older doors that answer 404/405/501. */
export type WorkingRulesRead = {
  rev: string;
  count: number;
  skills: WorkingRuleItem[];
};

export type WorkingRuleRefusalCode = "skills_changed" | "conflict" | "admin_required" | "forbidden" | "managing_ended" | "failed";

export class WorkingRuleRefusalError extends Error {
  readonly code: WorkingRuleRefusalCode;
  readonly status: number;
  constructor(code: WorkingRuleRefusalCode, message: string, status = 409) {
    super(message);
    this.name = "WorkingRuleRefusalError";
    this.code = code;
    this.status = status;
  }
}

/**
 * Read a vault's current working rules snapshot (`GET /api/skills`) using the vault's everyday sign-in.
 * Returns null on older doors (404/405/501) or when the response does not carry a `rev` and `skills[]`.
 */
export async function readWorkingRules(rec: VaultRecord, fetchImpl: typeof fetch = fetch): Promise<WorkingRulesRead | null> {
  const f = withCurrentToken(rec.key, fetchImpl);
  const ask = (token: string | undefined) => f(`${vaultUrlNow(rec)}/api/skills`, {
    method: "GET",
    cache: "no-store",
    redirect: "error",
    headers: { Authorization: `Bearer ${token ?? ""}` },
  });
  let res = await ask(findVault(rec.key)?.accessToken ?? rec.accessToken);
  if (res.status === 401) {
    const fresh = await refreshOnce(rec.key).catch(() => null);
    if (fresh) { void res.body?.cancel().catch(() => {}); res = await ask(fresh); }
  }
  if (res.status === 404 || res.status === 405 || res.status === 501) return null;
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    const msg = typeof json?.message === "string" && json.message ? json.message : `Your Parachute answered ${res.status}.`;
    throw Object.assign(new Error(msg), { status: res.status, code: typeof json?.error === "string" ? json.error : String(res.status) });
  }
  if (!json || typeof json.rev !== "string" || !Array.isArray(json.skills)) return null;
  const skills: WorkingRuleItem[] = json.skills.flatMap((raw) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
    const s = raw as Record<string, unknown>;
    if (typeof s.id !== "string" || typeof s.path !== "string") return [];
    const fields = s.fields && typeof s.fields === "object" && !Array.isArray(s.fields) ? (s.fields as Record<string, unknown>) : null;
    const description = typeof s.description === "string" ? s.description : typeof fields?.description === "string" ? fields.description : null;
    const title = typeof s.title === "string" && s.title ? s.title : typeof s.name === "string" && s.name ? s.name : titleOf({ id: s.id, path: s.path });
    const updatedAt = typeof s.updated_at === "string" ? s.updated_at : typeof s.updatedAt === "string" ? s.updatedAt : null;
    const updatedBy = typeof s.updated_by === "string" ? s.updated_by : typeof s.last_updated_by === "string" ? s.last_updated_by : null;
    const hash = typeof s.hash === "string" ? s.hash : null;
    return [{ id: s.id, path: s.path, title, description, hash, updatedAt, updatedBy }];
  });
  // (how many there are is the door's count, not how many this app could read)
  return { rev: json.rev, count: json.skills.length, skills };
}

/**
 * Promote an existing record to working rules in ONE admin write under managing sign-in (`vault:<v>:admin`).
 * Guarded by both `if_updated_at` and `if_skills_rev`; never silently retries and never calls `PUT .../brief { follow }`
 * (Cloud PR #518 leaves the owner's own vault unpinned).
 */
export async function promoteWorkingRule(
  rec: VaultRecord,
  applet: string,
  door: "records" | "notes",
  opts: { id: string; body: string; description: string; ifUpdatedAt: string; ifSkillsRev: string },
  fetchImpl: typeof fetch = fetch,
): Promise<{ id: string; updatedAt: string | null; skillsRevAfter: string | null }> {
  const h = manageHeld(rec, applet);
  if (!h) throw new WorkingRuleRefusalError("managing_ended", "Temporary permission for this vault has ended.", 401);
  // the vault's own word for working rules: `parachute/skill` on schema 34, plain `skill` before (shape.ts rulesTypeOf)
  // (no answer is no write: on 34 a plain `skill` is a type the person may have made, and adding it makes no working rules)
  const shape = await shapeSure(`${vaultUrlNow(rec)}/api`, `Bearer ${h.access}`, fetchImpl);
  if (!shape) throw new WorkingRuleRefusalError("failed", "Your vault didn't say which version it runs. Try again in a moment.", 503);
  const rules = rulesTypeOf(shape);
  const payload = door === "records"
    ? {
        body: opts.body,
        fields: { description: opts.description },
        types: { add: [rules] },
        if_updated_at: opts.ifUpdatedAt,
        if_skills_rev: opts.ifSkillsRev,
      }
    : {
        content: opts.body,
        metadata: { description: opts.description },
        tags: { add: [rules] },
        if_updated_at: opts.ifUpdatedAt,
        if_skills_rev: opts.ifSkillsRev,
      };
  const res = await fetchImpl(`${vaultUrlNow(rec)}/api/${door}/${encodeURIComponent(opts.id)}`, {
    method: "PATCH",
    cache: "no-store",
    redirect: "error",
    headers: { authorization: `Bearer ${h.access}`, "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  let json: Record<string, unknown> | null = null;
  try { json = text ? (JSON.parse(text) as Record<string, unknown>) : null; } catch { /* not JSON */ }
  if (res.status === 401) {
    endManage(rec);
    throw new WorkingRuleRefusalError("managing_ended", "Temporary permission for this vault has ended.", 401);
  }
  if (!res.ok) {
    // core answers its code as `error_type` (routes.ts conflictResponse: `skills_changed`, `conflict`, `skill_needs_admin`)
    const rawCode = typeof json?.error_type === "string" ? json.error_type : typeof json?.error === "string" ? json.error : typeof json?.code === "string" ? json.code : "";
    const rawMsg = typeof json?.message === "string" ? json.message : "";
    if (res.status === 409) {
      if (rawCode === "skills_changed" || /skills_changed/i.test(rawMsg)) {
        throw new WorkingRuleRefusalError("skills_changed", "Other working rules in this vault changed while you were reading.", 409);
      }
      throw new WorkingRuleRefusalError("conflict", "This note changed while you were reading.", 409);
    }
    if (res.status === 403) {
      const code: WorkingRuleRefusalCode = rawCode === "admin_required" || rawCode === "skill_needs_admin" ? "admin_required" : "forbidden";
      // the hub's yes came without its admin (the box left unticked): what is held can't do this, so it is given back
      if (code === "admin_required") endManage(rec);
      throw new WorkingRuleRefusalError(code, "You don't have permission to update working rules in this vault.", 403);
    }
    throw new WorkingRuleRefusalError("failed", rawMsg || `Your Parachute answered ${res.status}.`, res.status);
  }
  return {
    id: typeof json?.id === "string" ? json.id : opts.id,
    updatedAt: typeof json?.updatedAt === "string" ? json.updatedAt : typeof json?.updated_at === "string" ? json.updated_at : null,
    skillsRevAfter: typeof json?.skills_rev_after === "string" ? json.skills_rev_after : null,
  };
}
