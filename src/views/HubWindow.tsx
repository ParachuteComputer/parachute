import { useEffect, useRef } from "react";
import { useSearchParams } from "react-router";
import { invoke } from "@tauri-apps/api/core";
import { Bar } from "../ui/Bar";
import { hostOf } from "../vault/store";

/** On desktop a hub's page (its sign-in, its "Approve Parachute?") opens in a window of its own, never in the app's
 *  (src-tauri/src/hubwindow.rs, vault/hubPage.ts, T-576): this screen says which hub until the sign-in comes back.
 *  When there is no such window (the person closed it, or this is Back after the sign-in), it steps back, once. */
export default function HubWindow() {
  const [params] = useSearchParams();
  const host = hostOf(params.get("at") ?? "");
  const left = useRef(false);
  useEffect(() => {
    const leave = () => { if (!left.current) { left.current = true; history.back(); } };
    // the shell's word when the hub's window closes before the hub sent the person back
    window.addEventListener("parachute-hub-window-closed", leave);
    void invoke<boolean>("hub_window_show").then((open) => { if (!open) leave(); }, () => undefined);
    return () => window.removeEventListener("parachute-hub-window-closed", leave);
  }, []);
  const ask = (cmd: string) => () => { void invoke(cmd).catch(() => undefined); };
  return (
    <main className="screen">
      <Bar title="Signing in" />
      <section className="card stack" aria-label="The hub's window">
        <p className="lead"><strong>{host}</strong> is open in its own window.</p>
        <p>Finish there, and Parachute comes back here. The window's title is the page's address, so you can see whose page it is.</p>
        <button type="button" className="primary" onClick={ask("hub_window_show")}>Show its window</button>
        <button type="button" className="secondary" onClick={ask("hub_window_close")}>Stop signing in</button>
      </section>
    </main>
  );
}
