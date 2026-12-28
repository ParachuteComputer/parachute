import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { Bar } from "../ui/Bar";
import { useKey } from "../key/key";
import { acceptWithCode, acceptWithKey, inviteLevel, joinInvite, lookInvite, parseInviteLink, signInHubFor } from "../vault/sharing";
import { ownedAt, OwnedHere, startShared, startSignIn, signInWords } from "../vault/signInFlow";
import { inShell } from "../vault/oauth";
import { hostedNow, readHosted } from "../vault/hosted";
import { onCloud } from "../vault/onCloud";
import type { InviteView } from "../services/native";
import { goTo } from "../vault/hubPage";
import { openLinkOut } from "../shell/device";
import { originOf } from "../vault/store";
import { registerVaultForgetter } from "../vault/forget";
import { isVaultName } from "../vault/address";

const hostOf = (hub: string) => hub.replace(/^https?:\/\//, "");
/** Is the invite's Parachute really Parachute Cloud? By its address (or the Cloud serving this page), never by what the
 *  invite says of itself: any hub can answer `join: "email"`. */
const isCloud = (hub: string) => originOf(hub) === "https://my.parachute.computer"
  || onCloud({ issuer: signInHubFor(hub, hostedNow()?.hub ?? null, window.location.origin) });
const placeName = (hub: string) => (isCloud(hub) ? "Parachute Cloud" : hostOf(hub));

const MAILED_KEY = "parachute.invite.mailed.v1";
function readMailed(code: string): string | null {
  try {
    const raw = JSON.parse(sessionStorage.getItem(MAILED_KEY) ?? "null") as { code?: unknown; email?: unknown } | null;
    return raw && raw.code === code && typeof raw.email === "string" ? raw.email : null;
  } catch { return null; }
}
function writeMailed(code: string, email: string | null) {
  try {
    if (email) sessionStorage.setItem(MAILED_KEY, JSON.stringify({ code, email }));
    else sessionStorage.removeItem(MAILED_KEY);
  } catch { /* this page only */ }
}

registerVaultForgetter("invite-mailed", (scope) => {
  if (scope.isLastVaultOnDevice && typeof sessionStorage !== "undefined") sessionStorage.removeItem(MAILED_KEY);
});
/** Why an invite isn't opened where its vault is held as the owner's: a guest's sign-in would take that one's place. */
function ownerWords(vault: string, invite: InviteView, accepted: boolean): string {
  const who = invite.email || invite.name || "someone else", shell = inShell(), here = shell ? "device" : "browser";
  if (accepted) return `The invite is accepted, but this ${here} is signed in as ${vault}'s owner, and opening it here would replace that. Sign in as ${who} ${shell ? "on another device" : "in another browser"}.`;
  return `This ${here} is signed in as ${vault}'s owner. ${shell ? `Accept the invite as ${who} on another device` : `Open the invite in a private window or another browser to try it as ${who}`}.`;
}
type Held = InviteView & { hub: string; code: string };

/** The Parachute an invite's vault is opened through (sharing.ts signInHubFor), once this page's own is read. */
const hubOf = async (invite: Held) => signInHubFor(invite.hub, (await readHosted().catch(() => null))?.hub ?? null, window.location.origin);

/** The invite in this page's own address (`/invite#<code>`, the link Parachute Cloud mails), else null. */
function fromAddress(): { hub: string; code: string } | null {
  if (typeof window === "undefined" || window.location.pathname.replace(/\/+$/, "") !== "/invite") return null;
  return parseInviteLink(window.location.href);
}

/** Accept an invite to someone's vault (docs/design/SHARING.md). Two kinds:
 *  - by email, as Parachute Cloud's are: the mailed link opens this page; Join mails the invited address a code; the
 *    code lets them in (no password, no app, no key), and their vault opens.
 *  - a box's, by link: paste it, read who and what, Accept; your key signs the acceptance, then the usual sign-in. */
export default function AcceptInvite() {
  const key = useKey();
  const [link, setLink] = useState("");
  const [invite, setInvite] = useState<Held | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const [busy, setBusy] = useState(false);
  // accepted already (the sign-in after it is what's left): Accept again would find the invite used
  const [accepted, setAccepted] = useState(false);
  // an accept that failed without the hub's answer may have gone through: then a second one finds the invite used
  const [unsure, setUnsure] = useState(false);
  // Cloud's: the address the code was mailed to, once Join was pressed; and the code typed
  const [mailed, setMailed] = useState<string | null>(null);
  const [signin, setSignin] = useState("");
  // the Parachute serving this page, once read: whether an invite on this page's own address is Parachute Cloud's
  const [, setHosted] = useState(hostedNow);
  useEffect(() => { void readHosted().then(setHosted, () => undefined); }, []);

  async function lookAt(at: { hub: string; code: string }) {
    setBusy(true); setError(null); setExpired(false);
    try {
      const v = await lookInvite(at.hub, at.code);
      if (!v) { setExpired(true); setError("That invite isn't open: it may be used, taken back or past its date. Ask for a new one."); }
      else {
        setInvite({ ...v, ...at });
        if (v.join === "email") setMailed(readMailed(at.code));
      }
    } catch (x) { setError(x instanceof Error ? x.message : "That Parachute didn't answer."); } finally { setBusy(false); }
  }

  // opened from the mailed link: read it at once (reading changes nothing; Join and the code are buttons)
  useEffect(() => { const at = fromAddress(); if (at) void lookAt(at); }, []);

  async function read(e: FormEvent) {
    e.preventDefault();
    const at = parseInviteLink(link);
    if (!at) { setError("That isn't an invite link. It looks like https://their-parachute.example/invite#…"); return; }
    await lookAt(at);
  }

  async function join() {
    if (!invite) return;
    setBusy(true); setError(null);
    try {
      if (await ownedAt(await hubOf(invite), invite.vault)) { setError(ownerWords(invite.vault, invite, false)); return; }
      const { email } = await joinInvite(invite.hub, invite.code);
      setMailed(email);
      writeMailed(invite.code, email);
    } catch (x) { setError(signInWords(x)); } finally { setBusy(false); }
  }

  async function openWithCode(e: FormEvent) {
    e.preventDefault();
    if (!invite) return;
    setBusy(true); setError(null);
    try {
      const hub = await hubOf(invite);
      if (!accepted && await ownedAt(hub, invite.vault)) { setBusy(false); setError(ownerWords(invite.vault, invite, false)); return; }
      // accepted on the invite's own origin, where Cloud keeps a person's sign-in (my., or staging's one origin); the
      // vault is then opened through the Parachute that origin names (cloud.'s descriptor), whose sign-in finds them
      const r = accepted ? null : await acceptWithCode(invite.hub, invite.code, signin.replace(/\s+/g, ""));
      // (what the accept gave is the invite from here on: a sign-in that fails is tried again for that vault and level)
      const got: Held = r ? { ...invite, vault: r.vault ?? invite.vault, can: r.can ?? invite.can } : invite;
      if (r) { setAccepted(true); setInvite(got); writeMailed(invite.code, null); }
      // in: the vault opens, as someone else's, at the level the invite gave (on Cloud's own page the code has
      // signed this browser in; elsewhere Cloud's sign-in page asks for it)
      // (the name becomes the sign-in's scope: only a vault's name goes there)
      if (!isVaultName(got.vault)) throw new Error("That invite names its vault in a way Parachute can't open. Ask for a new one.");
      const next = await startShared(hub, got.vault, inviteLevel(got.can));
      await goTo(next.go);
    } catch (x) {
      setBusy(false);
      const r = x as { code?: string; message?: string };
      if (x instanceof OwnedHere) { setError(ownerWords(x.vault, invite, true)); return; }
      setError(r?.code === "bad_code" ? "That code didn't work. Check the newest mail, or ask for a new code." : signInWords(x));
    }
  }

  async function accept() {
    if (!invite) return;
    setBusy(true); setError(null);
    try {
      let targetVault = invite.vault;
      if (!accepted) {
        if (await ownedAt(invite.hub, invite.vault)) { setBusy(false); setError(ownerWords(invite.vault, invite, false)); return; }
        const done = await acceptWithKey(invite.hub, invite.code);
        if (!done) { setBusy(false); setError("Accepting is signed with your key: open Parachute on your phone or Mac and accept it there."); return; }
        targetVault = isVaultName(done.vault) ? done.vault : invite.vault;
        setAccepted(true);
        setInvite({ ...invite, vault: targetVault, can: done.can || invite.can });
      }
      // in: now the usual sign-in to their Parachute, as someone else's, with the key when this device has one,
      // targeting the invited vault directly so multi-vault hubs open it instead of whichever vault sorts first
      const next = await startSignIn(invite.hub, "theirs", !!key, targetVault);
      if ("pick" in next) { window.location.assign(`/add?hub=${encodeURIComponent(invite.hub)}`); return; }
      await goTo(next.go);
    } catch (x) {
      setBusy(false);
      const r = x as { code?: string; message?: string };
      if (x instanceof OwnedHere) { setError(ownerWords(x.vault, invite, true)); return; }
      if (!accepted && r?.code === "no_invite" && unsure) {
        // most likely the first try went through and only its answer was lost: go on to the sign-in, which will tell
        setAccepted(true);
        setError("It may already have gone through. Sign in to see.");
        return;
      }
      if (!accepted && r?.code !== "no_invite") setUnsure(true);
      setError(typeof r?.code === "string" && typeof r.message === "string" ? r.message : signInWords(x));
    }
  }

  const byEmail = invite?.join === "email";
  const changes = inviteLevel(invite?.can) === "write";
  // read only: there are no changes of theirs to name
  const gives = `You can ${changes ? "read and change" : "read"} everything in it`;
  return (
    <main className="screen">
      <Bar title={byEmail ? "An invite" : "Accept an invite"} back="/" />
      {!invite ? (fromAddress() ? <section className="card stack" aria-label="The invite">
        {error ? <p className="error" role="alert">{error}</p> : <p>Reading the invite…</p>}
        {expired && <p><Link className="secondary" to="/">Already joined? Open Parachute</Link></p>}
      </section> : <form className="card stack" onSubmit={read}>
        <label className="field">
          <span>The invite link</span>
          <input type="url" inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="https://their-parachute.example/invite#…"
            value={link} onChange={(e) => setLink(e.target.value)} aria-invalid={!!error} aria-describedby={error ? "accept-error" : undefined} />
        </label>
        {error && <p className="error" id="accept-error" role="alert">{error}</p>}
        {expired && <p><Link className="secondary" to="/">Already joined? Open Parachute</Link></p>}
        <button className="primary" type="submit" disabled={busy || !link.trim()}>{busy ? "Reading it…" : "Read the invite"}</button>
      </form>) : byEmail ? <section className="card stack" aria-label="The invite">
        <p className="lead">{invite.from ?? "Someone"} invites you to <strong>{invite.vault}</strong>, a vault on {placeName(invite.hub)}.</p>
        <p>{changes ? `${gives}. ${invite.from ?? "Its owner"} can end your access any time.`
          : `${gives}, and ${invite.from ?? "its owner"} can end your access any time.`}</p>
        {changes && invite.name && <p>You'll appear as {invite.name} here.</p>}
        {inShell() ? <>
          <p>Open this invite in your browser for now: {isCloud(invite.hub) ? "on Parachute Cloud, " : ""}a vault shared with you opens there.</p>
          <button className="primary" type="button" onClick={() => void openLinkOut(`${invite.hub}/invite#${invite.code}`).catch(() => undefined)}>Open in browser</button>
        </>
          : !mailed ? <>
            {error && <p className="error" role="alert">{error}</p>}
            <button className="primary" type="button" disabled={busy} onClick={() => void join()}>{busy ? "Sending…" : `Join as ${invite.email}`}</button>
            <p className="small">{isCloud(invite.hub) ? `We mail a code to ${invite.email}. No password, no app, and it's free.`
              : `${hostOf(invite.hub)} mails a code to ${invite.email}.`}</p>
          </> : <form className="stack" onSubmit={openWithCode}>
            {/* (once accepted the code is used: only the sign-in is left) */}
            {!accepted && <label className="field">
              <span>The code {isCloud(invite.hub) ? "we" : hostOf(invite.hub)} mailed to {mailed}</span>
              <input inputMode="numeric" autoComplete="one-time-code" placeholder="123 456" value={signin} onChange={(e) => setSignin(e.target.value)}
                aria-invalid={!!error} aria-describedby={error ? "code-error" : undefined} />
            </label>}
            {error && <p className="error" id="code-error" role="alert">{error}</p>}
            <button className="primary" type="submit" disabled={busy || (!accepted && signin.replace(/\s+/g, "").length !== 6)}>{busy ? "Opening…" : `Open ${invite.vault}`}</button>
            {!accepted && <button className="secondary" type="button" disabled={busy} onClick={() => void join()}>Send a new code</button>}
          </form>}
      </section> : <section className="card stack" aria-label="The invite">
        <p className="lead">{invite.from ?? "Someone"} invites you to <strong>{invite.vault}</strong>, a vault on {placeName(invite.hub)}.</p>
        <p>{gives}{invite.from ? `, and ${invite.from} can end your access any time` : ""}.</p>
        {changes && invite.name && <p>You'll appear as {invite.name} here.</p>}
        {error && <p className="error" role="alert">{error}</p>}
        {accepted
          ? <button className="primary" type="button" disabled={busy} onClick={() => void accept()}>{busy ? "Signing in…" : `Sign in to ${hostOf(invite.hub)}`}</button>
          : <>
            <button className="primary" type="button" disabled={busy} onClick={() => void accept()}>{busy ? "Accepting…" : "Accept"}</button>
            <button className="secondary" type="button" disabled={busy} onClick={() => { setInvite(null); setError(null); }}>Not now</button>
          </>}
      </section>}
    </main>
  );
}
