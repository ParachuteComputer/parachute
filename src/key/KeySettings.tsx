import { useEffect, useState } from "react";
import { Link } from "react-router";
import { forgetKey, keysHere, readKeyAgain, shortNpub, useKey, useKeyProblem, useUnbacked } from "./key";
import { Npub } from "./Npub";
import { BackUp } from "./Backup";
import { PairOut } from "./PairOut";

/** Settings: this device's key. Vaults stay signed in when it goes; the next sign-in needs a key again or a password. */
const said = (e: unknown) => (e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : String(e));
export default function KeySettings() {
  const key = useKey();
  const problem = useKeyProblem();
  const unbacked = useUnbacked();
  const [sure, setSure] = useState(false);
  const [backing, setBacking] = useState(false);
  const [pairing, setPairing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // the key went while Pair another device was open: it doesn't come back on its own with the next key
  useEffect(() => { if (!key) setPairing(false); }, [key]);
  if (!keysHere()) return null;
  return (
    <section className="card" aria-labelledby="s-key">
      <h3 id="s-key">Your key</h3>
      {key ? <>
        <Npub npub={key.npub} />
        {unbacked && <p className="small">Not backed up yet. If this device is lost, so is this key.</p>}
        {backing ? <BackUp onSaved={unbacked ? () => setBacking(false) : undefined} onClose={() => setBacking(false)} />
          : pairing ? <PairOut onClose={() => setPairing(false)} />
          : <div className="row-buttons">
            <button type="button" className="quiet-button" onClick={() => { setSure(false); setBacking(true); }}>Back up your key</button>
            <button type="button" className="quiet-button" onClick={() => { setSure(false); setPairing(true); }}>Pair another device</button>
          </div>}
        {pairing ? null : sure ? <div className="stack">
          <p className="small">Remove {shortNpub(key.npub)} from this device? Vaults stay signed in. If you haven't backed it up and no other device has it, it is gone for good, and Parachutes and Techne that knew it will need a new key linked.</p>
          <div className="row-buttons">
            <button type="button" className="quiet-button" onClick={() => { forgetKey().then(() => setSure(false), (e: unknown) => setError(said(e))); }}>Remove</button>
            <button type="button" className="quiet-button" onClick={() => setSure(false)}>Keep</button>
          </div>
        </div> : <button type="button" className="quiet-button" onClick={() => { setBacking(false); setSure(true); }}>Remove from this device</button>}
      </> : problem?.code === "unavailable" ? <div className="stack">
        <p className="error">{problem.message}</p>
        <div className="row-buttons"><button type="button" className="quiet-button" onClick={() => void readKeyAgain()}>Try again</button></div>
      </div> : problem ? <div className="stack">
        <p className="error">{problem.message}</p>
        {sure ? <>
          <p className="small">Remove what is kept? If no other device has this key and you have no recovery key for it, it is gone for good, and Parachutes and Techne that knew it will need a new key linked.</p>
          <div className="row-buttons">
            <button type="button" className="quiet-button" onClick={() => { forgetKey().then(() => { setSure(false); setError(null); }, (e: unknown) => setError(said(e))); }}>Remove</button>
            <button type="button" className="quiet-button" onClick={() => setSure(false)}>Keep</button>
          </div>
        </> : <div className="row-buttons"><button type="button" className="quiet-button" onClick={() => setSure(true)}>Remove it from this device</button></div>}
      </div> : key === null ? <p className="quiet">None on this device. <Link to="/key">Add your key</Link></p> : null}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
