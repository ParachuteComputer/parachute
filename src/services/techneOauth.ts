// Techne's own sign-in page, from the web side (src-tauri/src/techne_oauth.rs, docs/design/TECHNE.md): Rust starts it
// (PAR, PKCE, DPoP), opens the system browser, takes the return link, and holds the tokens sealed. This side only waits
// for the return the person's browser hands back (`computer.parachute:/techne/callback`, src/links/LinksIn.tsx), and
// asks Rust to make each call. It never sees a token or a DPoP key.
import type { HttpService } from "../applet/services";

export type TechneSigned = { subject: string; sub: string; handle: string | null; scope: string };
export type TechneAnswer = { status: number; body: unknown };
/** How Rust refused: `needs_sign_in` (none kept, or Techne asked again), `needs_scope` (a write not yet signed in for),
 *  `no_return` (an AppImage can't take the return), `cancelled`, `expired`, `not_ours`, `wrong_issuer`, `wrong_account`… */
export class TechneSignInError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

export const TECHNE_RETURN = "computer.parachute:/techne/callback";
/** Is this link the return from Techne's sign-in page (and not one to open as a note)? */
export function isTechneReturn(raw: string): boolean {
  try { const u = new URL(raw); return u.protocol === "computer.parachute:" && u.pathname === "/techne/callback" && !u.host; } catch { return false; }
}

type Invoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
let invokeFor: Invoke | null = null;
const call: Invoke = async (cmd, args) => (invokeFor ?? (await import("@tauri-apps/api/core")).invoke)(cmd, args);
/** For tests: answer the native calls. */
export function setTechneInvoke(f: Invoke | null) { invokeFor = f; }

const asError = (e: unknown) => {
  const o = (e && typeof e === "object" ? e : {}) as { code?: unknown; message?: unknown };
  return new TechneSignInError(typeof o.code === "string" ? o.code : "failed", typeof o.message === "string" ? o.message : String(e));
};

/** A sign-in lasts as long as its `state` does in Rust: ten minutes. */
const TTL_MS = 10 * 60 * 1000;
const waiting = new Map<string, { resolve: (s: TechneSigned) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
const programs = (services: readonly HttpService[]) => services.map((s) => s.program);

/** Sign this applet in on Techne's own page, for these services (one session: their scopes together). Resolves when
 *  the person comes back from the browser and Rust has checked the return. */
export async function signInOnTechne(subject: string, services: readonly HttpService[]): Promise<TechneSigned> {
  if (!services.length) throw new TechneSignInError("bad_service", "nothing to sign in for");
  const state = await call<string>("techne_oauth_begin", { subject, xrpc: services[0].url, services: programs(services) }).catch((e) => { throw asError(e); });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { waiting.delete(state); reject(new TechneSignInError("expired", "The sign-in wasn't finished within ten minutes. Start it again.")); }, TTL_MS);
    waiting.set(state, { resolve, reject, timer });
  });
}

/** Stop waiting for every sign-in started here (Not now, or the screen closed). Rust's own `state` still ends on time. */
export function stopWaiting() {
  for (const [s, w] of waiting) { clearTimeout(w.timer); w.reject(new TechneSignInError("cancelled", "The sign-in was stopped.")); waiting.delete(s); }
}

/** The return link, handed to Rust. A return nobody waits for (the app restarted meanwhile, or a replay) is said back
 *  in words, never taken. */
export async function takeTechneReturn(url: string): Promise<{ ok: boolean; message: string | null }> {
  type Finished = { state: string | null; ok: boolean; code: string | null; message: string | null; signed: TechneSigned | null };
  const f = await call<Finished>("techne_oauth_finish", { url }).catch((e) => { const x = asError(e); return { state: null, ok: false, code: x.code, message: x.message, signed: null }; });
  const w = f.state ? waiting.get(f.state) : undefined;
  if (w && f.state) {
    waiting.delete(f.state); clearTimeout(w.timer);
    if (f.ok && f.signed) w.resolve(f.signed); else w.reject(new TechneSignInError(f.code ?? "failed", f.message ?? "Techne didn't sign you in."));
  }
  return { ok: f.ok, message: f.ok ? null : f.message };
}

/** One call to Techne on the session Rust keeps for this applet. */
export async function techneCall(subject: string, service: HttpService, method: "GET" | "POST", path: string, body?: string): Promise<TechneAnswer> {
  return call<TechneAnswer>("techne_oauth_call", { subject, xrpc: service.url, service: service.program, method, path, body: body ?? null }).catch((e) => { throw asError(e); });
}

export const techneStatus = (subject: string, services: readonly HttpService[]) =>
  services.length ? call<TechneSigned | null>("techne_oauth_status", { subject, xrpc: services[0].url, services: programs(services) }) : Promise.resolve(null);

/** Sign every applet out of Techne on this device: deleted here first, then Techne asked to end each. */
export const techneSignOutAll = () => call<{ signedOut: number; notRevoked: number; notDeleted: number }>("techne_oauth_sign_out_all").catch((e) => { throw asError(e); });
