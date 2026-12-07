// The card an applet's screen shows when the applet needs the person's key and this device has none (DESIGN-t570.md A):
// the first time an email-only person meets keys at all. Once a key is here (and its backup step is done), the screen
// goes on to the applet as it would have.
import { useState } from "react";
import { useLocation } from "react-router";
import { ExistingKey, MakeKey, PairLink } from "./KeyWays";
import { needWords, type KeyNeed } from "./needsKey";

/** `onMaking(true)`: a key is being made here, so keep this card up through its backup step; `onDone` once it's over. */
export function KeyNeeded({ name, need, onMaking, onDone }: { name: string; need: KeyNeed; onMaking: (on: boolean) => void; onDone: () => void }) {
  const { pathname, search } = useLocation();
  const [making, setMaking] = useState(false);
  return (
    <section className="card stack" aria-labelledby="key-needed">
      <h2 id="key-needed">{name} needs your key</h2>
      {!making && <p>{needWords(need)}, so it signs what it sends with a key kept on this device. Make one now, or bring the one you have.</p>}
      <MakeKey onMaking={(on) => { setMaking(on); onMaking(on); }} onDone={() => onDone()} />
      {!making && <>
        <PairLink back={`${pathname}${search}`} />
        <ExistingKey onKept={onDone} />
        {need.techne && <p className="quiet small">Techne asks one more step the first time: turning on your key in your Techne account. Parachute shows you how.</p>}
      </>}
    </section>
  );
}
