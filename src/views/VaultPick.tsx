// Which vaults an applet reaches (docs/ACCESS.md proposal 5), as the person sees it: the ticks (on an applet's card, or
// on the shell's sheet), the line the shell draws over one of Parachute's own (*Vault reaches kitchen · Change*), and the
// line for a vault it was given that this device doesn't hold (*letters isn't on this device · Open*). Every word here is
// the app's; the applet never sees the list it was picked from.
import { PinField } from "../shell/pin";
import { useEffect, useRef, useState } from "react";
import { useSettledPress } from "../ui/press";
import { listedVaults } from "../vault/newVaults";
import { hostOf, listVaults, originOf } from "../vault/store";
import { isMine, whoseSaid } from "../vault/whose";
import { homeVault } from "../shell/frameSource";
import { namesLine, refKey, sameRef, sortPick, type VaultRef } from "../applet/vaultPick";
import { registerVaultForgetter } from "../vault/forget";

/** One vault to tick: every vault this device holds, and every other the person reaches on those hubs. */
export type Choice = { ref: VaultRef; name: string; host: string; held: boolean; theirs: boolean; home: boolean };

/** The vaults on offer, home first: each held vault, then the others the hubs listed. A vault's name alone, or with its
 *  hub's host where two hubs hold one of that name. */
export function pickChoices(): Choice[] {
  const held = listVaults();
  const home = homeVault();
  const out: Choice[] = held.map((v) => ({ ref: { hub: originOf(v.issuer), vault: v.vault }, name: v.vault, host: hostOf(v.issuer), held: true, theirs: !isMine(v), home: home?.key === v.key }));
  for (const hub of [...new Set(held.map((v) => originOf(v.issuer)))]) {
    for (const name of listedVaults(hub)) {
      if (out.some((c) => c.ref.hub === hub && c.ref.vault === name)) continue;
      out.push({ ref: { hub, vault: name }, name, host: hostOf(hub), held: false, theirs: whoseSaid({ issuer: hub, vault: name }) !== "mine", home: false });
    }
  }
  const twice = new Set(out.filter((c, i) => out.findIndex((d) => d.name === c.name) !== i).map((c) => c.name));
  return out.map((c) => (twice.has(c.name) ? { ...c, name: `${c.name} on ${c.host}` } : c))
    .sort((a, b) => Number(b.home) - Number(a.home) || Number(b.held) - Number(a.held) || a.name.localeCompare(b.name));
}

/** The names of these vaults, as the ticks call them. */
export function namesOf(refs: readonly VaultRef[], choices: readonly Choice[] = pickChoices()): string[] {
  return sortPick(refs).map((r) => choices.find((c) => sameRef(c.ref, r))?.name ?? r.vault);
}
/** Where the vaults it was given can't be confirmed here (the approval ran out after its year, its key left the key
 *  list, or it went missing or was put back): it reaches none until they are picked again. Said plainly, no blame. */
export const unconfirmedLine = (applet: string) => `${applet} reaches no vault here until you pick its vaults again`;
export const reachLine = (applet: string, refs: readonly VaultRef[], choices?: readonly Choice[], one = false) =>
  (one ? worksIn(refs, choices) : `${applet} reaches ${namesLine(namesOf(refs, choices))}`);
/** Where one of Parachute's own works (Capture: T-476), as its row in Settings says it. */
export const worksIn = (refs: readonly VaultRef[], choices?: readonly Choice[]) => `Works in: ${refs.length ? namesLine(namesOf(refs, choices)) : "your main vault"}`;

/** The ticks: one per vault on offer; `one`: a choice of one. */
export function PickTicks({ choices, ticked, onChange, legend = "Which vaults may it reach?", one = false, legendHidden = false, mineOnly = false }: {
  choices: readonly Choice[]; ticked: readonly VaultRef[]; onChange: (next: VaultRef[]) => void; legend?: string; one?: boolean; mineOnly?: boolean;
  /** the sheet says it in its heading already */ legendHidden?: boolean }) {
  const on = (r: VaultRef) => ticked.some((t) => sameRef(t, r));
  const flip = (r: VaultRef) => onChange(one ? [r] : on(r) ? ticked.filter((t) => !sameRef(t, r)) : [...ticked, r]);
  return (
    <fieldset className="plain pick-ticks">
      <legend className={legendHidden ? "sr-only" : undefined}>{legend}</legend>
      {choices.map((c) => (
        <label key={refKey(c.ref)} className="line"><span className="check">
          <input type={one ? "radio" : "checkbox"} name={one ? "pick-one" : undefined} checked={on(c.ref)} onChange={() => flip(c.ref)} /> {c.name}
          {(c.home || c.theirs || !c.held) && <span className="quiet"> · {[c.home ? "main" : null, c.theirs ? "someone else's" : null, c.held ? null : "not on this device yet"].filter(Boolean).join(" · ")}</span>}
        </span></label>
      ))}
      <p className="small quiet">{one ? "Only your own vaults. Whoever else is in the one you pick reads what goes there." : mineOnly ? "Only your own vaults. Each note starts in your main vault; the line above sends it elsewhere. Whoever else is in a vault reads what goes there." : "Only the vaults you tick. A vault you add later isn't in it until you tick it here."}</p>
    </fieldset>
  );
}

/** The shell's own sheet to change what an applet reaches: over the applet, answered by a real tap. */
export function PickSheet({ name, initial, onSave, onCancel, error, passcode, one = false, mineOnly = false }: {
  name: string; initial: readonly VaultRef[]; onSave: (picked: VaultRef[]) => void; onCancel: () => void; error?: string | null;
  /** the PIN's box, when approving here asks it (levels, Confirm with) */ passcode?: { value: string; set: (v: string) => void } | null; one?: boolean;
  /** only the person's own vaults (where Journal or Capture works) */ mineOnly?: boolean }) {
  const [choices] = useState(() => pickChoices().filter((c) => !mineOnly || !c.theirs));
  const title = one || mineOnly ? `Where does ${name} work?` : `Which vaults may ${name} reach?`;
  const [ticked, setTicked] = useState<VaultRef[]>(() => sortPick(initial));
  const cancel = useRef<HTMLButtonElement>(null);
  const press = useSettledPress(700);
  useEffect(() => { cancel.current?.focus(); const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel(); }; addEventListener("keydown", esc); return () => removeEventListener("keydown", esc); }, [onCancel]);
  return (
    <div className="sheet-scrim sheet-over-frames" role="presentation">
      <section className="sheet" role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        <PickTicks choices={choices} ticked={ticked} onChange={setTicked} one={one} mineOnly={mineOnly} legend={title} legendHidden />
        {passcode && <label className="line passcode-line"><span>Your Parachute PIN, to approve it</span> <PinField label="Your Parachute PIN" value={passcode.value} onChange={passcode.set} /></label>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="grant-actions">
          <button ref={cancel} type="button" className="quiet-button" onClick={onCancel}>Cancel</button>
          <button type="button" className="primary" disabled={!ticked.length} {...press.bind} onClick={(e) => { if (press.counts(e) && ticked.length) onSave(sortPick(ticked)); }}>Save</button>
        </div>
      </section>
    </div>
  );
}

/** The line over one of Parachute's own: what it reaches, and Change. It never blocks the applet. */
export function PickLine({ text, onChange, onDismiss, act = "Change" }: { text: string; onChange: () => void; onDismiss?: () => void; act?: string }) {
  return (
    <p className="pick-line" role="note">
      <span>{text}</span> · <button type="button" className="link-button" onClick={(e) => { if (e.isTrusted) onChange(); }}>{act}</button>
      {onDismiss && <button type="button" className="link-button pick-line-x" aria-label="Hide this line" onClick={onDismiss}>×</button>}
    </p>
  );
}

/** Capture working in more than one of the person's vaults (T-476, DESIGN §3): "to ari ▾" over where it writes; a tap
 *  lists the others, and one runs Capture there this once. It starts on the main vault each time it opens. */
export function ToLine({ here, hereKey, vaults, onPick }: { here: string; hereKey: string; vaults: readonly { key: string; name: string }[]; onPick: (key: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <p className="pick-line to-line" role="note">
      <span>to</span> <button type="button" className="link-button" aria-haspopup="true" aria-expanded={open} aria-label={`Capturing to ${here}: change`} onClick={(e) => { if (e.isTrusted) setOpen((x) => !x); }}>{here} ▾</button>
      {open && vaults.filter((v) => v.key !== hereKey).map((v) => <span key={v.key}> · <button type="button" className="link-button" onClick={(e) => { if (e.isTrusted) onPick(v.key); }}>{v.name}</button></span>)}
    </p>
  );
}

/** A vault it was given that this device doesn't hold: Open asks its hub for it (one page). */
export function MissingLine({ refs, onOpen, choices }: { refs: readonly VaultRef[]; onOpen: (r: VaultRef) => void; choices?: readonly Choice[] }) {
  if (!refs.length) return null;
  const r = refs[0];
  const [name] = namesOf([r], choices);
  return (
    <p className="pick-line" role="note">
      <span>{name} isn't on this device{refs.length > 1 ? ` (and ${refs.length - 1} more)` : ""}</span> · <button type="button" className="link-button" onClick={(e) => { if (e.isTrusted) onOpen(r); }}>Open</button>
    </p>
  );
}

// the line over one of Parachute's own, hidden with its ×: on this device, until it is picked for
const HIDDEN_KEY = "parachute.pickline.hidden.v1";
const hiddenNow = (): string[] => { try { const v = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? "[]") as unknown; return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(-100) : []; } catch { return []; } };
export const lineHidden = (d: string) => hiddenNow().includes(d);
export const hideLine = (d: string) => { try { localStorage.setItem(HIDDEN_KEY, JSON.stringify([...hiddenNow().filter((x) => x !== d), d])); } catch { /* this session */ } };

registerVaultForgetter("pickline-hidden", (scope) => {
  if (typeof localStorage === "undefined" || localStorage.getItem(HIDDEN_KEY) === null) return;
  const prefix = `${scope.origin}|${scope.vaultName}|`;
  const next = hiddenNow().filter((d) => !d.startsWith(prefix));
  if (next.length) localStorage.setItem(HIDDEN_KEY, JSON.stringify(next));
  else localStorage.removeItem(HIDDEN_KEY);
});
