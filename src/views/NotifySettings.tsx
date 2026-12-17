// Settings → Notifications, one screen on every platform (T-668 1.5, plan §6.5): This device (on or off where the app
// shows them itself, what a notification says, Send test, and why nothing arrives when it can't), My devices (each one
// the person's Parachutes push to, with "Sign out that device"), and Muted (each mute, with Unmute). On Android, the
// push service section below (T-668 1.3) is This device's.
//
// Android: notifications while Parachute is closed (docs/design/SERVICES.md, "Notifications through an open push
// service"). The phone's push service (a UnifiedPush distributor: ntfy, from F-Droid, or another) delivers what an
// applet's push gateway sends. Without one (a de-Googled phone with nothing installed yet), Parachute keeps its own
// connection to the relay: on unless turned off here; it costs battery, so ntfy is offered first. Android only.
// Also how much a notification on this phone says (T-668 1.3: none, sender, or sender and preview; a locked screen shows
// only the app's name), and Send test for each door and vault home that pushes here.
import { useEffect, useState, useSyncExternalStore } from "react";
import { notifyOutcome, onNotifyOutcome, outcomeLines, sendTest, syncNotify, type PushStatus } from "../services/notify";
import { isDetail, senderHost, type Detail, type Sender, type TestOutcome } from "../services/senders";
import { inShell } from "../vault/oauth";
import { openLinkOut } from "../shell/device";
import { deviceNotify, onDeviceNotify, setDeviceNotify, testToast, toastsAvailable, type LocalTest } from "../services/toasts";
import { hubFetch, mutedHere, muteKey, readMutes, unmute, type Mute, type MuteOutcome } from "../services/inbox";
import { homesOf, hubsKept } from "../services/senders";
import {
  detectWebPushCapability,
  disableWebPush,
  enableWebPush,
  forgetWebPushHub,
  onWebPushChange,
  sendWebPushTest,
  setWebPushDetail,
  webPushState,
  type WebPushCapability,
} from "../services/webPush";
import { useVaults } from "../vault/hooks";
import { isMine } from "../vault/whose";
import type { VaultRecord } from "../vault/store";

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

/** The whole screen: This device, My devices, Muted. */
export default function NotifySettings() {
  const [android, setAndroid] = useState<boolean | null>(inShell() ? null : false);
  const [toasts, setToasts] = useState<boolean | null>(inShell() ? null : false);
  useEffect(() => {
    if (!inShell()) return;
    void invoke<PushStatus>("push_status").then((x) => setAndroid(!!x?.available), () => setAndroid(false));
    void toastsAvailable().then(setToasts);
  }, []);
  return <>
    {android === null ? null : android ? <AndroidPush /> : <ThisDevice toasts={toasts} />}
    <MyDevices />
    <Mutes />
  </>;
}

/** The detail picker, the same three answers everywhere: `set` says it to where it is kept. */
function DetailPicker({ detail, set, foot }: { detail: Detail; set: (d: Detail) => void; foot: string }) {
  return <div role="radiogroup" aria-labelledby="s-notify-detail">
    <p id="s-notify-detail">What a notification says</p>
    {DETAIL_CHOICES.map((c) => <label key={c.id} className="line"><span><input type="radio" name="notify-detail" checked={detail === c.id} onChange={() => set(c.id)} /> <b>{c.label}</b>: {c.says}</span></label>)}
    <p className="small quiet">{foot}</p>
  </div>;
}

/** A local Send test's outcome, as a sender's test says it. Pure. */
export function localTestLine(o: LocalTest): string {
  const why = o.reason ? `: ${o.reason}` : "";
  return o.status === "sent" ? "Sent. It shows on this device now." : o.status === "refused" ? `Refused${why}.` : `Unreachable${why}.`;
}

/** A browser Send test's outcome, matching Android's wording in device-neutral words. Pure. */
export function browserTestLine(o: TestOutcome | undefined, heardAt: number | undefined, now: number): string | null {
  const heard = heardAt ? `Last heard ${ago(now - heardAt * 1000)}.` : null;
  if (!o) return heard;
  const why = o.reason ? `: ${o.reason}` : o.http ? ` (${o.http})` : "";
  const said = o.status === "sent" ? "Sent. It shows on this device in a moment." : o.status === "refused" ? `Refused${why}.` : `Unreachable${why}.`;
  return heard ? `${said} ${heard}` : said;
}

/** Browser & Home Screen Web Push controls (T-668 Phase 3.2): Turn on / Turn off, detail picker, iOS Home Screen and
 *  permission-denied guidance, and Send test wired to the hub's push device endpoint. */
export function BrowserPush() {
  const homes = useHomes();
  const d = useSyncExternalStore(onDeviceNotify, deviceNotify);
  const wp = useSyncExternalStore(onWebPushChange, webPushState);
  const [cap, setCap] = useState<WebPushCapability>(() => detectWebPushCapability());
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tests, setTests] = useState<Record<string, TestOutcome>>({});
  const [testing, setTesting] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const refresh = () => setCap(detectWebPushCapability());
    refresh();
    const onVis = () => { if (document.visibilityState === "visible") refresh(); };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  const kept = hubsKept();
  const registeredHomes = homes.filter((h) => kept.some((k) => k.origin === h.origin));
  const isOn = cap.kind === "ready" && cap.permission === "granted" && wp.enabled && registeredHomes.length > 0;

  const onTurnOn = async () => {
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const res = await enableWebPush();
      setCap(detectWebPushCapability());
      if (!res.ok) {
        setError(res.error);
      } else {
        const lines = [
          ...(res.failed.length ? [`Couldn't register with ${res.failed.map((f) => `${hostOf(f.origin)} (${f.why})`).join(", ")}.`] : []),
          // a browser's subscription holds one push key
          ...(res.skipped.length ? [`Not for ${res.skipped.map(hostOf).join(", ")}: it uses another push key.`] : []),
        ];
        if (lines.length) setStatus(`Turned on for ${res.registered.map(hostOf).join(", ")}. ${lines.join(" ")}`);
      }
    } catch (e) {
      setError(said(e));
    } finally {
      setBusy(false);
    }
  };

  const onTurnOff = async () => {
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const res = await disableWebPush();
      setCap(detectWebPushCapability());
      setTests({});
      if (res.warnings.length) setStatus(res.warnings.join(" "));
    } catch (e) {
      setError(said(e));
    } finally {
      setBusy(false);
    }
  };

  const onDetail = (detail: Detail) => {
    setError(null);
    void setWebPushDetail(detail).catch((e: unknown) => setError(said(e)));
  };

  const onSendTest = (origin: string) => {
    setTesting((prev) => ({ ...prev, [origin]: true }));
    void sendWebPushTest(origin).then((o) => {
      setTests((prev) => ({ ...prev, [origin]: o }));
      setTesting((prev) => ({ ...prev, [origin]: false }));
    });
  };

  return (
    <section className="card" aria-labelledby="s-notify">
      <h3 id="s-notify">This device</h3>
      <p className="small quiet">In a browser, new notifications show in the Inbox while this page is open.</p>
      {cap.kind === "ios-home-screen" ? (
        <>
          <p>Add Parachute to your Home Screen to turn on notifications on this device.</p>
          <p className="small quiet">Tap Share, then Add to Home Screen, and open Parachute from there.</p>
        </>
      ) : cap.kind === "insecure" ? (
        <p>Notifications on this device need a secure (https) address.</p>
      ) : cap.kind === "unsupported" ? (
        <p>{cap.reason}</p>
      ) : cap.permission === "denied" ? (
        <>
          <p>Notifications for Parachute are blocked in this browser, so nothing reaches you while it's closed.</p>
          <p className="small quiet">Allow notifications for this site in your browser's site settings, then come back here.</p>
        </>
      ) : (
        <>
          {isOn ? (
            <>
              <p>On for this device ({registeredHomes.map((h) => hostOf(h.origin)).join(", ")}).</p>
              <div className="row-buttons">
                <button type="button" className="quiet-button" disabled={busy} onClick={() => void onTurnOff()}>
                  {busy ? "Turning off…" : "Turn off"}
                </button>
              </div>
            </>
          ) : (
            <>
              <p>Get notifications on this device even while Parachute is closed.</p>
              {!homes.length && <p className="small quiet">Sign in to a Parachute of your own to turn on notifications on this device.</p>}
              <div className="row-buttons">
                <button type="button" className="primary" disabled={busy || !homes.length} onClick={() => void onTurnOn()}>
                  {busy ? "Turning on…" : "Turn on notifications on this device"}
                </button>
              </div>
            </>
          )}
          <DetailPicker detail={d.detail} set={onDetail} foot="A notification never says more than its sender allows." />
          {isOn && (
            <div aria-label="Senders">
              {registeredHomes.map((h) => {
                const line = browserTestLine(tests[h.origin], undefined, Date.now());
                return (
                  <div key={h.origin}>
                    <div className="row-buttons">
                      <span>{hostOf(h.origin)}</span>
                      <button type="button" className="quiet-button" disabled={testing[h.origin] || busy} onClick={() => onSendTest(h.origin)}>
                        {testing[h.origin] ? "Sending…" : "Send test"}
                      </button>
                    </div>
                    {line ? <p className="small" role="status">{line}</p> : null}
                  </div>
                );
              })}
              {/* one browser, one subscription: when it last heard is this device's, not a sender's */}
              {wp.lastHeardAt ? <p className="small quiet">{browserTestLine(undefined, wp.lastHeardAt, Date.now())}</p> : null}
            </div>
          )}
        </>
      )}
      {status ? <p className="small" role="status">{status}</p> : null}
      {error ? <p className="error" role="alert">{error}</p> : null}
    </section>
  );
}

/** This device, where the app shows notifications itself: the desktop app (a toast while it runs) and a browser (Web
 *  Push + inbox). `toasts`: the desktop has a notification service (null: still asking). */
export function ThisDevice({ toasts }: { toasts: boolean | null }) {
  const app = inShell();
  if (!app) return <BrowserPush />;
  return <DesktopDevice toasts={toasts} />;
}

/** Desktop app notifications (toasts while Parachute runs). Unchanged in behavior. */
function DesktopDevice({ toasts }: { toasts: boolean | null }) {
  const d = useSyncExternalStore(onDeviceNotify, deviceNotify);
  const [test, setTest] = useState<LocalTest | null>(null);
  const [testing, setTesting] = useState(false);
  return (
    <section className="card" aria-labelledby="s-notify">
      <h3 id="s-notify">This device</h3>
      {toasts === false ? <p>New notifications show in the Inbox while Parachute runs. Nothing pops up on this device yet: it has no notification service Parachute can use.</p>
        : <>
          <label className="line"><span className="check"><input type="checkbox" checked={d.on} onChange={(e) => setDeviceNotify({ on: e.target.checked })} /> Show new notifications on this device while Parachute runs</span></label>
          <p className="small quiet">{d.on ? "Closed when you read them here or on another device." : "Off: they still show in the Inbox."}</p>
        </>}
      {toasts !== false && <DetailPicker detail={d.detail} set={(detail) => setDeviceNotify({ detail })} foot="A notification never says more than its sender allows." />}
      {toasts !== false && <div className="row-buttons">
        <button type="button" className="quiet-button" disabled={testing || toasts === null} onClick={() => { setTesting(true); void testToast().then((o) => { setTest(o); setTesting(false); }); }}>{testing ? "Sending…" : "Send test"}</button>
      </div>}
      {test && <p className="small" role="status">{localTestLine(test)}</p>}
      <p className="small quiet">With Parachute closed, this device gets nothing yet; an Android phone does, through its push service.</p>
    </section>
  );
}

/** The hubs of the person's own vaults, each signed in through its first vault there. */
function useHomes(): { origin: string; rec: VaultRecord }[] {
  const vaults = useVaults();
  return homesOf(vaults.filter((r) => isMine(r) && !!r.accessToken));
}
const hostOf = (origin: string) => { try { return new URL(origin).host; } catch { return origin; } };
const changeLine = (status: number, error: unknown, host: string) =>
  error === "shell_required" ? `${host} lets only Parachute's own app change this. Do it from the app on your phone or computer.` : status >= 500 ? `${host} couldn't be reached.` : `${host} refused (${status}).`;

type Device = { id: string; platform: string; label: string; last_ok_at: number | null; fail_count: number };
/** A device row from `GET /account/push/devices` (other fields ignored). Null when it isn't one. */
export function deviceOf(x: unknown): Device | null {
  if (!x || typeof x !== "object" || Array.isArray(x)) return null;
  const o = x as Record<string, unknown>;
  if (typeof o.id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(o.id) || typeof o.label !== "string") return null;
  return { id: o.id, platform: typeof o.platform === "string" ? o.platform : "", label: o.label.replace(/[\p{Cc}\p{Cf}]/gu, "").slice(0, 80),
    last_ok_at: typeof o.last_ok_at === "number" ? o.last_ok_at : null, fail_count: typeof o.fail_count === "number" ? o.fail_count : 0 };
}

/** My devices: each device a Parachute of the person's pushes to, read from that hub; "Sign out that device" removes it
 *  there (a phone that is lost, an old laptop). This device's own row says so. */
export function MyDevices() {
  const homes = useHomes();
  const [lists, setLists] = useState<Record<string, Device[] | "unknown">>({});
  const [said, setSaid] = useState<string | null>(null);
  const wp = useSyncExternalStore(onWebPushChange, webPushState);
  const key = `${homes.map((h) => h.origin).join(" ")}|${wp.enabled ? "1" : "0"}|${hubsKept().map((k) => `${k.origin}:${k.id}`).join(",")}`;
  const read = () => Promise.all(homes.map(async (h) => {
    const res = await hubFetch(h.rec, "/account/push/devices").catch(() => null);
    const b = res?.ok ? ((await res.json().catch(() => null)) as { devices?: unknown } | null) : null;
    return [h.origin, Array.isArray(b?.devices) ? b.devices.map(deviceOf).filter((x): x is Device => x !== null) : "unknown"] as const;
  })).then((xs) => setLists(Object.fromEntries(xs)));
  useEffect(() => { void read(); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!homes.length) return null;
  const mine = new Map(hubsKept().map((k) => [k.origin, k.id]));
  const signOut = async (h: { origin: string; rec: VaultRecord }, d: Device) => {
    setSaid(null);
    const out: { res: Response | null } = { res: null };
    const remove = async (id: string) => { out.res = await hubFetch(h.rec, `/account/push/devices/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null); return !!out.res?.ok; };
    // this browser: in turn with its push syncs, which could otherwise register it again (webPush.ts); its id as kept
    // when its turn comes (a sync may have renewed it meanwhile)
    if (!inShell() && hubsKept().find((k) => k.origin === h.origin)?.id === d.id) await forgetWebPushHub(h.origin, () => remove(hubsKept().find((k) => k.origin === h.origin)?.id ?? d.id)).catch(() => {});
    else await remove(d.id);
    const res = out.res;
    if (!res) { setSaid(`${hostOf(h.origin)} couldn't be reached.`); return; }
    if (!res.ok) { const b = (await res.json().catch(() => null)) as { error?: unknown } | null; setSaid(changeLine(res.status, b?.error, hostOf(h.origin))); return; }
    setSaid(`Signed out ${d.label}: it gets no more notifications.`);
    await read();
  };
  const all = homes.flatMap((h) => { const l = lists[h.origin]; return Array.isArray(l) ? l.map((d) => ({ h, d })) : []; });
  const unknown = homes.filter((h) => lists[h.origin] === "unknown");
  return (
    <section className="card" aria-labelledby="s-devices">
      <h3 id="s-devices">My devices</h3>
      {all.length ? <ul className="plain notify-rows">{all.map(({ h, d }) => (
        <li key={`${h.origin} ${d.id}`} className="row-buttons">
          <span>{d.label}{mine.get(h.origin) === d.id ? <span className="quiet"> · this device</span> : null}
            <span className="small quiet"> · {d.last_ok_at ? `last reached ${agoMs(Date.now() - d.last_ok_at)}` : d.fail_count ? "not reached" : "not sent to yet"}{homes.length > 1 ? ` · ${hostOf(h.origin)}` : ""}</span></span>
          <button type="button" className="quiet-button" onClick={() => void signOut(h, d)}>Sign out that device</button>
        </li>))}</ul>
        : <p className="small quiet">{unknown.length === homes.length ? "Your Parachute didn't say which devices it sends to." : "No device gets notifications from your Parachute yet. A phone with a push service signs itself up; a browser, when you turn them on there."}</p>}
      {unknown.length > 0 && all.length > 0 && <p className="small quiet">{unknown.map((h) => hostOf(h.origin)).join(", ")} didn't say.</p>}
      {said && <p className="small" role="status">{said}</p>}
    </section>
  );
}
const agoMs = (ms: number) => (ms < 60_000 ? "just now" : ms < 3_600_000 ? `${Math.round(ms / 60_000)} min ago` : ms < 86_400_000 ? `${Math.round(ms / 3_600_000)} h ago` : `${Math.round(ms / 86_400_000)} days ago`);

/** Muted: each mute the person's Parachutes hold, with Unmute. A mute stops pushes and toasts; the inbox still lists. */
export function Mutes() {
  const homes = useHomes();
  const [lists, setLists] = useState<Record<string, Mute[]>>({});
  const [said, setSaid] = useState<string | null>(null);
  const key = homes.map((h) => h.origin).join(" ");
  const read = () => Promise.all(homes.map(async (h) => [h.origin, (await readMutes(h.rec)) ?? []] as const)).then((xs) => {
    setLists(Object.fromEntries(xs));
    for (const [origin, ms] of xs) {
      for (const k of [...mutedHere]) if (k.startsWith(`${origin} `)) mutedHere.delete(k);
      const h = homes.find((x) => x.origin === origin)!;
      for (const m of ms) mutedHere.add(muteKey(h.rec, m.vault, m.source));
    }
  });
  useEffect(() => { void read(); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const all = homes.flatMap((h) => (lists[h.origin] ?? []).map((m) => ({ h, m })));
  if (!homes.length) return null;
  const outcome = (o: MuteOutcome, h: { origin: string }, m: Mute) => (o.status === "unmuted" ? `Unmuted ${m.source || `all of ${m.vault}`}.`
    : o.status === "app_only" ? changeLine(403, "shell_required", hostOf(h.origin)) : o.status === "unreachable" ? `${hostOf(h.origin)} couldn't be reached.` : `${hostOf(h.origin)} refused${o.reason ? `: ${o.reason}` : "."}`);
  return (
    <section className="card" aria-labelledby="s-mutes">
      <h3 id="s-mutes">Muted</h3>
      {all.length ? <ul className="plain notify-rows">{all.map(({ h, m }) => (
        <li key={`${h.origin} ${m.vault} ${m.source}`} className="row-buttons">
          <span>{m.source ? <>{m.source} <span className="quiet">in {m.vault}</span></> : <>All of {m.vault}</>}</span>
          <button type="button" className="quiet-button" onClick={() => void unmute(h.rec, m).then((o) => { setSaid(outcome(o, h, m)); return read(); })}>Unmute</button>
        </li>))}</ul>
        : <p className="small quiet">Nothing muted. Mute a source from its notification in the Inbox.</p>}
      {said && <p className="small" role="status">{said}</p>}
    </section>
  );
}

/** Android's push service: notifications while Parachute is closed (T-668 1.3), This device's section there. */
export function AndroidPush() {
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
      <h3 id="s-notify">This device</h3>
      <p className="settings-sub">While Parachute is closed</p>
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
