// /parts: the kit's parts, drawn live (Settings › Your AI › Parts for building applets). It is the Parts applet
// (applets/parts.tsx, made from src/kit/catalogue.ts), run in the same sealed frame every applet runs in, so what a
// person or their AI sees here is exactly what an applet gets: the kit and the person's look.
//
// It has no card and doesn't wait for the device's sandbox self-test, as an applet's screen does (AppletScreen): the
// code is this app's own, built in, and its router answers only the look and its own saved state, so there is nothing
// of any vault for it to reach. Never run a vault's code this way.
import { useEffect, useMemo, useState } from "react";
import body from "../../applets/parts.tsx?raw";
import AppletFrame, { appletPage } from "../applet/frame";
import { prepare } from "../applet/code";
import { createSavedModule } from "../applet/modules/saved";
import { createThemeModule } from "../applet/modules/theme";
import { createRouter } from "../applet/router";
import { deviceSaved } from "../shell/saved";
import { tokensNow } from "../theme/store";
import { Bar, backOrLauncher } from "../ui/Bar";

/** Where this page's own saved state is kept on the device (the tab it was on, the counter its useSaved example keeps). */
// (an applet's subject starts with its vault's key, which is never empty: this one can be no applet's)
const SUBJECT = "\u0000parts";
const ROUTER = createRouter([
  createThemeModule({ theme: tokensNow }),
  createSavedModule({ all: () => deviceSaved().load(SUBJECT), put: (entries) => deviceSaved().put(SUBJECT, entries) }),
]);
const GRANT = {};

export default function Parts() {
  const [page, setPage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    let on = true;
    // what it saved is in hand before its first paint, as for any applet
    void deviceSaved().load(SUBJECT).then(() => { if (on) setSaved(true); });
    prepare(body, "tsx").then(({ compiled }) => {
      if (!on) return;
      if (compiled?.ok) setPage(appletPage("tsx", body, compiled.js, "Parts")); else setError(compiled?.error ?? "it couldn't be read");
    }, (e: unknown) => { if (on) setError(e instanceof Error ? e.message : "it couldn't be read"); });
    return () => { on = false; };
  }, []);
  // read as it is sent, so a frame started again gets what was saved since
  const ready = useMemo(() => ({ applet: { id: "parts", name: "Parts" }, access: [], services: [], get saved() { return deviceSaved().now(SUBJECT); } }), []);
  return (
    <main className="screen applet-screen">
      <Bar title="Parts" back={true} onBack={backOrLauncher} />
      {error && <p className="error" role="alert">The parts couldn't be drawn: {error}.</p>}
      {page && saved && <AppletFrame html={page} title="Parts" router={ROUTER} grant={GRANT} ready={ready} />}
    </main>
  );
}
