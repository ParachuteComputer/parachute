// Make it mine and Go back (shell/makeMine.ts): the shell's own sheet, one tap each. Opened from an applet's ⋯ menu, or
// by an address (`?mine=1` on one of Parachute's own, `?mine=back` on a copy) that the list's rows link to: the sheet
// asks, and only a real tap on it writes.
import { useEffect, useState } from "react";
import { Glyph } from "../ui/Glyph";
import { officialFace, type OfficialName } from "../applet/parachuteSource";
import { goBack, makeMine } from "../shell/makeMine";

export default function MineSheet({ which, back, vaultName, onDone, onClose }: { which: OfficialName; back: { vault: string; noteId: string } | null; vaultName: string;
  onDone: (to: { vault: string; noteId: string } | null) => void; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const face = officialFace(which);
  useEffect(() => { const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; addEventListener("keydown", esc); return () => removeEventListener("keydown", esc); }, [onClose]);
  const act = (e: React.MouseEvent) => {
    if (!e.isTrusted || busy) return;
    setBusy(true); setError("");
    (back ? goBack(which, back).then(() => null) : makeMine(which)).then(onDone, (err: unknown) => { setError(err instanceof Error ? err.message : "That couldn't be saved."); setBusy(false); });
  };
  return (
    <div className="sheet-scrim sheet-over-frames" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <section className="sheet" role="dialog" aria-modal="true" aria-label={back ? `Go back to Parachute's ${face.name}` : `Make ${face.name} yours`}>
        <h2><span aria-hidden="true"><Glyph g={face.glyph} /></span> {back ? `Go back to Parachute's ${face.name}?` : `Make ${face.name} yours?`}</h2>
        {back
          ? <p>Parachute's {face.name} goes back on your bar. Your copy stays in Applets, unpinned. Nothing is deleted.</p>
          : <p>A copy goes into {vaultName} as your own applet. You and your AI can change it. Yours stops following Parachute's updates. You'll be told when theirs is newer, and you can go back any time. It starts on your home vault alone, as a new applet does: give it more from its menu.</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="grant-actions">
          <button type="button" className="primary" disabled={busy} onClick={act}>{back ? "Go back" : "Make it mine"}</button>
          <button type="button" className="quiet-button" onClick={onClose}>Not now</button>
        </div>
      </section>
    </div>
  );
}
