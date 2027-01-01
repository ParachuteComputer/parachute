import { takeWanted } from "../links/wanted";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { Bar } from "../ui/Bar";
import { dropPending, inShell, peekPending, PendingApprovalError } from "../vault/oauth";
import { finishStep, signInWords, type FirstVault as First, type VaultPick } from "../vault/signInFlow";
import FirstVault from "./FirstVault";
import PickVaults from "./PickVaults";
import { afterSignIn, listWaiting } from "../shell/parachutes";
import { homeVault } from "../shell/frameSource";
import { listVaults } from "../vault/store";
import { hostedNow } from "../vault/hosted";
import { CLOUD, CLOUD_NAME } from "../vault/parachute";
import { markTap } from "../open/mark";
import { goTo } from "../vault/hubPage";
import { openLinkOut } from "../shell/device";
import { registerVaultForgetter } from "../vault/forget";

/** The sign-ins whose return this tab took (their `state`), this session: a return page reached again (Back, after the
 *  app moved on from it) goes into the app, never to "This sign-in has expired or was already used" (T-476 walk: Back
 *  on a phone landed there, as if signed out). */
const USED_KEY = "parachute.oauth.used.v1";
const usedHere = (state: string) => { try { return (JSON.parse(sessionStorage.getItem(USED_KEY) ?? "[]") as unknown[]).includes(state); } catch { return false; } };
const markUsed = (state: string) => { try { const was = JSON.parse(sessionStorage.getItem(USED_KEY) ?? "[]") as unknown; sessionStorage.setItem(USED_KEY, JSON.stringify([...(Array.isArray(was) ? was : []), state].slice(-10))); } catch { /* this page only */ } };

registerVaultForgetter("oauth-used", (scope) => {
  if (scope.isLastVaultOnDevice && typeof sessionStorage !== "undefined") sessionStorage.removeItem(USED_KEY);
});

/** Where the hub sends the person back: after a sign-in's listing, on to the consent for one vault (or a pick first);
 *  after a vault's consent, to the launcher, or back where the ask came from (an applet's Allow, a change that needed
 *  write, the launcher's Open). */
export default function OAuthCallback() {
  const [params] = useSearchParams();
  const nav = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [cloudBrowser, setCloudBrowser] = useState<string | null>(null);
  // the page of a door on the person's own Cloudflare, where they make their first vault
  const [ownPage, setOwnPage] = useState<string | null>(null);
  const [approve, setApprove] = useState<string | null>(null);
  const [saying, setSaying] = useState("Finishing the sign-in…");
  const [back, setBack] = useState<string | null>(null);
  const [pick, setPick] = useState<VaultPick | null>(null);
  const [first, setFirst] = useState<First | null>(null);
  const once = useRef(false);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    if (once.current) return;
    once.current = true;
    const code = params.get("code"), state = params.get("state"), denied = params.get("error");
    const pending = peekPending(state);
    const cloud = pending?.parachute.door === "cloud" || pending?.issuer === CLOUD || params.get("iss") === CLOUD || !!hostedNow()?.cloud;
    // Cloud's own address unless the pending sign-in is to Cloud by another (https) address: never some other hub's
    const cloudUrl = pending?.parachute.door === "cloud" && pending.parachute.hub?.startsWith("https://") ? pending.parachute.hub : CLOUD;
    // where the ask came from: the way back after a no, too
    // (with no vault held there is nowhere inside to go back to: the first screen)
    const from = listVaults().length ? pending?.back ?? null : null;
    setBack(from);
    if (denied) {
      if (pending) dropPending(state);
      if (denied === "invalid_scope" && cloud && inShell()) {
        setCloudBrowser(cloudUrl);
        setError("Parachute Cloud opens a vault shared with you in the browser for now.");
      } else {
        setError(denied === "access_denied" ? "You said no on your Parachute. Nothing changed."
          : "Your Parachute stopped the sign-in. Nothing changed.");
      }
      return;
    }
    if (!code || !state) { setError("This page needs a sign-in from your Parachute."); return; }
    // taken here before: the app moved on from this page, and Back brought it here again
    if (usedHere(state)) { nav(listVaults().length || hostedNow()?.cloud ? "/" : "/add", { replace: true }); return; }
    // a return of the sign-in this tab started is taken now, whatever comes of it (its code is used up); one that isn't
    // (another tab's, a stale one) says why each time
    if (peekPending(state)) markUsed(state);
    finishStep(code, state, params.get("iss")).then(async (next) => {
      if ("pick" in next) { setPick(next.pick); return; }
      // left before the answer came: the first-vault step never shows, so its token is ended here
      if ("first" in next) { if (!live.current) void next.first.end(); else setFirst(next.first); return; }
      // on to the hub's next ask in place of this page, so Back never lands on it (its code is used)
      if ("go" in next) { setSaying("Asking your Parachute for your notes…"); await goTo(next.go, true); return; }
      setSaying(next.signIn ? "Signed in." : next.why === "manage" ? `You can manage who reaches ${next.done.vault}.` : `Parachute now ${next.done.scope.includes(`vault:${next.done.vault}:write`) ? "reads and changes" : "reads"} ${next.done.vault}.`);
      if (next.signIn) await afterSignIn(next.parachute.hub).catch(() => undefined);
      // the home may be written now: the person's list of Parachutes, waiting for that, goes there
      else if (next.why !== "manage" && next.done.key === homeVault()?.key && next.done.scope.includes(`vault:${next.done.vault}:write`)) await listWaiting().catch(() => undefined);
      // an applet allowed on its card, and then by the hub: it opens as after the Allow tap (the tap was the person's,
      // and this return is the one their Allow started: its state was this app's, used once)
      if (next.why === "allow" && next.back) markTap(new URL(next.back, window.location.origin).pathname);
      // the address they came for, when a link led to a vault this device didn't hold yet (links/wanted.ts): it
      // arrives with no tap mark, so an applet there waits, stopped, as for any link from outside
      // (taken on every finished return, also one that goes elsewhere: a kept address never waits for a later sign-in)
      const wanted = takeWanted((key) => listVaults().some((v) => v.key === key));
      nav(next.back ?? wanted ?? "/", { replace: true });
    }).catch((e: unknown) => {
      // a return that didn't finish (a state that doesn't match, another issuer): its code leaves the address bar, so
      // it isn't kept in history or shared with a copied address
      try { window.history.replaceState(window.history.state, "", window.location.pathname); } catch { /* left as it is */ }
      if (e instanceof PendingApprovalError) setApprove(e.approveUrl);
      else {
        const msg = e instanceof Error ? e.message : "The sign-in didn't finish.";
        if (cloud && inShell() && /in your browser|Parachute Cloud's website/i.test(msg)) setCloudBrowser(cloudUrl);
        // (its /console, where its account is served, as AccountSettings finds Cloud's: vaults are made there)
        else if (/on your Parachute's own page/.test(msg) && pending?.parachute.accountMcp.startsWith("https://")) setOwnPage(`${new URL(pending.parachute.accountMcp).origin}/console`);
        setError(msg);
      }
    });
  }, [params, nav]);
  return (
    <main className="screen">
      <Bar title={first ? "Your first vault" : "Signing in"} back="/" deadEnd />
      {first ? <section className="card stack"><FirstVault first={first} onCancel={() => nav("/", { replace: true })} onError={(e) => { setFirst(null); setError(signInWords(e)); }} /></section> : pick ? <section className="card stack"><PickVaults pick={pick} onCancel={() => nav(`/add?hub=${encodeURIComponent(pick.hub)}`, { replace: true })} onError={(e) => { setPick(null); setError(signInWords(e)); }} /></section> : <div className="card" role="status">
        {approve ? <>
          <p>Your Parachute hasn't approved this app yet. Approve it there, then sign in again.</p>
          <a className="primary" href={approve}>Approve on your Parachute</a>
        </> : error ? <>
          <p className="error" role="alert">{error}</p>
          {cloudBrowser && <p><button type="button" className="primary" onClick={() => void openLinkOut(cloudBrowser).catch(() => undefined)}>Open {CLOUD_NAME}</button></p>}
          {ownPage && <p><button type="button" className="primary" onClick={() => void openLinkOut(ownPage).catch(() => undefined)}>Open your Parachute</button></p>}
          {/* in this page's place: the screen they go to has no spent sign-in page behind its Back */}
          {back ? <Link to={back} state={error ? { error } : undefined} replace>Go back</Link> : listVaults().length ? <Link to="/applets" replace>Open your applets</Link> : <Link to={hostedNow()?.cloud ? "/" : "/add"} replace>Try again</Link>}
        </> : <p>{saying}</p>}
      </div>}
    </main>
  );
}
