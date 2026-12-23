// /v/<vault>/start-now: what an old AI knows about the person, as their first note here. For someone moving off
// ChatGPT, Claude or Gemini: no file and no waiting for an export. Copy a question, paste the answer, read it, save it.
// What is saved is an ordinary note, `About me (from ChatGPT)`, whose first line says who wrote it and that the person
// checked it. Keys are looked for as the words come in (kit/keyCheck.ts), before they are kept anywhere: not in the
// draft on this device, not in the vault. Opened from Vault's Types and tables, beside Import from Notion.
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { VaultConflictError, VaultNotFoundError } from "@openparachute/surface-client";
import { Bar, backOrLauncher } from "../ui/Bar";
import { checkKeys, REMOVED, type KeyFinding } from "../kit/keyCheck";
import { useVault } from "../vault/hooks";
import { clientFor } from "../vault/client";
import { ABOUT_ME, EDITOR_DRAFT_PREFIX } from "../vault/drafts";
import { endedWords, signInAgainHref } from "../vault/failure";
import { noteHref } from "../vault/notes";
import { isMine } from "../vault/whose";
import { canWrite, needWrite, NeedsWriteError } from "../vault/writeAsk";
import type { VaultRecord } from "../vault/store";
import { pathFromText, plainNoteError } from "./NoteEdit";

/** What to ask the old AI. */
export const ASK = "Write what you know about me: who I am, what I'm working on, what I've decided, how I like answers. Mark what you're unsure of.";
const AIS = ["ChatGPT", "Claude", "Gemini", "Other"] as const;
type Ai = (typeof AIS)[number];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The AI as the note names it: one of the three, or what the person called another. */
const nameOf = (ai: Ai | "", other: string) => (ai === "Other" ? other.replace(/\s+/g, " ").trim() || "another AI" : ai);
export const titleFor = (name: string) => pathFromText(`About me (from ${name})`);
export const firstLine = (name: string, at = new Date()) => `Written by ${name} on ${at.getDate()} ${MONTHS[at.getMonth()]}, checked by me.`;

/** The same note, whatever day its first line says: a save tried again after midnight. */
const sameWords = (a: string, b: string) => { const undated = (t: string) => t.replace(/ on \d{1,2} [A-Z][a-z]+, checked by me\.(?=\n)/, ""); return undated(a) === undated(b); };

/** What waits on this device until it is saved (or the vault is signed out of: vault/drafts.ts). */
type Draft = { text: string; ai: Ai | ""; other: string };
const EMPTY: Draft = { text: "", ai: "", other: "" };
const draftAt = (key: string) => `${EDITOR_DRAFT_PREFIX}${key}:${ABOUT_ME}`;
function readDraft(key: string): Draft {
  try {
    const d = JSON.parse(localStorage.getItem(draftAt(key)) ?? "null") as Partial<Draft> | null;
    if (!d || typeof d.text !== "string") return EMPTY;
    return { text: d.text, ai: AIS.find((a) => a === d.ai) ?? "", other: typeof d.other === "string" ? d.other : "" };
  } catch { return EMPTY; }
}
function keepDraft(key: string, d: Draft | null) {
  try { if (d?.text.trim()) localStorage.setItem(draftAt(key), JSON.stringify(d)); else localStorage.removeItem(draftAt(key)); } catch { /* this screen only */ }
}

/** The note made, kept with this step of the history: back from Connect an AI, its line to copy is still here. */
type Saved = { id: string; title: string; taken: string | null };
const savedOf = (state: unknown): Saved | null => {
  const s = (state as { saved?: Partial<Saved> } | null)?.saved;
  return s && typeof s.id === "string" && typeof s.title === "string" ? { id: s.id, title: s.title, taken: typeof s.taken === "string" ? s.taken : null } : null;
};

const SAYS: Record<Extract<KeyFinding, { action: "counted" }>["kind"], string> = { password: "A password", "api-key": "A key or token with its name", card: "A card number", token: "A long code" };
/** At most this many are listed; the count says them all. */
const LISTED = 5;

/** Text with a Copy button, and what to do where there is no copying. */
function CopyLine({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState<"" | "yes" | "failed">("");
  const canCopy = typeof navigator !== "undefined" && !!navigator.clipboard;
  const copy = () => navigator.clipboard.writeText(text).then(() => setCopied("yes"), () => setCopied("failed"));
  return <>
    <p className="sn-copy">{text}</p>
    {canCopy && <p><button type="button" className="quiet-button" aria-label={copied === "yes" ? `Copied ${label}` : `Copy ${label}`} onClick={() => void copy()}>{copied === "yes" ? "Copied" : "Copy"}</button></p>}
    {(copied === "failed" || !canCopy) && <p className="small quiet">Press and hold the words to select them.</p>}
  </>;
}

export default function StartNow() {
  const { vault: key } = useParams();
  const rec = useVault(key);
  const saved = savedOf(useLocation().state);
  const bar = <Bar title={saved ? "Saved" : "Start now"} back={true} onBack={backOrLauncher} />;
  if (!rec) return <main className="screen">{bar}<p className="error" role="alert">This device doesn't hold that vault.</p></main>;
  if (!isMine(rec)) return <main className="screen">{bar}<p>This is a note about you, so it goes in a vault of your own. {rec.vault} is someone else's.</p></main>;
  return <main className="screen start-now">{bar}{saved ? <Done rec={rec} saved={saved} /> : <Paste key={rec.key} rec={rec} />}</main>;
}

function Done({ rec, saved }: { rec: VaultRecord; saved: Saved }) {
  return <>
    <p role="status"><b>{saved.title}</b> is in {rec.vault}.{saved.taken && <> You already had a note called {saved.taken}. It is as it was.</>}</p>
    <p><Link className="quiet-button" to={noteHref(rec.key, saved.id)}>Open the note</Link></p>
    <h2>Copy this for your new AI</h2>
    <CopyLine text={`Read ${saved.title} in my Parachute first.`} label="the line for your new AI" />
    <p className="small quiet">It needs to be connected to your Parachute to read it.</p>
    <p><Link className="quiet-button" to="/connect">Connect an AI</Link></p>
  </>;
}

function Paste({ rec }: { rec: VaultRecord }) {
  const nav = useNavigate();
  const [d, setD] = useState(() => readDraft(rec.key));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [ended, setEnded] = useState(false);
  // Back while it saves: the note is made, and the person stays where they went
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const box = useRef<HTMLTextAreaElement>(null);
  const change = (next: Partial<Draft>) => { const now = { ...d, ...next }; setD(now); keepDraft(rec.key, now); setError(""); };
  // every change is checked, so the words are never held or kept here with a key in them
  const write = (typed: string) => change({ text: checkKeys(typed).text });
  // (counted in the words as they are: another answer pasted over them starts again)
  const replaced = d.text.split(REMOVED).length - 1;
  const maybe = checkKeys(d.text).findings.filter((f) => f.action === "counted");
  const show = (f: KeyFinding) => { box.current?.focus(); box.current?.setSelectionRange(f.start, f.end); };
  const name = nameOf(d.ai, d.other);

  const save = async () => {
    if (busy) return;
    if (!d.text.trim()) { setError("Paste the answer first."); return; }
    if (!d.ai) { setError("Say which AI wrote it."); return; }
    setBusy(true); setError(""); setEnded(false);
    const title = titleFor(name), content = `${firstLine(name)}\n\n${d.text.trim()}`;
    try {
      if (!canWrite(rec.key)) needWrite(rec.key);
      const c = clientFor(rec);
      let made: { id: string; title: string } | null = null;
      for (let n = 1; !made; n++) {
        const path = n === 1 ? title : `${title} ${n}`;
        try { made = { id: (await c.createNote({ path, content })).id, title: path }; }
        catch (e) {
          // a note has that name: the next free one, never over it. Unless it is this very note, from a save whose answer was lost
          if (!(e instanceof VaultConflictError) || n >= 20) throw e;
          // (not known, for want of an answer: no second one is made)
          const there = await c.getNote(path).catch((x: unknown) => { if (x instanceof VaultNotFoundError) return null; throw x; });
          if (there && sameWords(there.content ?? "", content)) made = { id: there.id, title: path };
        }
      }
      // (words begun here again while it saved are another draft, and stay)
      if (JSON.stringify(readDraft(rec.key)) === JSON.stringify(d)) keepDraft(rec.key, null);
      if (here.current) nav(".", { replace: true, state: { saved: { ...made, taken: made.title === title ? null : title } satisfies Saved } });
    } catch (e) {
      if (!here.current) return;
      setBusy(false);
      const over = endedWords(rec, e);
      setEnded(!!over);
      setError(over ?? (e instanceof NeedsWriteError ? e.message : plainNoteError(e, "save")));
    }
  };

  return <>
    <p>Bring what your old AI knows about you, so a new one doesn't start from nothing. It takes about two minutes.</p>
    <h2>1. Ask your old AI</h2>
    <CopyLine text={ASK} label="what to ask" />
    <h2>2. Paste its answer</h2>
    <fieldset className="plain choice" disabled={busy}>
      <legend className="sr-only">Which AI wrote it?</legend>
      {AIS.map((a) => <label key={a}><input type="radio" name="ai" checked={d.ai === a} onChange={() => change({ ai: a })} /> {a}</label>)}
    </fieldset>
    {d.ai === "Other" && <label className="field"><span>Its name</span><input value={d.other} maxLength={40} disabled={busy} onChange={(e) => change({ other: e.target.value })} /></label>}
    <div className="sn-note">
      {d.ai && <><strong>{titleFor(name)}</strong><span className="small quiet">{firstLine(name)}</span></>}
      <textarea ref={box} className="note-text" aria-label="Its answer" placeholder="Paste here" value={d.text} readOnly={busy} onChange={(e) => write(e.target.value)} />
    </div>
    <h2>3. Read it, fix it, save it</h2>
    <div role="status">
      {replaced > 0 && <p><b>{replaced === 1 ? "1 thing looks like a key" : `${replaced} things look like keys`}</b> and {replaced === 1 ? "was" : "were"} replaced with [key removed]. A key that was ever pasted into a chat should be changed.</p>}
      {maybe.length > 0 && <p><b>{maybe.length === 1 ? "1 thing may be private." : `${maybe.length} things may be private.`}</b> {maybe.length === 1 ? "It was" : "They were"} left as {maybe.length === 1 ? "it is" : "they are"}: take out what shouldn't be here.</p>}
    </div>
    {maybe.length > 0 && <ul className="sn-found" aria-label="May be private">
      {maybe.slice(0, LISTED).map((f, i) => <li key={`${f.start}`}><span>{SAYS[f.kind as keyof typeof SAYS]}</span><button type="button" className="quiet-button" aria-label={`Show ${i + 1}: ${SAYS[f.kind as keyof typeof SAYS]}`} onClick={() => show(f)}>Show</button></li>)}
      {maybe.length > LISTED && <li className="small quiet">and {maybe.length - LISTED} more</li>}
    </ul>}
    <p className="small quiet">Any AI you connect to {rec.vault} can read this note. This check only knows some keys by how they look, so read it through.</p>
    {error && <p className="error" role="alert">{error}{ended && <> <Link to={signInAgainHref(rec.key)}>Sign in again</Link></>}</p>}
    <button type="button" className="primary" disabled={busy || !d.text.trim()} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</button>
  </>;
}
