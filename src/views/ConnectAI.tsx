// /connect: Connect an AI (T-582; until then Parachute's own Connect applet, applets/connect.tsx). A plain screen of the
// shell, opened from Settings → Your AI, from an empty vault and from Applets' Start here: the address to paste into
// Claude, ChatGPT, Gemini or any app that speaks MCP, and how. It leads with each hub's one address (`<hub>/mcp`,
// T-476): the AI then reaches every vault the person gives it on the hub's page, names one on each call, and may make
// new ones. Each vault's own address (`<vault>/mcp`) stays, under "Just one vault". A hub with no one address (an older
// hub, an older Cloud) shows each vault's own, as before. The AI asks the person on their hub's page, so nothing here
// grants anything. It reads each hub the device holds a vault on (heldHubs: its one address reaches only what the person
// may reach there) and the person's own vaults for their own addresses (a vault someone else shared is listed by no
// address of its own: T-582), and copies on a tap.
import { useEffect, useRef, useState } from "react";
import { Bar, backOrLauncher } from "../ui/Bar";
import { List, type Row } from "../kit/parts";
import { Loading } from "../kit/screen";
import { useVaults } from "../vault/hooks";
import { heldHubs, heldVaults } from "../shell/vaultsDeps";
import { openLinkOut } from "../shell/device";
import type { HeldVault, HubRow } from "../applet/modules/vaults";

/** What to ask the AI, to copy: the start of a sentence the person finishes with what they want. The guide's address
 *  stays as one quiet line under it, for an AI whose hub doesn't hand it the applet recipe yet. */
export const ASK = "Make me an applet in my Parachute app that ";
export const GUIDE = "https://github.com/ParachuteComputer/parachute/blob/main/docs/WRITE-AN-APPLET.md";

type Held = Pick<HeldVault, "key" | "name" | "mine" | "home" | "connector">;
type Hub = Pick<HubRow, "host" | "address" | "vaults">;

/** The rows to show: each hub's one address, the vaults no such address reaches, and (under "Just one vault") each
 *  vault's own address where a hub's covers it. */
export function addressesOf(list: readonly Held[], hubs: readonly Hub[]) {
  const ones = hubs.filter((h): h is Hub & { address: string } => typeof h.address === "string" && h.address.length > 0);
  const covered = new Set(ones.flatMap((h) => h.vaults));
  const own = [...list].filter((v) => v.connector).sort((a, b) => Number(b.mine) - Number(a.mine) || Number(b.home) - Number(a.home) || a.name.localeCompare(b.name));
  return { ones, rest: own.filter((v) => !covered.has(v.key)), single: own.filter((v) => covered.has(v.key)), own };
}

export default function ConnectAI() {
  const vaults = useVaults();
  const [hubs, setHubs] = useState<Hub[] | null>(null);
  const [copied, setCopied] = useState<Record<string, "yes" | "failed">>({});
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  const keys = vaults.map((v) => v.key).join(" ");
  useEffect(() => {
    let on = true;
    const mine = new Set(heldVaults().filter((v) => v.mine).map((v) => v.key));
    // every door, its vaults named only where they are the person's own (Connect's one address per door, T-476)
    heldHubs((k) => mine.has(k), true).then((h) => { if (on) setHubs(h); }, () => { if (on) setHubs([]); });
    return () => { on = false; };
  }, [keys]);
  const canCopy = typeof navigator !== "undefined" && !!navigator.clipboard;
  // each "Copied" goes back after a moment on its own; a new copy restarts it
  const copy = async (key: string, text: string) => {
    const ok = canCopy ? await navigator.clipboard.writeText(text).then(() => true, () => false) : false;
    setCopied((c) => ({ ...c, [key]: ok ? "yes" : "failed" }));
    clearTimeout(timers.current.get(key));
    if (ok) timers.current.set(key, setTimeout(() => setCopied((c) => { const n = { ...c }; if (n[key] === "yes") delete n[key]; return n; }), 2500));
  };

  const bar = <Bar title="Connect an AI" back={true} onBack={backOrLauncher} />;
  if (!vaults.length) return <main className="screen connect-ai">{bar}<p className="quiet">Sign in to a vault of yours first.</p></main>;
  if (!hubs) return <main className="screen connect-ai">{bar}<Loading /></main>;

  const { ones, rest, single, own } = addressesOf(heldVaults().filter((v) => v.mine), hubs);
  const row = (key: string, title: string, address: string, label: string): Row => ({
    key, title,
    meta: <span className="cnx-addr">{address}</span>,
    aside: canCopy ? <button type="button" className="quiet-button" aria-label={`${copied[key] === "yes" ? "Copied" : "Copy"} the address of ${label}`} onClick={() => void copy(key, address)}>{copied[key] === "yes" ? "Copied" : "Copy"}</button> : undefined,
    under: copied[key] === "failed" || !canCopy ? <span className="small quiet">Press and hold the address to select it.</span> : undefined,
  });
  const vaultRow = (v: Held) => row(v.key, v.name, v.connector!, v.name);
  // "on <host>" whenever another hub's vaults are in the same list
  const several = ones.length > 1 || rest.length > 0;
  const hubRow = (h: Hub & { address: string }) => row(`hub:${h.host}`, several ? `All your vaults on ${h.host}` : "All your vaults", h.address, several ? `all your vaults on ${h.host}` : "all your vaults");

  return (
    <main className="screen connect-ai">
      {bar}
      {ones.length ? (
        <p>Claude, ChatGPT, Gemini and other AIs reach your vaults through one address. Copy it, paste it into your AI, and choose its vaults when Parachute asks: <b>Write</b> for each one it should save to, so it can remember things there.</p>
      ) : (
        <p>Claude, ChatGPT, Gemini and other AIs read and write a vault through its address. Copy one, paste it into your AI, and allow it on Parachute's page, with <b>Write</b> if it should save things there.</p>
      )}
      <p className="small">When you connect Claude, ChatGPT or another AI, that company receives the notes it reads. You choose which vaults it gets. You can stop it any time, but not take back what it already read.</p>
      {ones.length || own.length
        ? <List label={ones.length ? "Your address for AIs" : "Your vaults' addresses"} hideLabel rows={ones.length ? [...ones.map(hubRow), ...rest.map(vaultRow)] : own.map(vaultRow)} />
        : <p className="quiet">None of your vaults here has an address for an AI.</p>}
      <section className="cnx-how" aria-label="Claude">
        <h2>Claude</h2>
        <p>On claude.ai: <b>Plugins → Add → Add custom connector</b>. Name it Parachute, paste the address, press Continue, then Add, and allow it when Parachute asks.</p>
      </section>
      <section className="cnx-how" aria-label="ChatGPT">
        <h2>ChatGPT</h2>
        <p>In Settings, <b>Apps &amp; Connectors</b>: add a custom connector and paste the same address. ChatGPT needs a paid plan for custom connectors (some accounts ask you to turn on Developer mode in those settings first).</p>
      </section>
      <section className="cnx-how" aria-label="Gemini">
        <h2>Gemini</h2>
        <p>On gemini.google.com: under <b>Custom apps</b>, <b>Add a custom app</b> and paste the same address. It needs Keep Activity on; once added, the phone app has it too.</p>
      </section>
      <p className="small quiet">{ones.length ? "Cursor, Claude Code and other AI apps that connect to your tools take the same address." : "Each address reaches that one vault only. Cursor, Claude Code and other AI apps that connect to your tools take the same address."}</p>
      <section className="cnx-how" aria-label="Then ask it for an applet">
        <h2>Then ask it for an applet</h2>
        <p>Your AI can make you an applet: a small app here that keeps what it needs in your vault. Copy this to your AI and finish the sentence:</p>
        <p className="cnx-addr">{ASK}</p>
        {canCopy && <button type="button" className="quiet-button" aria-label={copied.ask === "yes" ? "Copied what to ask" : "Copy what to ask"} onClick={() => void copy("ask", ASK)}>{copied.ask === "yes" ? "Copied" : "Copy"}</button>}
        {(copied.ask === "failed" || !canCopy) && <p className="small quiet">Press and hold the line to select it.</p>}
        <p className="small quiet">If your AI doesn't know how, give it this guide too: <a className="cnx-addr" href={GUIDE} target="_blank" rel="noopener noreferrer" onClick={(e) => { e.preventDefault(); void openLinkOut(GUIDE).catch(() => undefined); }}>{GUIDE}</a></p>
        {canCopy && <button type="button" className="quiet-button" aria-label={copied.guide === "yes" ? "Copied the guide link" : "Copy the guide link"} onClick={() => void copy("guide", GUIDE)}>{copied.guide === "yes" ? "Copied" : "Copy guide link"}</button>}
        {(copied.guide === "failed" || !canCopy) && <p className="small quiet">Press and hold the link to copy it.</p>}
      </section>
      {ones.length > 0 && single.length > 0 && (
        <section className="cnx-how" aria-label="Just one vault">
          <h2>Just one vault</h2>
          <p className="small quiet">To give an AI one vault only, paste that vault's own address instead.</p>
          <List label="Each vault's own address" hideLabel rows={single.map(vaultRow)} />
        </section>
      )}
    </main>
  );
}
