// New vault (T-476, several vaults: DESIGN §1, Aaron 12-01: "not intuitive ... how to make a new vault"). One short
// screen, opened from Vault's list of vaults and from Settings. It asks who the vault is for, because a vault is for an
// audience and a topic is a folder: "Just me, for a topic" offers a folder in the main vault instead. Then a name and,
// if they like, one line on what it is for (told to their AI, vault/words.ts). Make it makes the vault on their
// Parachute and opens it in Vault (vault/signInFlow.ts startNewVault).
import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { Bar, backOrLauncher } from "../ui/Bar";
import { useVaults } from "../vault/hooks";
import { isVaultName } from "../vault/address";
import { HubRefused } from "../vault/parachute";
import { homeVault } from "../shell/frameSource";
import { originOf, hostOf } from "../vault/store";
import { isMine } from "../vault/whose";
import { signInWords, startNewVault } from "../vault/signInFlow";

export type Audience = "people" | "apart" | "topic";
const AUDIENCES: { id: Audience; label: string; hint: string }[] = [
  { id: "people", label: "People I'll share it with", hint: "Everyone you invite reads all of it." },
  { id: "apart", label: "An AI or app I keep apart", hint: "It sees this vault and none of your other notes." },
  { id: "topic", label: "Just me, for a topic", hint: "A folder does this better." },
];

/** A vault's name from what was typed: lowercase, spaces to hyphens, nothing a vault name can't hold. */
export const nameFrom = (typed: string) => typed.trim().toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9_-]/g, "").replace(/^[-_]+/, "").slice(0, 64);
/** A folder's name from what was typed: plain words, no path parts. */
export const folderFrom = (typed: string) => typed.replace(/[\u0000-\u001f\\/:*?"<>|#[\]^]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);

export default function NewVault() {
  const vaults = useVaults();
  const nav = useNavigate();
  const main = homeVault(vaults);
  // the Parachutes where the person has a vault of their own: the vault is made on one of them, the main vault's first
  const hubs = [...new Set([...(main ? [originOf(main.issuer)] : []), ...vaults.filter((v) => isMine(v)).map((v) => originOf(v.issuer))])];
  const [hub, setHub] = useState(hubs[0] ?? "");
  const [who, setWho] = useState<Audience | null>(null);
  const [typed, setTyped] = useState("");
  const [line, setLine] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = nameFrom(typed);

  if (!hubs.length) return <main className="screen"><Bar title="New vault" back={true} onBack={backOrLauncher} />
    <section className="card"><p>Sign in to a Parachute of your own first: a new vault is made there.</p></section></main>;

  async function make(e: FormEvent) {
    e.preventDefault();
    if (!who || busy) return;
    if (who === "topic") {
      const folder = folderFrom(typed);
      if (!folder || !main) { setError("Give the folder a name."); return; }
      nav(`/v/${encodeURIComponent(main.key)}/new?${new URLSearchParams({ folder })}`);
      return;
    }
    if (!isVaultName(name) || name.length < 2) { setError("Use letters, numbers and hyphens, starting with a letter or number."); return; }
    setBusy(true); setError(null);
    try {
      window.location.assign(await startNewVault(hub, name, line.trim() || null));
    } catch (err) {
      setBusy(false);
      setError(err instanceof HubRefused ? err.message : signInWords(err));
    }
  }

  const topic = who === "topic";
  return (
    <main className="screen new-vault">
      <Bar title="New vault" back={true} onBack={backOrLauncher} />
      <form className="card stack" onSubmit={make} noValidate>
        <fieldset className="plain">
          <legend>Who is it for?</legend>
          {AUDIENCES.map((a) => (
            <label key={a.id} className="line"><span>
              <input type="radio" name="who" checked={who === a.id} onChange={() => { setWho(a.id); setError(null); }} /> {a.label}
              <span className="quiet small"> · {a.hint}</span>
            </span></label>
          ))}
        </fieldset>
        {who && <>
          {topic && <p className="small">A vault keeps things apart from people and AIs. For a topic of your own, a folder in {main ? <strong>{main.vault}</strong> : "your main vault"} keeps it with your notes, and your AI finds it there.</p>}
          <label className="field">
            <span>{topic ? "The folder's name" : "Its name"}</span>
            <input autoCapitalize={topic ? "words" : "off"} autoCorrect="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} aria-invalid={!!error} aria-describedby="nv-hint" />
          </label>
          {!topic && <p className="small quiet" id="nv-hint">{name && name !== typed.trim() ? <>It will be called <strong>{name}</strong>. </> : null}The name is part of its address and can't change.</p>}
          {!topic && <label className="field">
            <span>What it's for <span className="quiet">(optional)</span></span>
            <input value={line} maxLength={160} placeholder={who === "people" ? "The podcast I make with Yun" : "Client work my work AI may read"} onChange={(e) => setLine(e.target.value)} aria-describedby="nv-line" />
          </label>}
          {!topic && <p className="small quiet" id="nv-line">One line in your words. Your AI is told it, so it knows what goes here.</p>}
          {!topic && hubs.length > 1 && <label className="field"><span>On</span>
            <select value={hub} onChange={(e) => setHub(e.target.value)}>{hubs.map((h) => <option key={h} value={h}>{hostOf(h)}</option>)}</select></label>}
          {error && <p className="error" role="alert">{error}</p>}
          <button className="primary" type="submit" disabled={busy || (topic ? !folderFrom(typed) : !name)}>{topic ? "Start the folder" : busy ? "Making it…" : "Make the vault"}</button>
        </>}
      </form>
    </main>
  );
}
