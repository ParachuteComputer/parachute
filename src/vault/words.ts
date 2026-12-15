// What a person says of a vault for their AI (T-476 several vaults): one line on what it is for, and which vault is
// their main one. The vault's door keeps both with the person's account and repeats them to an AI connected to its one
// address (its connect brief and `list-vaults`). Said with this device's own sign-in for that vault; an AI's
// connection can't change them. A door from before this (no route: 404 or 405) keeps nothing, and nothing is shown.
//
// The main vault here is the same choice as the app's own (shell/frameSource.ts homeVault): told to the door when
// the person chooses it, and once per device when Vault first lists their vaults (tellMain). The choice is still kept
// per device, so two devices that chose differently each tell the door at their choice and the later one stands. A
// door calls a vault main only while nobody else is in it, whatever it was told.
import { withCurrentToken } from "./client";
import { findVault, originOf, type VaultRecord } from "./store";
import { registerVaultForgetter } from "./forget";

export type WordsSkills = {
  state: "not_followed" | "followed" | "changed";
  rev?: string | null;
  followed_rev?: string;
  count?: number;
  at?: string;
};

export type Words = { for: string | null; main: boolean; shared: boolean; skills?: WordsSkills };

function parseSkills(raw: unknown): WordsSkills | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const s = raw as Record<string, unknown>;
  if (s.state !== "not_followed" && s.state !== "followed" && s.state !== "changed") return undefined;
  const out: WordsSkills = { state: s.state };
  if (typeof s.rev === "string" || s.rev === null) out.rev = s.rev;
  if (typeof s.followed_rev === "string") out.followed_rev = s.followed_rev;
  if (typeof s.count === "number" && Number.isFinite(s.count)) out.count = s.count;
  if (typeof s.at === "string") out.at = s.at;
  return out;
}

async function ask(rec: VaultRecord, body?: { for?: string | null; main?: boolean }): Promise<Words | null> {
  const f = withCurrentToken(rec.key, fetch);
  const res = await f(`${originOf(rec.issuer)}/account/vaults/${encodeURIComponent(rec.vault)}/brief`, {
    method: body === undefined ? "GET" : "PUT", cache: "no-store",
    headers: { Authorization: `Bearer ${findVault(rec.key)?.accessToken ?? rec.accessToken}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  // an older door has no such route; a sign-in that can only read may not say them
  if (res.status === 404 || res.status === 405) return null;
  const json = (await res.json().catch(() => null)) as (Partial<Words> & { message?: string }) | null;
  if (!res.ok) throw Object.assign(new Error(json?.message ?? `The door answered ${res.status}.`), { status: res.status });
  const skills = parseSkills(json?.skills);
  return { for: typeof json?.for === "string" ? json.for : null, main: json?.main === true, shared: json?.shared === true, ...(skills ? { skills } : {}) };
}

/** What the door keeps for this vault; null when it keeps none (an older door) or can't be asked now. */
export const readWords = (rec: VaultRecord): Promise<Words | null> => ask(rec).catch(() => null);

/** Say the vault's line (empty: clear it). Throws the door's own words when it refuses. */
export const sayLine = (rec: VaultRecord, line: string): Promise<Words | null> => ask(rec, { for: line.trim() ? line : null });

/** The vault this device last told a door is main (kept on the device, so each device says its choice once). */
const TOLD_KEY = "parachute.main.told.v1";
const kept = (): string | null => { try { return localStorage.getItem(TOLD_KEY); } catch { return null; } };
const keep = (key: string) => { try { localStorage.setItem(TOLD_KEY, key); } catch { /* this session only */ } };
const tried = new Set<string>();

/**
 * Tell the main vault's door that it is the person's main vault. At each choice the person makes (`chosen`), and
 * otherwise once for this device: a device whose main vault was never chosen says its default one time, and never
 * again, so two devices with different defaults don't take turns. One try a session: a door that refuses (the vault
 * is shared, a sign-in that only reads) is not asked again, and one that couldn't be reached is asked next session.
 * Quiet: nothing on screen changes either way.
 */
export function tellMain(rec: VaultRecord | null | undefined, chosen = false): void {
  if (!rec) return;
  if (!chosen && (tried.has(rec.key) || kept() === rec.key)) return;
  tried.add(rec.key);
  void ask(rec, { main: true }).then(() => keep(rec.key), (e: unknown) => {
    // refused (a sign-in that only reads, a vault that is shared): settled, not asked again from this device until a
    // new choice. A sign-in that ran out (401) is not a refusal: asked again next session.
    const status = (e as { status?: number } | null)?.status;
    if (status === 403 || status === 409) keep(rec.key);
  });
}

registerVaultForgetter("words", (scope) => {
  tried.delete(scope.vaultKey);
  if (typeof localStorage !== "undefined" && localStorage.getItem(TOLD_KEY) === scope.vaultKey) {
    localStorage.removeItem(TOLD_KEY);
  }
});
