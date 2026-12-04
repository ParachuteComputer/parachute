import { useEffect } from "react";
import { useSearchParams } from "react-router";
import { invoke } from "@tauri-apps/api/core";
import { Bar } from "../ui/Bar";
import { hostOf } from "../vault/store";

/** On desktop a hub's page (its sign-in, its "Approve Parachute?") opens in a window of its own, never in the app's
 *  (src-tauri/src/hubwindow.rs, T-576): this screen says which hub until the sign-in comes back. Closing that window
 *  stops the sign-in, and the shell steps back from here. */
export default function HubWindow() {
  const [params] = useSearchParams();
  const host = hostOf(params.get("at") ?? "");
  // reached again by Back, after the sign-in: no window is open, so on past this screen to the one before it
  useEffect(() => { void invoke<boolean>("hub_window_show").then((open) => { if (!open) history.back(); }, () => undefined); }, []);
  return (
    <main className="screen">
      <Bar title="Signing in" />
      <section className="card stack" aria-label="The hub's window">
        <p className="lead"><strong>{host}</strong> is open in its own window.</p>
        <p>Finish there, and Parachute comes back here. The window's title is the page's address, so you can see whose page it is.</p>
        <button type="button" className="primary" onClick={() => void invoke("hub_window_show")}>Show its window</button>
        <button type="button" className="secondary" onClick={() => void invoke("hub_window_close")}>Stop signing in</button>
      </section>
    </main>
  );
}
