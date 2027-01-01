// "Link your Parachute": a website that is an applet asks a visitor for their Parachute (a hub's address and a vault),
// signs in there (OAuth with PKCE; the hub registers the website the first time, and its admin approves it), and then
// shows the applet on that vault. The scope is the named vault's, as the Parachute app asks it (src/vault/parachute.ts
// scopeFor): a hub answers the unnamed `vault:read vault:write` with a token no vault takes.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { createVaultSurface, PendingApprovalError, type VaultSurface } from "@openparachute/surface-client";
import { Card, Field } from "../../../src/kit/parts.tsx";
import { Button, Page, Problem } from "../../../src/kit/screen.tsx";
import { isLoopback } from "../../../src/vault/address.ts";
import { forgetSaved, installWebKit, linkClient, type AppletInfo } from "./web.ts";
import "./link.css";

export type Link = { hub: string; vault: string };
/** The website's ask of the hub: its name, the vault, and that vault's read and write. */
export function surfaceOptions(app: AppletInfo, link: Link, origin = location.origin) {
  return {
    clientName: app.name,
    appName: `${app.id}-web`,
    hubUrl: link.hub,
    vaultName: link.vault,
    scope: `vault:${link.vault}:read vault:${link.vault}:write`,
    redirectUri: `${origin}/oauth/callback`,
    bootstrap: "dcr" as const,
  };
}
const kept = (app: AppletInfo) => `parachute.link.${app.id}`;
const readLink = (app: AppletInfo): Link | null => {
  try {
    const l = JSON.parse(localStorage.getItem(kept(app)) ?? "null");
    const hub = typeof l?.hub === "string" ? hubOf(l.hub) : "";
    return hub && typeof l?.vault === "string" && l.vault ? { hub, vault: l.vault } : null;
  } catch { return null; }
};
/** A hub's address as typed: https:// when no scheme was given, no trailing slash. Rejects non-http(s), credentials, and plain http:// off loopback. */
export const hubOf = (typed: string): string => {
  const t = typed.trim().replace(/\/+$/, "");
  if (!t || /^(javascript|data|blob|file|vbscript|mailto|about):/i.test(t)) return "";
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(t);
  const hostPort = /^[a-z0-9.-]+:\d{1,5}(?:\/|$)/i.test(t);
  const candidate = hasScheme ? t : hostPort ? `https://${t}` : /^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`;
  let u: URL;
  try { u = new URL(candidate); } catch { return ""; }
  if (u.username || u.password || !u.hostname) return "";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && isLoopback(u.hostname))) return "";
  return candidate;
};
/** An approval link from PendingApprovalError: only on the linked hub's own origin and scheme (https, or loopback http). */
export const safeApproveUrl = (raw: unknown, hub: string | undefined): string | null => {
  if (typeof raw !== "string" || typeof hub !== "string" || !hub) return null;
  try {
    const u = new URL(raw);
    const h = new URL(hub);
    if (u.username || u.password) return null;
    if (u.origin !== h.origin || u.protocol !== h.protocol) return null;
    if (u.protocol !== "https:" && !(u.protocol === "http:" && isLoopback(u.hostname))) return null;
    return u.href;
  } catch { return null; }
};
// the code the hub sent back is exchanged once a page load, however often the effect runs (React's StrictMode runs it twice)
const exchanges = new Map<string, Promise<void>>();

export function LinkParachute({ applet, hub: hubDefault = "", vault: vaultDefault = "", children }: { applet: AppletInfo; hub?: string; vault?: string; children: ReactNode }) {
  useMemo(() => installWebKit(applet), [applet.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [link, setLink] = useState<Link | null>(() => readLink(applet));
  const [hub, setHub] = useState(link?.hub ?? hubDefault);
  const [vaultName, setVaultName] = useState(link?.vault ?? vaultDefault);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [n, setN] = useState(0);
  const surface: VaultSurface | null = useMemo(() => (link ? createVaultSurface(surfaceOptions(applet, link)) : null), [link?.hub, link?.vault]); // eslint-disable-line react-hooks/exhaustive-deps

  // back from the hub: the code for a token, then the applet
  useEffect(() => {
    if (!surface || location.pathname !== "/oauth/callback") return;
    let on = true;
    let done = exchanges.get(location.href);
    if (!done) { done = surface.handleCallback(); exchanges.set(location.href, done); }
    done.then(() => { if (on) { history.replaceState(null, "", "/"); setN((x) => x + 1); } }, (e) => { if (on) setError(e); });
    return () => { on = false; };
  }, [surface]);
  const client = useMemo(() => (surface && location.pathname !== "/oauth/callback" ? surface.getClient() : null), [surface, n]);
  // set before the applet below renders (its first read is in its first effect)
  linkClient(client, link ? `${link.hub}|${link.vault}` : "");

  const start = async () => {
    const rawHub = hub.trim();
    const vault = vaultName.trim();
    if (!rawHub || !vault) return;
    const nextHub = hubOf(rawHub);
    if (!nextHub) {
      setError(new Error("Use https:// for your Parachute's address (http:// is allowed only on this machine)."));
      return;
    }
    const next = { hub: nextHub, vault };
    setBusy(true); setError(null);
    try { localStorage.setItem(kept(applet), JSON.stringify(next)); } catch { /* this visit only */ }
    setLink(next);
    try { await createVaultSurface(surfaceOptions(applet, next)).login(); } catch (e) { setError(e); setBusy(false); }
  };
  // Unlink: this browser forgets the token, the link and what the applet saved (its drafts hold the vault's words). The
  // hub keeps the website's approval until its person takes it back there.
  const unlink = () => {
    surface?.logout();
    try { localStorage.removeItem(kept(applet)); } catch { /* nothing kept */ }
    forgetSaved();
    linkClient(null);
    setLink(null); setBusy(false);
  };
  const waiting = error instanceof PendingApprovalError ? safeApproveUrl(error.approveUrl, link?.hub) : null;

  if (!client) {
    return (
      <Page title={applet.name}>
        <Card title="Link your Parachute">
          <p>{applet.name} reads and writes the vault you link, and nothing else. Your Parachute asks you first.</p>
          <Field label="Your Parachute's address" placeholder="parachute.example.org" value={hub} onChange={setHub} />
          <Field label="Vault" placeholder="home" value={vaultName} onChange={setVaultName} />
          {waiting ? <p role="status">Your Parachute's admin approves new websites first. <a href={waiting} rel="noopener noreferrer">Ask for approval</a>, then link again.</p>
            : error ? <Problem error={error}>Couldn't link it.</Problem> : null}
          <Button kind="primary" busy={busy} onClick={() => void start()}>{busy ? "Linking…" : "Link your Parachute"}</Button>
        </Card>
      </Page>
    );
  }
  // the line, held at the top, then the applet, which scrolls with the window (link.css)
  return (
    <div className="pa-linked">
      <p className="pa-linked-line">
        <span>Linked to <strong>{link!.vault}</strong> on {link!.hub.replace(/^https?:\/\//, "")}</span>
        <Button small kind="quiet" onClick={unlink}>Unlink</Button>
      </p>
      <div className="pa-linked-applet">{children}</div>
    </div>
  );
}
