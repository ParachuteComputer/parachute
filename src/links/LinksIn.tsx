// Links into the app. In the shell, the deep-link plugin hands over `parachute://open?url=…` (at a cold start, and
// whenever one is tapped while the app runs). Every link goes through one screen, /open-link?url=<link>, which opens
// the note (or the applet, for an applet's address) when this device holds that vault, on that hub or where a hosted
// vault lives, and otherwise shows why, with a Copy button. The app never
// sends a link back out. A link opens the note's route with no tap mark: an applet it leads to waits, stopped.
// The link the app was started with is handled once: a reload or a return to the app doesn't open it again (a return
// after Android killed the process too: MainActivity drops the old intent), and a fresh tap of the same link does.
// On desktop a link opens the app from cold when the app is installed from its .deb (which registers the scheme; an
// AppImage registers nothing); a second link while it runs starts a second window (no single-instance plugin in step 1).
// The return from Techne's own sign-in page (`computer.parachute:/techne/callback`, services/techneOauth.ts) is no note
// to open: it goes to Rust, which checks it, and the screen stays where the person was. So does the return from an
// applet's server (`computer.parachute:/oauth/callback`, services/oauth.ts).
import { useEffect, useRef } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { inShell } from "../vault/oauth";
import { listVaults } from "../vault/store";
import { parseLinkIn } from "./parse";
import { holds, hrefIn } from "./resolve";
import { Bar } from "../ui/Bar";
import { registerVaultForgetter } from "../vault/forget";
import { toast } from "../kit/screen";

export const HANDLED_KEY = "parachute.links.handled";

registerVaultForgetter("links-handled", (scope) => {
  if (typeof sessionStorage === "undefined") return;
  const raw = sessionStorage.getItem(HANDLED_KEY);
  if (!raw) return;
  if (scope.isLastVaultOnDevice || raw.includes(scope.origin) || raw.includes(scope.vaultName) || raw.includes(scope.vaultKey)) {
    sessionStorage.removeItem(HANDLED_KEY);
  }
});
/** Where a link goes: a notification's tap (parachute://notify, services/notify.ts) to the applet at that message;
 *  anything else to /open-link, which says what it is or why not. */
export const openLinkPath = (raw: string) => notifyPath(raw) ?? `/open-link?url=${encodeURIComponent(raw)}`;

import { notifyPath } from "../services/notifyLink";
import { isTechneReturn, takeTechneReturn } from "../services/techneOauth";
import { followRevokes, isOauthReturn, takeOauthReturn } from "../services/oauth";

type Plugin = { getCurrent(): Promise<string[] | null>; onOpenUrl(cb: (urls: string[]) => void): Promise<() => void> };

/** What is kept of a link to know it was handled: the link, but a sign-in's return without its code. */
const markOf = (u: string) => (isTechneReturn(u) || isOauthReturn(u) ? `${u.split("?")[0]}?state=${new URL(u).searchParams.get("state") ?? ""}` : u);

/** Wire the shell's links to the app. `plugin`, `store`, `techne` and `oauth` are for tests; the shell's own otherwise. A
 *  sign-in's return goes to `techne` or `oauth` (Rust checks it); what it says back, when it went wrong, to `said`. */
export function listenForLinks(go: (path: string) => void, plugin?: Plugin, store: Pick<Storage, "getItem" | "setItem"> = sessionStorage,
  techne: (url: string) => Promise<{ ok: boolean; message: string | null }> = takeTechneReturn, said: (message: string) => void = () => {},
  oauth: (url: string) => Promise<{ ok: boolean; message: string | null }> = takeOauthReturn): () => void {
  let stop: (() => void) | undefined, gone = false;
  const take = (u: string) => {
    const back = isTechneReturn(u) ? techne : isOauthReturn(u) ? oauth : null;
    if (back) { void back(u).then((r) => { if (!r.ok && r.message) said(r.message); }).catch(() => {}); return; }
    go(openLinkPath(u));
  };
  void (async () => {
    const p: Plugin = plugin ?? (await import("@tauri-apps/plugin-deep-link"));
    const start = (await p.getCurrent().catch(() => null))?.[0];
    const startedAt = Date.now();
    if (start && store.getItem(HANDLED_KEY) !== markOf(start)) { store.setItem(HANDLED_KEY, markOf(start)); if (!gone) take(start); }
    const un = await p.onOpenUrl((urls) => {
      const u = urls[0];
      if (!u || gone) return;
      // some platforms also send the start link as an event: the same link within moments of starting is that, not a tap
      if (u === start && Date.now() - startedAt < 3000) return;
      store.setItem(HANDLED_KEY, markOf(u));
      take(u);
    });
    if (gone) un(); else stop = un;
  })();
  return () => { gone = true; stop?.(); };
}

/** Mounted once at the root, in the shell only. */
export function LinksIn() {
  const nav = useNavigate();
  // subscribe once: useNavigate's function changes with every navigation, and a link arriving while re-subscribing
  // would be lost
  const navRef = useRef(nav);
  navRef.current = nav;
  // the browser tests' way to bring a sign-in's return back (services/e2eNative.ts); in no other build
  useEffect(() => { if (import.meta.env.VITE_E2E_SIGNER === "1") (window as unknown as { __parachuteE2EReturn: typeof takeOauthReturn }).__parachuteE2EReturn = takeOauthReturn; }, []);
  // an applet revoked anywhere is signed out of its servers
  useEffect(() => { if (inShell()) followRevokes(); }, []);
  useEffect(() => (inShell() ? listenForLinks((path) => navRef.current(path), undefined, sessionStorage, takeTechneReturn, (m) => toast(m, { error: true })) : undefined), []);
  return null;
}

/** /open-link?url=… : open the note, or say why not. */
export default function OpenLink() {
  const [params] = useSearchParams();
  const nav = useNavigate();
  const raw = params.get("url") ?? "";
  const parsed = parseLinkIn(raw);
  // the vault the address names: by its hub, or by where a hosted vault lives
  const rec = parsed.ok ? (listVaults().find((r) => holds(r, parsed.issuer, parsed.vault)) ?? null) : null;
  useEffect(() => { if (parsed.ok && rec) nav(hrefIn(rec.key, parsed.note, parsed.applet), { replace: true }); }, [raw]); // eslint-disable-line react-hooks/exhaustive-deps
  if (parsed.ok && rec) return null;
  const why = !parsed.ok ? parsed.reason : `This device doesn't hold the ${parsed.vault} vault on ${new URL(parsed.issuer).host}.`;
  return (
    <main className="screen">
      <Bar title="Can't open this link" back="/" deadEnd />
      <section className="card" role="alert">
        <p>{why}</p>
        <p className="link-raw"><code>{raw.slice(0, 300)}{raw.length > 300 ? "…" : ""}</code></p>
        <div className="grant-actions">
          {parsed.ok && <Link className="quiet-button" to="/add">Add a Parachute</Link>}
          <button type="button" className="quiet-button" onClick={() => void navigator.clipboard?.writeText(raw)}>Copy</button>
        </div>
      </section>
    </main>
  );
}
