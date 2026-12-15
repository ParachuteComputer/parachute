// Settings → Notifications while Parachute is closed (docs/design/SERVICES.md, "Notifications through an open push
// service"). The phone's push service (a UnifiedPush distributor: ntfy, from F-Droid, or another) delivers what an
// applet's push gateway sends. Without one (a de-Googled phone with nothing installed yet), Parachute keeps its own
// connection to the relay: on unless turned off here; it costs battery, so ntfy is offered first. Android only.
// Also how much a notification on this phone says (T-668 1.3: none, sender, or sender and preview; a locked screen shows
// only the app's name), and Send test for each door and vault home that pushes here.
import { useEffect, useState } from "react";
import { notifyOutcome, onNotifyOutcome, outcomeLines, sendTest, syncNotify, type PushStatus } from "../services/notify";
import { isDetail, senderHost, type Detail, type Sender, type TestOutcome } from "../services/senders";
import { inShell } from "../vault/oauth";
import { openLinkOut } from "../shell/device";

/** ntfy on F-Droid: a UnifiedPush distributor that needs no Google, and talks to any ntfy server (ours). */
export const NTFY_FDROID = "https://f-droid.org/packages/io.heckel.ntfy/";

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}
const said = (e: unknown) => (e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : String(e));
const host = (url: string) => { try { return new URL(url).host; } catch { return url; } };

/** The three answers to "what does a notification say", in the person's words. */
export const DETAIL_CHOICES: { id: Detail; label: string; says: string }[] = [
  { id: "none", label: "None", says: "only which app, as “Mail · Something new”" },
  { id: "sender", label: "Sender only", says: "who it's from, no words of the message" },
  { id: "preview", label: "Sender & preview", says: "who it's from and the first words" },
];

/** A Send test's outcome as Settings says it, with when this phone last heard from that sender. Pure. */
export function testLine(o: TestOutcome | undefined, heardAt: number | undefined, now: number): string | null {
  const heard = heardAt ? `Last heard ${ago(now - heardAt * 1000)}.` : null;
  if (!o) return heard;
  const why = o.reason ? `: ${o.reason}` : o.http ? ` (${o.http})` : "";
  const said = o.status === "sent" ? "Sent. It shows on this phone in a moment." : o.status === "refused" ? `Refused${why}.` : `Unreachable${why}.`;
  return heard ? `${said} ${heard}` : said;
}
const ago = (ms: number) => (ms < 60_000 ? "just now" : ms < 3_600_000 ? `${Math.round(ms / 60_000)} min ago` : ms < 86_400_000 ? `${Math.round(ms / 3_600_000)} h ago` : `${Math.round(ms / 86_400_000)} days ago`);

export default function NotifySettings() {
  const [s, setS] = useState<PushStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  // how the last bringing-up-to-date went (services/notify.ts): a vault it couldn't read, a gateway that refused
  const [outcome, setOutcome] = useState(notifyOutcome);
  const read = () => invoke<PushStatus>("push_status").then(setS, () => setS(null));
  // a sync just ended: the senders the shell holds may have changed (the first one after the app starts fills them)
  useEffect(() => onNotifyOutcome(() => { setOutcome(notifyOutcome()); if (inShell()) void read(); }), []);
  // read again when the app comes back to the front (after Get ntfy, installed, the person returns here)
  useEffect(() => {
    if (!inShell()) return;
    void read();
    const back = () => { if (document.visibilityState === "visible") void syncNotify().then(read); };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, []);
  if (!s?.available) return null;
  const run = (f: () => Promise<unknown>) => { setError(null); f().then(() => syncNotify()).then(read, (e: unknown) => setError(said(e))); };
  const ds = s.distributors ?? [];
  const using = ds.find((d) => d.id === s.distributor);
  const detail: Detail = isDetail(s.detail) ? s.detail : "sender";
  const senders = s.senders ?? [];
  return (
    <section className="card" aria-labelledby="s-notify">
      <h3 id="s-notify">Notifications while closed</h3>
      {!ds.length ? <>
        <p>{!s.fallback ? "Off: install a push service, or turn on Parachute's own connection below."
          : s.listening ? "Parachute keeps its own connection open for this. It uses more battery than a push service."
          : "No push service yet. When an applet asks to tell you something, Parachute keeps its own connection for it."}</p>
        <div className="row-buttons"><button type="button" className="primary" onClick={() => void openLinkOut(NTFY_FDROID).catch((e: unknown) => setError(said(e)))}>Get ntfy</button></div>
        <p className="small quiet">ntfy (from F-Droid) delivers without Google. Then set its server to your own and come back here.</p>
      </>
        : using ? <p>Through <strong>{using.name}</strong>{s.endpoint ? "" : ", not connected yet"}.</p>
        : <p>Pick the push service to use.</p>}
      {ds.length > 1 || (ds.length === 1 && !using) ? <div className="row-buttons">
        {ds.map((d) => <button key={d.id} type="button" className="quiet-button" aria-pressed={d.id === s.distributor} onClick={() => run(() => invoke("push_setup", { distributor: d.id }))}>{d.name}</button>)}
      </div> : null}
      {outcome?.off ? <>
        <p className="small quiet">Notifications for Parachute are off on this phone, so nothing reaches you while it's closed.</p>
        <div className="row-buttons"><button type="button" className="quiet-button" onClick={() => void invoke("notify_open_settings").catch((e: unknown) => setError(said(e)))}>Turn them on</button></div>
      </> : null}
      {s.registered?.length ? <p className="small quiet">Registered with {[...new Set(s.registered.map((r) => host(r.gateway)))].join(", ")}.</p> : null}
      <div role="radiogroup" aria-labelledby="s-notify-detail">
        <p id="s-notify-detail">What a notification says</p>
        {DETAIL_CHOICES.map((c) => <label key={c.id} className="line"><span><input type="radio" name="notify-detail" checked={detail === c.id} onChange={() => run(() => invoke("push_setup", { detail: c.id }))} /> <b>{c.label}</b>: {c.says}</span></label>)}
        <p className="small quiet">A sender may say less than this, never more. On a locked screen, only the app's name shows.</p>
      </div>
      <SenderTests senders={senders} heard={s.heard} detail={detail} after={read} />
      {outcomeLines(outcome, host).map((l) => <p key={l} className="small" role="status">{l}</p>)}
      <label className="line"><span className="check"><input type="checkbox" checked={!!s.fallback} onChange={(e) => run(() => invoke("push_setup", { fallback: e.target.checked }))} /> Parachute's own connection, for what no push service delivers (uses more battery)</span></label>
      {error ? <p className="error" role="alert">{error}</p> : null}
    </section>
  );
}

/** Each door and vault home that pushes to this phone, with Send test: what came of it (sent, refused, unreachable)
 *  and when this phone last heard from it. `after`: read the phone's state again (its last-heard times). */
export function SenderTests({ senders, heard, detail, after }: { senders: readonly Sender[]; heard?: Record<string, number>; detail: Detail; after?: () => unknown }) {
  const [tests, setTests] = useState<Record<string, TestOutcome>>({});
  const [testing, setTesting] = useState<string | null>(null);
  if (!senders.length) return null;
  const test = (x: Sender) => {
    setTesting(x.gateway);
    void sendTest(x, detail).then((o) => { setTests((t) => ({ ...t, [x.gateway]: o })); setTesting(null); return after?.(); });
  };
  return <div aria-label="Senders">
    {senders.map((x) => {
      const line = testLine(tests[x.gateway], heard?.[x.origin], Date.now());
      return <div key={x.gateway}>
        <div className="row-buttons"><span>{x.name}{x.name !== senderHost(x) ? <span className="quiet"> · {senderHost(x)}</span> : null}</span>
          <button type="button" className="quiet-button" disabled={testing === x.gateway} onClick={() => test(x)}>{testing === x.gateway ? "Sending…" : "Send test"}</button></div>
        {line ? <p className="small" role="status">{line}</p> : null}
      </div>;
    })}
  </div>;
}
