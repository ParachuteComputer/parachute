import { useEffect, useRef, useState, type FormEvent } from "react";
import { CLOUD_VAULT_NAME, nameFrom } from "./NewVault";
import { isVaultName } from "../vault/address";
import { originOf } from "../vault/store";
import { CLOUD, HubRefused } from "../vault/parachute";
import type { FirstVault as First } from "../vault/signInFlow";
import { goTo } from "../vault/hubPage";

/** A person new to Parachute Cloud names their first vault here, in the app, right after the email that made their
 *  account (T-476): the sign-in makes it, then asks for it as their home. The same words Cloud's own page uses. */
export default function FirstVault({ first, onError, onCancel }: { first: First; onError: (e: unknown) => void; onCancel: () => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trimmed = name.trim();
  // Cloud's names are stricter (no underscores, 63 at most); a Parachute of one's own takes what its address takes
  const cloud = originOf(first.hub) === originOf(CLOUD);
  const clean = nameFrom(name, cloud);
  const valid = cloud ? CLOUD_VAULT_NAME.test(clean) : isVaultName(clean) && clean.length >= 2;
  // the sign-in's token can make vaults: ended when the person leaves however they leave (Not now, the bar's back, closing
  // the app). The unmount waits a tick, so React's StrictMode remount in development doesn't end it.
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    const gone = () => void first.end();
    window.addEventListener("pagehide", gone);
    return () => { here.current = false; window.removeEventListener("pagehide", gone); setTimeout(() => { if (!here.current) gone(); }, 0); };
  }, [first]);
  async function make(e: FormEvent) {
    e.preventDefault();
    if (!valid) { setError(`Use at least 2 letters, numbers${cloud ? " or hyphens" : ", hyphens or underscores"}, starting with a letter or number.`); return; }
    setBusy(true); setError(null);
    try {
      const go = await first.make(clean);
      // the person left while it was being made: the vault is theirs, and the next sign-in finds it; don't pull them back
      // (in place of the sign-in's return page, so Back never lands on it: OAuthCallback.tsx)
      if (here.current) await goTo(go, true);
    } catch (err) {
      setBusy(false);
      // a refusal the person can answer (a name taken) stays here; anything else ends this step (the screen says it)
      if (err instanceof HubRefused) setError(err.message); else onError(err);
    }
  }
  return (
    <form className="stack" onSubmit={make} noValidate>
      <p className="lead">Your account is ready. Now your first vault.</p>
      <p>A vault is the private home for your notes. Any AI you invite can read it, and it's always yours to export.</p>
      <label className="field">
        <span>Its name</span>
        <input autoCapitalize="off" autoCorrect="off" spellCheck={false} autoFocus placeholder="notes" value={name} onChange={(e) => { setName(e.target.value); setError(null); }}
          aria-invalid={!!error} aria-describedby="first-hint" />
      </label>
      <p className="small quiet" id="first-hint">{valid && clean !== trimmed ? <>It will be called <strong>{clean}</strong>. </> : null}The name is part of its address and can't change, so pick a word you like. {cloud ? "Lowercase letters, numbers and hyphens." : "Lowercase letters, numbers, hyphens and underscores."}</p>
      {trimmed.length > 0 && !valid && <p className="small quiet" role="status">{clean.length === 1 ? "Use at least 2 characters." : cloud ? "Use plain letters (a–z), numbers and hyphens." : "Use plain letters (a–z), numbers, hyphens and underscores."}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" type="submit" disabled={busy || !clean}>{busy ? "Making it…" : "Make my vault"}</button>
      <button className="quiet-button" type="button" disabled={busy} onClick={() => { void first.end(); onCancel(); }}>Not now</button>
    </form>
  );
}
