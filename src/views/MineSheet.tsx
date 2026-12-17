// Make it mine and Go back (shell/makeMine.ts): the shell's own sheet, one tap each. Opened from an applet's ⋯ menu, or
// by an address (`?mine=1` on one of Parachute's own, `?mine=back` on a copy) that the list's rows link to: the sheet
// asks, and only a real tap on it writes.
import { useSheetBack } from "../shell/nativeBack";
import { useEffect, useState } from "react";
import { Glyph } from "../ui/Glyph";
import { officialFace, type OfficialName } from "../applet/parachuteSource";
import { endMakeMineManage, goBack, hasMakeMineManage, makeMine, MakeMineNeedsAdminError, startMakeMineManage } from "../shell/makeMine";
import { goTo } from "../vault/hubPage";

/** Make it mine sheets on screen (the admin asked for ends when the last goes). */
let openSheets = 0;

export default function MineSheet({ which, back, vaultName, onDone, onClose }: { which: OfficialName; back: { vault: string; noteId: string } | null; vaultName: string;
  onDone: (to: { vault: string; noteId: string } | null) => void; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [needsAdmin, setNeedsAdmin] = useState(false);
  // back from the hub with the admin asked for: the next tap finishes (it lasts that one tap, makeMine.ts)
  const [held, setHeld] = useState(() => !back && hasMakeMineManage());
  // the sheet gone any way at all (not only Not now): the admin it asked for goes too. A microtask later, so React's
  // StrictMode remount in development keeps it
  useEffect(() => {
    if (back) return;
    openSheets++;
    return () => { openSheets--; queueMicrotask(() => { if (!openSheets) endMakeMineManage(); }); };
  }, [back]);
  // Back from the hub's page to this one kept in the browser's cache: the sheet answers again
  useEffect(() => {
    const shown = (e: PageTransitionEvent) => { if (e.persisted) setBusy(false); };
    addEventListener("pageshow", shown);
    return () => removeEventListener("pageshow", shown);
  }, []);
  const ready = held && !needsAdmin;
  const face = officialFace(which);
  // not while a write is on its way: the admin it writes with would end under it
  const close = () => {
    if (busy) return;
    if (!back) endMakeMineManage();
    onClose();
  };
  useSheetBack(close);
  const act = (e: React.MouseEvent) => {
    if (!e.isTrusted || busy) return;
    setBusy(true); setError("");
    (back ? goBack(which, back).then(() => null) : makeMine(which)).then(onDone, (err: unknown) => {
      setHeld(false);
      if (!back && err instanceof MakeMineNeedsAdminError) {
        setNeedsAdmin(true);
        setBusy(false);
        return;
      }
      setError(err instanceof Error ? err.message : "That couldn't be saved.");
      setBusy(false);
    });
  };
  const confirmAdmin = (e: React.MouseEvent) => {
    if (!e.isTrusted || busy) return;
    setBusy(true); setError("");
    startMakeMineManage(which).then((to) => goTo(to)).catch((err: unknown) => {
      setError(err instanceof Error ? err.message : "Your Parachute didn't answer.");
      setBusy(false);
    });
  };
  return (
    <div className="sheet-scrim sheet-over-frames" onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
      <section className="sheet" role="dialog" aria-modal="true" aria-label={back ? `Go back to Parachute's ${face.name}` : `Make ${face.name} yours`}>
        <h2><span aria-hidden="true"><Glyph g={face.glyph} /></span> {back ? `Go back to Parachute's ${face.name}?` : `Make ${face.name} yours?`}</h2>
        {back
          ? <p>Parachute's {face.name} goes back on your bar. Your copy stays in Applets, unpinned. Nothing is deleted.</p>
          : needsAdmin
            ? <>
              <p>Making {face.name} yours adds an applet to {vaultName}, which needs temporary admin permission on your Parachute.</p>
              <p className="quiet">Nothing was copied yet. On your Parachute's page, tick admin for {vaultName}; then tap Make it mine again here.</p>
            </>
            : <>
              <p>A copy goes into {vaultName} as your own applet. You and your AI can change it. Yours stops following Parachute's updates. You'll be told when theirs is newer, and you can go back any time. It starts on your main vault alone, as a new applet does: give it more from its menu.</p>
              {ready && <p className="quiet" role="status">Temporary permission is ready. Tap Make it mine to finish.</p>}
            </>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="grant-actions">
          {needsAdmin
            ? <button type="button" className="primary" disabled={busy} onClick={confirmAdmin}>{busy ? "Opening your Parachute…" : "Confirm permission"}</button>
            : <button type="button" className="primary" disabled={busy} onClick={act}>{back ? "Go back" : "Make it mine"}</button>}
          <button type="button" className="quiet-button" disabled={busy} onClick={close}>Not now</button>
        </div>
      </section>
    </div>
  );
}
