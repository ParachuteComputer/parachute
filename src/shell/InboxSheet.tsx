// The inbox (T-668 1.5, plan §6.5): a bell on the bar and the sheet it opens. The sheet lists this person's unread
// notifications across their vaults (services/inbox.ts), newest first, each under the frame line the shell draws from
// the write stamp (`<source> · <vault>`), which no sender controls; then one "Elsewhere" line for what doors count
// (a relay's mentions, a mail count: services/signals.ts). A tap opens the notification's target and marks it read;
// Mark all read; Mute this source. It is the shell's, not an applet's, because it draws the line a sender must not.
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { useSheetBack } from "./nativeBack";
import { Glyph } from "../ui/Glyph";
import { frameLine, markAllRead, markRead, muteSource, openHrefOf, useInbox, type MuteOutcome, type Notice } from "../services/inbox";
import { useElsewhere } from "../services/signals";
import { appletsNow } from "../applet/useApplets";
import { appletPath } from "../open/paths";
import { findVault, originOf } from "../vault/store";

/** The bell's mark (ui/Glyph.tsx draws it as a line icon). */
export const BELL = "🔔";

const ago = (iso: string, now: number) => {
  const ms = now - Date.parse(iso);
  return ms < 60_000 ? "just now" : ms < 3_600_000 ? `${Math.round(ms / 60_000)} min ago` : ms < 86_400_000 ? `${Math.round(ms / 3_600_000)} h ago` : `${Math.round(ms / 86_400_000)} d ago`;
};

/** A mute's outcome in plain words. */
export function muteLine(o: MuteOutcome, n: Notice): string {
  const host = (() => { const r = findVault(n.vaultKey); try { return r ? new URL(originOf(r.issuer)).host : n.vault; } catch { return n.vault; } })();
  if (o.status === "muted") return `Muted ${n.source} in ${n.vault}. Its notifications still list here; none reach your devices.`;
  if (o.status === "app_only") return `${host} lets only Parachute's own app change mutes. Mute it from the app on your phone or computer.`;
  if (o.status === "unreachable") return `${host} couldn't be reached. Try again in a moment.`;
  return `${host} refused${o.reason ? `: ${o.reason}` : "."}`;
}

/** The bell's count: unread notifications and what doors count, together. */
export function useInboxCount(): number {
  const unread = useInbox();
  const elsewhere = useElsewhere();
  return unread.length + elsewhere.reduce((n, e) => n + e.count, 0);
}

export default function InboxSheet({ onClose }: { onClose: () => void }) {
  const unread = useInbox();
  const elsewhere = useElsewhere();
  const nav = useNavigate();
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useSheetBack(onClose);
  const now = Date.now();
  const open = (n: Notice) => {
    void markRead(n);
    const href = openHrefOf(n);
    if (href) { onClose(); nav(href); }
  };
  const mute = (n: Notice) => { setBusy(true); void muteSource(n).then((o) => { setSaid(muteLine(o, n)); setBusy(false); }); };
  const all = () => { setBusy(true); void markAllRead().then(() => setBusy(false)); };
  const named = elsewhere.map((e) => {
    const read = appletsNow(e.vaultKey);
    const a = read?.state === "ok" ? read.found.entries.find((x) => x.noteId === e.noteId) : undefined;
    return { ...e, name: a?.manifest.name ?? "An applet", href: appletPath(e.vaultKey, e.noteId) };
  });
  const elsewhereCount = named.reduce((n, e) => n + e.count, 0);
  return (
    <div className="sheet-scrim" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <section className="sheet inbox-sheet" role="dialog" aria-modal="true" aria-labelledby="inbox-title">
        <h2 id="inbox-title"><span aria-hidden="true"><Glyph g={BELL} /></span> Inbox{unread.length ? <span className="quiet"> · {unread.length} unread</span> : null}</h2>
        {unread.length === 0 && !named.length ? <p className="quiet">Nothing new.</p> : null}
        {unread.length > 0 && <ul className="plain inbox-list" aria-label="Unread">
          {unread.map((n) => (
            <li key={n.key} className="inbox-item">
              <button type="button" className="inbox-open" onClick={() => open(n)}>
                {/* the frame: the shell's own words, from the write stamp; the writer's title and body under it */}
                <span className="inbox-frame">{frameLine(n)}<span className="inbox-when"> · {ago(n.deliverAt, now)}</span></span>
                <span className="inbox-title">{n.title}</span>
                {n.body ? <span className="inbox-body">{n.body}</span> : null}
              </button>
              <div className="inbox-actions">
                {!openHrefOf(n) && <button type="button" className="link-button" onClick={() => void markRead(n)}>Mark read</button>}
                <button type="button" className="link-button" disabled={busy} onClick={() => mute(n)}>Mute {n.source}</button>
              </div>
            </li>
          ))}
        </ul>}
        {named.length > 0 && <Link className="inbox-elsewhere" to={named[0].href} onClick={onClose}>
          <span className="inbox-frame">Elsewhere · {elsewhereCount} new</span>
          <span className="inbox-title">{named.map((e) => `${e.name} ${e.count}`).join(" · ")}</span>
        </Link>}
        {said && <p className="small" role="status">{said}</p>}
        <div className="grant-actions">
          {unread.length > 1 && <button type="button" className="quiet-button" disabled={busy} onClick={all}>Mark all read</button>}
          <Link className="quiet-button" to="/settings/notifications" onClick={onClose}>Settings</Link>
          <button type="button" className="quiet-button" onClick={onClose}>Close</button>
        </div>
      </section>
    </div>
  );
}
