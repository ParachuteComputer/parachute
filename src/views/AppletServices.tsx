// An allowed applet's servers on its settings line (docs/design/SERVICES.md): why its list was refused, if it was; a
// token for a `token` service, given here (never to the applet); signing in to and out of an `oauth2` one; and what the shell signed for it, as the native side
// wrote it down.
import { useEffect, useState } from "react";
import type { AppletEntry } from "../applet/discovery";
import { hostWords, type HttpService, type Service } from "../applet/services";
import { clearDismissedTokensNotice, dismissTokensNotice, isTokensBackupNotice, isTokensNoticeDismissed, nativeNow, type LogLine } from "../services/native";
import { notConfirmed, OPEN_THE_APP, signInHost, signInTo, stopSignIn } from "../services/oauth";

const when = (s: number) => new Date(s * 1000).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

function TokenFor({ subject, service }: { subject: string; service: Service }) {
  const [has, setHas] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [err, setErr] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const read = async () => {
    try {
      const n = await nativeNow();
      if (!n) { setHas(false); setNotice(null); return; }
      // Read the token file first so any corrupt file is recovered to a *.corrupt-* backup before tokensProblem() lists backups on disk.
      const ok = await n.tokenHas(subject, service);
      setHas(ok);
      const p = ok ? null : await n.tokensProblem?.().catch(() => null);
      setNotice(p && !isTokensNoticeDismissed(p) ? p : null);
    } catch {
      setHas(false);
      const n = await nativeNow().catch(() => null);
      const p = await n?.tokensProblem?.().catch(() => null) ?? null;
      setNotice(p && !isTokensNoticeDismissed(p) ? p : null);
    }
  };
  useEffect(() => { void read(); }, [subject, service.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const keep = async (token: string | null) => {
    setErr("");
    try { const n = await nativeNow(); if (!n) throw new Error("tokens are kept by the Parachute app on a device"); await n.tokenSet(subject, service, token); setValue(""); setOpen(false); await read(); }
    catch (e) { setErr(e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : "it wasn't kept"); }
  };
  const clearBackup = async () => {
    setErr("");
    try {
      const n = await nativeNow();
      if (!n?.tokensClearBackups) throw new Error("the backup couldn't be deleted here");
      await n.tokensClearBackups();
      clearDismissedTokensNotice();
      setNotice(null);
    } catch (e) { setErr(words(e)); }
  };
  return <div className="service-token">
    <span>{has ? `A token for ${hostWords(service)} is kept here.` : `It needs a token for ${hostWords(service)}.`}</span>{" "}
    {!open && <button type="button" className="quiet-button" onClick={() => setOpen(true)}>{has ? "Change it" : "Give it a token"}</button>}
    {has && !open && <button type="button" className="quiet-button" onClick={() => keep(null)}>Forget it</button>}
    {open && <form onSubmit={(e) => { e.preventDefault(); if (value.trim()) void keep(value.trim()); }}>
      <label>Token for {hostWords(service)} <input className="text-input" type="password" autoComplete="off" value={value} onChange={(e) => setValue(e.target.value)} /></label>
      <button type="submit" className="primary">Keep it</button> <button type="button" className="quiet-button" onClick={() => setOpen(false)}>Cancel</button>
      <p className="quiet">The app keeps it sealed on this device and adds it to this applet's requests. The applet never sees it.</p>
    </form>}
    {notice && <><p className="error" role="alert">{notice}</p>
      <button type="button" className="quiet-button" onClick={() => { dismissTokensNotice(notice); setNotice(null); }}>Dismiss</button>
      {isTokensBackupNotice(notice) && <>{" "}<button type="button" className="quiet-button" onClick={() => void clearBackup()}>Delete backup</button></>}</>}
    {err && <p className="error" role="alert">{err}</p>}
  </div>;
}

const words = (e: unknown) => (e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : "it didn't work");

/** An `oauth2` service: is this applet signed in there, and Sign in or Sign out. */
function SignInFor({ subject, service }: { subject: string; service: HttpService }) {
  const [has, setHas] = useState<boolean | "no app" | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const at = signInHost(service);
  const read = async () => {
    try {
      const n = await nativeNow();
      if (!n) { setHas("no app"); setNotice(null); return; }
      // Read the token file first so any corrupt file is recovered to a *.corrupt-* backup before tokensProblem() lists backups on disk.
      const ok = await n.oauthStatus(subject, service);
      setHas(ok);
      if (!ok) {
        const p = await n.tokensProblem?.().catch(() => null);
        setNotice(p && !isTokensNoticeDismissed(p) ? p : null);
      } else {
        setNotice(null);
      }
    } catch (e) {
      setHas(false);
      setSaid(words(e));
    }
  };
  useEffect(() => { void read(); }, [subject, service.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (f: () => Promise<string | null>) => {
    setSaid(null); setBusy(true);
    try { setSaid(await f()); } catch (e) { setSaid(words(e)); } finally { setBusy(false); await read(); }
  };
  const signOut = async () => {
    const n = await nativeNow(); if (!n) throw new Error(OPEN_THE_APP);
    const r = await n.oauthRevoke(subject, service);
    return r.remote ? null : notConfirmed([r.host]);
  };
  const clearBackup = async () => {
    setSaid(null);
    try {
      const n = await nativeNow();
      if (!n?.tokensClearBackups) throw new Error("the backup couldn't be deleted here");
      await n.tokensClearBackups();
      clearDismissedTokensNotice();
      setNotice(null);
    } catch (e) { setSaid(words(e)); }
  };
  if (has === null) return null;
  return <div className="service-token">
    <span role="status">{busy && !has ? `Finish signing in on ${at}'s page in your browser.` : has === true ? `Signed in to ${at}.` : `Not signed in to ${at}.`}</span>{" "}
    {has === "no app" ? <span className="quiet">{OPEN_THE_APP}</span>
      : has ? <button type="button" className="quiet-button" disabled={busy} onClick={() => void act(signOut)}>Sign out</button>
      : busy ? <button type="button" className="quiet-button" onClick={() => stopSignIn(subject, service)}>Stop waiting</button>
      : <button type="button" className="quiet-button" onClick={() => void act(() => signInTo(subject, service).then(() => null))}>Sign in</button>}
    {notice && <><p className="error" role="alert">{notice}</p>
      <button type="button" className="quiet-button" onClick={() => { dismissTokensNotice(notice); setNotice(null); }}>Dismiss</button>
      {isTokensBackupNotice(notice) && <>{" "}<button type="button" className="quiet-button" onClick={() => void clearBackup()}>Delete backup</button></>}</>}
    {said && <p className="error" role="alert">{said}</p>}
  </div>;
}

/** The applet's record changed since it was allowed here: the sign-ins kept are for the version that was, so the new
 *  one's are not offered before its card; what is kept can go. */
function SignInsBefore({ subject }: { subject: string }) {
  const [has, setHas] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  useEffect(() => { void nativeNow().then((n) => n?.oauthStatus(subject, null) ?? false).then(setHas, () => setHas(false)); }, [subject]);
  const out = async () => {
    setBusy(true); setSaid(null);
    try { const left = await (await nativeNow())?.oauthForget(subject, []) ?? []; setHas(false); if (left.length) setSaid(notConfirmed(left)); }
    catch (e) { setSaid(words(e)); } finally { setBusy(false); }
  };
  if (!has && !said) return null;
  return <div className="service-token">
    {has && <><span role="status">Signed in to its servers, as the version you allowed.</span>{" "}
      <button type="button" className="quiet-button" disabled={busy} onClick={() => void out()}>Sign out</button></>}
    {said && <p className="error" role="alert">{said}</p>}
  </div>;
}

export default function AppletServices({ subject, entry, allowed }: { subject: string; entry: AppletEntry; /** its record asks what was allowed here, no more and no less */ allowed: boolean }) {
  const [log, setLog] = useState<LogLine[] | null>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!shown) return;
    void nativeNow().then((n) => (n ? n.log(subject) : [])).then((l) => setLog([...l].sort((a, b) => b.at - a.at)), () => setLog([]));
  }, [shown, subject]);
  return <div className="applet-services">
    {entry.servicesError && <p className="quiet">It reaches no server: {entry.servicesError}.</p>}
    {entry.services.filter((s) => s.kind === "http" && s.auth === "token").map((s) => <TokenFor key={s.id} subject={subject} service={s} />)}
    {!allowed ? <SignInsBefore subject={subject} /> : entry.services.map((s) => (s.kind === "http" && s.auth === "oauth2" ? <SignInFor key={s.id} subject={subject} service={s} /> : null))}
    {entry.services.length > 0 && <details onToggle={(e) => setShown((e.target as HTMLDetailsElement).open)}>
      <summary>What the app signed for it</summary>
      {log === null ? <p className="quiet">Reading…</p> : !log.length ? <p className="quiet">Nothing yet.</p> :
        <ul className="plain" aria-label={`Signed for ${entry.manifest.name}`}>{log.slice(0, 100).map((l, i) => <li key={i}><span className="quiet">{when(l.at)}</span> {l.service}: {l.what}{l.count && l.count > 1 ? ` ×${l.count}` : ""}</li>)}</ul>}
    </details>}
  </div>;
}
