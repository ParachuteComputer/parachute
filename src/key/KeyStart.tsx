import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { Bar } from "../ui/Bar";
import { ExistingKey, MakeKey, PairLink } from "./KeyWays";
import { useKey } from "./key";
import { Npub } from "./Npub";
import { backPath } from "./needsKey";
import { CLOUD, CLOUD_NAME } from "../vault/parachute";
import { signInWords, startSignIn } from "../vault/signInFlow";
import { goTo } from "../vault/hubPage";

/** Getting a key into the app. On first run this is the first screen, and the two ways in that need no key come first:
 *  Parachute Cloud, and a Parachute of the person's own by its address; a key is one quiet line under them (an applet
 *  that needs one offers it when it opens: key/KeyNeeded.tsx). From Settings, or that line: pair it from a device that
 *  has it, make a new one (and back it up), or paste a recovery key. `?back=` is where to go after (an address in the
 *  app). */
export default function KeyStart({ first = false }: { first?: boolean }) {
  const nav = useNavigate();
  const [params] = useSearchParams();
  const back = backPath(params.get("back"));
  const [making, setMaking] = useState(false);
  // a key made here (not for an applet that asked): its public half, which a Parachute's owner links to the account
  const [made, setMade] = useState(false);
  const key = useKey();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const done = () => nav(back ?? "/", { replace: true });

  // Parachute Cloud signs in with an email, so a person there needs no key: their account is theirs
  async function cloud() {
    setBusy(true); setError(null);
    try {
      const next = await startSignIn(CLOUD, "mine", false);
      if ("go" in next) await goTo(next.go); else nav("/add");
    } catch (e) { setError(signInWords(e)); setBusy(false); }
  }

  if (first) return (
    <main className="screen">
      <Bar title="Parachute" />
      <section className="card stack">
        <p className="lead">New to Parachute, or your notes are on {CLOUD_NAME}?</p>
        <button type="button" className="primary" onClick={() => void cloud()} disabled={busy}>Start with {CLOUD_NAME}</button>
        <p className="quiet small">Your email is all it takes: it makes your account if you're new. No key, no password.</p>
        {error && <p className="error" role="alert">{error}</p>}
      </section>
      {/* another Parachute (the person's own, an org's, a friend's): its address, then its own sign-in */}
      <section className="card stack">
        <p className="lead">Your notes on another Parachute?</p>
        <Link className="secondary" to="/add">Sign in with its address</Link>
        <p className="quiet small">Your own server, an org's or a friend's: its address, then its own sign-in.</p>
      </section>
      <p className="screen-foot quiet small">Already have a personal sign-in key? <Link to="/key?back=%2F">Bring your key</Link></p>
    </main>
  );

  if (made && key) return (
    <main className="screen">
      <Bar title="Your new key" />
      <section className="card stack">
        <p className="lead">This is your new key's public half — it's safe to share.</p>
        <Npub npub={key.npub} />
        <p>A Parachute signs you in with it once its owner links it to your account. Send them this.</p>
        <button type="button" className="primary" onClick={done}>Continue</button>
      </section>
    </main>
  );

  return (
    <main className="screen">
      <Bar title="Your key" back={making ? undefined : back ?? "/settings/you"} />
      <section className="card stack">
        {!making && <>
          <p className="lead">Parachute signs you in, and talks on Buzz and Techne, with your personal key.</p>
          <PairLink back={back} primary />
          <p className="quiet small">The app that holds your key (Buzz desktop, say) sends it here, encrypted end to end.</p>
        </>}
        <MakeKey primary={false} onMaking={setMaking} onDone={() => { setMaking(false); setMade(true); }} />
        {!making && <>
          <p className="quiet small">If you don't have one yet.</p>
          <ExistingKey onKept={done} />
        </>}
      </section>
    </main>
  );
}
