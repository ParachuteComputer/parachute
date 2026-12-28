// New vault (T-476, several vaults: DESIGN §1, Aaron 12-01: "not intuitive ... how to make a new vault"). One short
// screen, opened from Vault's list of vaults and from Settings. It asks who the vault is for, because a vault is for an
// audience and a topic is a folder: "Just me, for a topic" offers a folder in the main vault instead. Then a name and,
// if they like, one line on what it is for (told to their AI, vault/words.ts). Make it makes the vault on their
// Parachute and opens it in Vault (vault/signInFlow.ts startNewVault).
import { useEffect, useState, type FormEvent } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { heldLevel } from "../vault/reach";
import { doorOf, folderRecords, hasFiles, shellReq } from "../vault/move";
import { Bar, backOrLauncher } from "../ui/Bar";
import { useVaults } from "../vault/hooks";
import { isVaultName } from "../vault/address";
import { cleanFolder } from "../vault/folder";
import { CLOUD, HubRefused } from "../vault/parachute";
import { onCloud } from "../vault/onCloud";
import { homeVault } from "../shell/frameSource";
import { originOf, hostOf, runsCloudWorkers } from "../vault/store";
import { isMine } from "../vault/whose";
import { signInWords, startNewVault } from "../vault/signInFlow";
import { goTo } from "../vault/hubPage";

export type Audience = "vault" | "topic";

/** Parse `?who=`: keeps legacy `?who=people` and `?who=apart` links mapping cleanly to `"vault"`. */
export const parseAudience = (x: string | null): Audience | null => {
  if (x === "vault" || x === "people" || x === "apart") return "vault";
  if (x === "topic") return "topic";
  return null;
};

/** Parachute Cloud's exact vault name rule: 2 to 63 lowercase letters, digits and hyphens, starting with a letter or digit. */
export const CLOUD_VAULT_NAME = /^[a-z0-9][a-z0-9-]{1,62}$/;
/** A vault's name from what was typed: lowercase, spaces to hyphens, nothing a vault name can't hold. On Cloud, underscores become hyphens and length caps at 63. */
export const nameFrom = (typed: string, cloud = false) => {
  const base = typed.trim().toLowerCase().replace(/\s+/g, "-");
  if (cloud) return base.replace(/_/g, "-").replace(/[^a-z0-9-]/g, "").replace(/^-+/, "").slice(0, 63);
  return base.replace(/[^a-z0-9_-]/g, "").replace(/^[-_]+/, "").slice(0, 64);
};
/** A folder's name from what was typed (vault/folder.ts), or "" when it is none. */
export const folderFrom = (typed: string) => cleanFolder(typed) ?? "";

const stateError = (state: unknown): string | null =>
  state && typeof state === "object" && typeof (state as { error?: unknown }).error === "string"
    ? (state as { error: string }).error
    : null;

export default function NewVault() {
  const [params] = useSearchParams();
  const share = params.get("share"), folder = cleanFolder(params.get("folder") ?? "");
  if (share && folder) return <ShareFolder from={share} folder={folder} />;
  return <MakeVault />;
}

/** Share this folder (T-476, DESIGN "the rule needs a way to grow"): a folder of one of the person's vaults becomes a
 *  vault of its own in one step. What moves is shown first, and what doesn't carry; Share makes the vault, moves the
 *  folder's notes into it (vault/move.ts, once it is open) and lands on its Sharing, to invite the people it is for. */
function ShareFolder({ from, folder }: { from: string; folder: string }) {
  const vaults = useVaults();
  const [params] = useSearchParams();
  const loc = useLocation();
  const rec = vaults.find((v) => v.key === from) ?? null;
  const cloud = !!rec && (rec.door === "cloud" || onCloud(rec));
  // Cloud's workers' name rule holds on a personal door too (T-1137); the line about names shared across Cloud doesn't
  const workers = cloud || (!!rec && runsCloudWorkers(rec.door));
  const [notes, setNotes] = useState<{ id: string; path: string }[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [withFiles, setWithFiles] = useState<string[]>([]);
  const [typed, setTyped] = useState(() => params.get("name") ?? nameFrom(folder, workers));
  const [line, setLine] = useState(() => params.get("line") ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(() => stateError(loc.state));
  const ok = !!rec && isMine(rec) && heldLevel(rec) === "write";
  useEffect(() => {
    if (!ok) return;
    let on = true;
    // what moves, and any note with files attached (they can't move to another vault yet: said before anything moves)
    void doorOf(shellReq, from).then(async (door) => {
      const n = await folderRecords(shellReq, door, from, folder);
      const held: string[] = [];
      for (const r of n) if (await hasFiles(shellReq, door, from, r.id)) held.push(r.path.slice(folder.length + 1));
      return { n, held };
    }).then(({ n, held }) => { if (on) { setNotes(n); setWithFiles(held); } }, (e: unknown) => { if (on) setFailed(e instanceof Error ? e.message : String(e)); });
    return () => { on = false; };
  }, [from, folder, ok]);
  const bar = <Bar title="Share this folder" back={true} onBack={backOrLauncher} />;
  if (!rec || !ok) return <main className="screen">{bar}<section className="card"><p>Only a folder in a vault of your own that this device may change can be shared from here.</p></section></main>;
  const name = nameFrom(typed, workers);
  const validName = workers ? CLOUD_VAULT_NAME.test(name) : isVaultName(name) && name.length >= 2;
  async function go(e: FormEvent) {
    e.preventDefault();
    if (busy || !rec || !notes?.length) return;
    if (!validName) { setError("Use letters, numbers and hyphens, starting with a letter or number."); return; }
    setBusy(true); setError(null);
    const backParams = new URLSearchParams({ share: rec.key, folder, name: typed.trim(), ...(line.trim() ? { line: line.trim() } : {}) });
    try { await goTo(await startNewVault(originOf(rec.issuer), name, line.trim() || null, { from: rec.key, folder }, { share: true, back: `/vaults/new?${backParams}` })); }
    catch (err) { setBusy(false); setError(err instanceof HubRefused ? err.message : signInWords(err)); }
  }
  const shown = (notes ?? []).slice(0, 6).map((n) => n.path.slice(folder.length + 1));
  return (
    <main className="screen new-vault">
      {bar}
      <form className="card stack" onSubmit={go} noValidate>
        <p><strong>{folder}</strong> becomes a vault of its own, for the people you share it with. Its notes move there from {rec.vault}.</p>
        {failed ? <p className="error" role="alert">Its notes couldn't be read: {failed}</p>
          : notes === null ? <p className="quiet" role="status">Reading {folder}…</p>
          : !notes.length ? <p>{folder} has no notes to move.</p>
          : <section aria-label="What moves">
              <p className="small">{notes.length === 1 ? "1 note moves" : `${notes.length} notes move`}:</p>
              <ul className="plain small">{shown.map((s) => <li key={s}>{s}</li>)}{notes.length > shown.length && <li className="quiet">and {notes.length - shown.length} more</li>}</ul>
              <p className="small quiet">Their words, fields, types and dates move. Links to them from other notes in {rec.vault} stop working, and their history stays in {rec.vault}. Everyone you invite reads all of the new vault.</p>
              {withFiles.length > 0 && <p className="error" role="alert">{withFiles.slice(0, 3).join(", ")}{withFiles.length > 3 ? ` and ${withFiles.length - 3} more` : ""} {withFiles.length === 1 ? "has" : "have"} pictures or files attached, which can't move to another vault yet. Move {withFiles.length === 1 ? "it" : "them"} out of {folder} first.</p>}
            </section>}
        <label className="field"><span>The vault's name</span>
          <input autoCapitalize="off" autoCorrect="off" spellCheck={false} value={typed} onChange={(e) => { setTyped(e.target.value); setError(null); }} aria-invalid={!!error} /></label>
        <p className="small quiet">{name && name !== typed.trim() ? <>It will be called <strong>{name}</strong>. </> : null}{cloud ? "Names are shared across Parachute Cloud, so make it yours (for example, mara-recipes). " : ""}The name is part of its address and can't change.</p>
        {typed.trim().length > 0 && !name && <p className="small quiet">Vault names use Latin letters (a–z), numbers, and hyphens.</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <label className="field"><span>What it's for <span className="quiet">(optional)</span></span>
          <input value={line} maxLength={160} placeholder={`${folder}, kept with the people I share it with`} onChange={(e) => setLine(e.target.value)} /></label>
        <button className="primary" type="submit" disabled={busy || !name || !notes?.length || withFiles.length > 0}>{busy ? "Sharing…" : `Make ${name || "it"} and move ${notes?.length ?? 0} ${notes?.length === 1 ? "note" : "notes"}`}</button>
      </form>
    </main>
  );
}

function MakeVault() {
  const vaults = useVaults();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const loc = useLocation();
  const main = homeVault(vaults);
  // the Parachutes where the person has a vault of their own: the vault is made on one of them, the main vault's first
  const hubs = [...new Set([...(main ? [originOf(main.issuer)] : []), ...vaults.filter((v) => isMine(v)).map((v) => originOf(v.issuer))])];
  const initialHub = params.get("hub");
  const initialWho = params.get("who");
  const [hub, setHub] = useState(() => (initialHub && hubs.includes(initialHub) ? initialHub : hubs[0] ?? ""));
  const [who, setWho] = useState<Audience>(() => parseAudience(initialWho) ?? "vault");
  const [typed, setTyped] = useState(() => params.get("name") ?? "");
  const [line, setLine] = useState(() => params.get("line") ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(() => stateError(loc.state));
  const cloud = vaults.some((v) => originOf(v.issuer) === hub && (v.door === "cloud" || onCloud(v))) || hub === originOf(CLOUD);
  const workers = cloud || vaults.some((v) => originOf(v.issuer) === hub && runsCloudWorkers(v.door));
  const name = nameFrom(typed, workers);
  const validName = workers ? CLOUD_VAULT_NAME.test(name) : isVaultName(name) && name.length >= 2;
  const choices: { id: Audience; label: string; hint: string }[] = [
    { id: "vault", label: "A separate space (for people, clients, or an AI)", hint: "Anyone or any AI you give access to sees only this vault, never your other vaults." },
    { id: "topic", label: "Just me, for a topic", hint: `a folder in ${main ? main.vault : "your main vault"}, with your other notes` },
  ];

  if (!hubs.length) return <main className="screen"><Bar title="New vault" back={true} onBack={backOrLauncher} />
    <section className="card"><p>Sign in to a Parachute of your own first: a new vault is made there.</p></section></main>;

  async function make(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (who === "topic") {
      const folder = folderFrom(typed);
      if (!folder || !main) { setError("Give the folder a name."); return; }
      nav(`/v/${encodeURIComponent(main.key)}/new?${new URLSearchParams({ folder })}`);
      return;
    }
    if (!validName) { setError("Use letters, numbers and hyphens, starting with a letter or number."); return; }
    setBusy(true); setError(null);
    const backParams = new URLSearchParams({ who, name: typed.trim(), ...(line.trim() ? { line: line.trim() } : {}), ...(hub ? { hub } : {}) });
    try {
      await goTo(await startNewVault(hub, name, line.trim() || null, undefined, { share: true, back: `/vaults/new?${backParams}` }));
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
          {choices.map((a) => (
            <label key={a.id} className="line"><span className="check">
              <input type="radio" name="who" checked={who === a.id} onChange={() => { setWho(a.id); setError(null); }} /> {a.label}
              <span className="quiet small" style={{ display: "block", marginLeft: "1.45em", marginTop: "0.15em" }}>{a.hint}</span>
            </span></label>
          ))}
        </fieldset>
        {topic && <p className="small">A vault keeps things apart from people and AIs. For a topic of your own, a folder in {main ? <strong>{main.vault}</strong> : "your main vault"} keeps it with your notes, and your AI finds it there.</p>}
        <label className="field">
          <span>{topic ? "The folder's name" : "Its name"}</span>
          <input autoCapitalize={topic ? "words" : "off"} autoCorrect="off" spellCheck={false} value={typed} onChange={(e) => { setTyped(e.target.value); setError(null); }} aria-invalid={!!error} aria-describedby="nv-hint" />
        </label>
        {!topic && <p className="small quiet" id="nv-hint">{name && name !== typed.trim() ? <>It will be called <strong>{name}</strong>. </> : null}{cloud ? "Names are shared across Parachute Cloud, so make it yours (for example, mara-recipes). " : ""}The name is part of its address and can't change.</p>}
        {!topic && typed.trim().length > 0 && !name && <p className="small quiet">Vault names use Latin letters (a–z), numbers, and hyphens.</p>}
        {error && <p className="error" role="alert">{error}</p>}
        {!topic && <label className="field">
          <span>What it's for <span className="quiet">(optional)</span></span>
          <input value={line} maxLength={160} placeholder="Client work, or notes for one AI" onChange={(e) => setLine(e.target.value)} aria-describedby="nv-line" />
        </label>}
        {!topic && <p className="small quiet" id="nv-line">One line in your words. Your AI is told it, so it knows what goes here.</p>}
        {!topic && hubs.length > 1 && <label className="field"><span>On</span>
          <select value={hub} onChange={(e) => setHub(e.target.value)}>{hubs.map((h) => <option key={h} value={h}>{hostOf(h)}</option>)}</select></label>}
        <button className="primary" type="submit" disabled={busy || (topic ? !folderFrom(typed) : !name)}>{topic ? "Start the folder" : busy ? "Making it…" : "Make the vault"}</button>
      </form>
    </main>
  );
}
