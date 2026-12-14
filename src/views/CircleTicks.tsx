// Which Techne circles an applet may use (docs/design/TECHNE.md), on its card: one tick per circle it names, by the
// applet's own name for it, quoted. Only the circles ticked go into its signed approval; it reads and posts in those
// alone (the shell, and Rust, hold every circle call to them). The same ticks as a vault pick (VaultPick.tsx).
import type { Circle } from "../applet/techne";

export function CircleTicks({ circles, ticked, onChange }: { circles: readonly Circle[]; ticked: readonly string[]; onChange: (next: string[]) => void }) {
  const flip = (id: string) => onChange(ticked.includes(id) ? ticked.filter((t) => t !== id) : [...ticked, id]);
  return (
    <fieldset className="plain pick-ticks">
      <legend>Which of your Techne circles may it use?</legend>
      {circles.map((c) => (
        <label key={c.id} className="line"><span className="check"><input type="checkbox" checked={ticked.includes(c.id)} onChange={() => flip(c.id)} /> «{c.name}»</span></label>
      ))}
      <p className="small quiet">Only the circles you tick. Its names for them are its own.</p>
    </fieldset>
  );
}
