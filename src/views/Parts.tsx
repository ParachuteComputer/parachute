// /parts: the kit's parts, drawn live (Settings › Parts for building applets). It is the Parts applet
// (applets/parts.tsx, made from src/kit/catalogue.ts), run in the same sealed frame every applet runs in, so what a
// person or their AI sees here is exactly what an applet gets: the kit, the person's look, and nothing of any vault
// (its router answers the look only; it has no card because it asks for nothing).
import { useEffect, useState } from "react";
import body from "../../applets/parts.tsx?raw";
import AppletFrame, { appletPage } from "../applet/frame";
import { prepare } from "../applet/code";
import { createThemeModule } from "../applet/modules/theme";
import { createRouter } from "../applet/router";
import { tokensNow } from "../theme/store";
import { Bar } from "../ui/Bar";

const ROUTER = createRouter([createThemeModule({ theme: tokensNow })]);
const GRANT = {};
const READY = { applet: { id: "parts", name: "Parts" }, access: [], services: [] };

export default function Parts() {
  const [page, setPage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let on = true;
    void prepare(body, "tsx").then(({ compiled }) => {
      if (!on) return;
      if (compiled?.ok) setPage(appletPage("tsx", body, compiled.js, "Parts")); else setError(compiled?.error ?? "it couldn't be read");
    });
    return () => { on = false; };
  }, []);
  return (
    <main className="screen applet-screen">
      <Bar title="Parts" back={true} />
      {error && <p className="error" role="alert">The parts couldn't be drawn: {error}.</p>}
      {page && <AppletFrame html={page} title="Parts" router={ROUTER} grant={GRANT} ready={READY} />}
    </main>
  );
}
