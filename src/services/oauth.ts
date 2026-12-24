// An applet's `oauth2` service, from the web side (src-tauri/src/oauth2.rs, docs/design/SERVICES.md "Signing in with
// OAuth"): Rust starts the sign-in, opens the server's own page in the system browser, checks the return and keeps the
// token sealed. This side only waits for the return link, and never sees a token, a code's exchange or a key.
import { deviceGrants } from "../applet/grants";
import { hostWords, type HttpService } from "../applet/services";
import { toast } from "../kit/screen";
import { knownHubs } from "./hubs";
import { nativeNow, type NativeError } from "./native";
import { signInWait } from "./signInWait";

/** How Rust refused: `needs_sign_in`, `wrong_server` (the issuer isn't for this server), `no_iss` (it doesn't name itself
 *  on the return), `wrong_issuer`, `not_ours`, `expired`, `cancelled`, `techne`, `hub_…`, `unreachable`… */
export class SignInError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}
const asError = (e: unknown) => {
  if (e instanceof SignInError) return e;
  const o = (e && typeof e === "object" ? e : {}) as Partial<NativeError>;
  return new SignInError(typeof o.code === "string" ? o.code : "failed", typeof o.message === "string" ? o.message : String(e));
};

/** Said where there is no app to keep a sign-in: a browser tab. */
export const OPEN_THE_APP = "Open Parachute's app on this device to sign in. A browser tab can't keep a sign-in safely.";

/** Is this link a server's sign-in page sending the person back? (An AppImage gets it on its own loopback.) */
export function isOauthReturn(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.pathname === "/oauth/callback" && ((u.protocol === "computer.parachute:" && !u.host) || (u.protocol === "http:" && u.hostname === "127.0.0.1" && !!u.port));
  } catch { return false; }
}

/** The host whose page a service signs in on, as its card names it. */
export const signInHost = (s: HttpService) => hostWords({ kind: "http", url: s.oauth?.issuer ?? s.url });

const wait = signInWait<void>((code, message) => new SignInError(code, message));
// the sign-in under way for each applet's service, from the press on: how to stop it
const going = new Map<string, () => void>();
const keyOf = (subject: string, s: HttpService) => `${subject}\u0000${s.id}`;
/** Stop this one, still starting or in the browser: no page opens, and nothing that comes back is taken. */
export const stopSignIn = (subject: string, service: HttpService) => going.get(keyOf(subject, service))?.();

/** Sign this applet in to this service. Resolves when the person is back from the browser and Rust has kept it. A new
 *  one for the same service stops the one before (Rust keeps one, too). */
export async function signInTo(subject: string, service: HttpService): Promise<void> {
  const key = keyOf(subject, service), press = crypto.randomUUID();
  going.get(key)?.();
  let state: string | null = null, halt = () => {};
  const stopped = new Promise<never>((_, reject) => { halt = () => reject(new SignInError("cancelled", "The sign-in was stopped.")); });
  const stop = () => {
    going.delete(key); wait.take(state); halt();
    void nativeNow().then((n) => n?.oauthStop(press)).catch(() => {});
  };
  going.set(key, stop);
  const work = (async () => {
    const native = await nativeNow();
    if (!native) throw new SignInError("no_app", OPEN_THE_APP);
    state = await native.oauthBegin(press, subject, service, knownHubs()).catch((e: unknown) => { throw asError(e); });
    if (going.get(key) === stop) await wait.until(state);
  })();
  try { await Promise.race([stopped, work]); }
  finally { work.catch(() => {}); if (going.get(key) === stop) going.delete(key); }
}

/** The return link, handed to Rust. `message`: why it wasn't taken, when no one here waits to be told. */
export async function takeOauthReturn(url: string): Promise<{ ok: boolean; message: string | null }> {
  const native = await nativeNow();
  if (!native) return { ok: false, message: OPEN_THE_APP };
  const f = await native.oauthFinish(url).catch((e: unknown) => { const x = asError(e); return { state: null, ok: false, code: x.code, message: x.message }; });
  const w = wait.take(f.state);
  const message = f.message ?? "The server didn't sign you in.";
  if (f.ok) w?.resolve(); else w?.reject(new SignInError(f.code ?? "failed", message));
  return { ok: f.ok, message: f.ok || w ? null : message };
}

/** What a sign-out says when the server didn't confirm: it is gone from here, and where the person can end it. */
export const notConfirmed = (hosts: readonly string[]) => {
  const named = [...new Set(hosts.filter(Boolean))];
  return `Signed out on this device, but ${named.join(" and ") || "the server"} didn't confirm it. To be sure it has ended, sign this device out on your account page there.`;
};

let followed = false;
/** An applet no longer allowed here, however it was revoked (its menu, Settings, a vault signed out of), is signed out of
 *  its servers. Its sign-in for an older declaration goes when it next opens (services.rs `open`), and Rust says so when a
 *  server didn't confirm that (`oauth-unconfirmed`, oauth2.rs). */
export function followRevokes() {
  if (followed) return;
  followed = true;
  void import("@tauri-apps/api/event").then(({ listen }) => listen<unknown>("oauth-unconfirmed", (e) => {
    if (Array.isArray(e.payload)) toast(notConfirmed(e.payload.filter((h): h is string => typeof h === "string")), { error: true });
  })).catch(() => {});
  const grants = deviceGrants();
  let before = new Set(grants.subjects());
  grants.onChange(() => {
    const now = new Set(grants.subjects());
    const gone = [...before].filter((s) => !now.has(s));
    before = now;
    for (const s of gone) void nativeNow().then((n) => n?.oauthForget(s, [])).then((left) => { if (left?.length) toast(notConfirmed(left), { error: true }); }, () => toast("A sign-in of an applet you revoked couldn't be removed from this device. Restart Parachute and revoke it again.", { error: true }));
  });
}
