// /parts: the kit's parts, drawn live (Applets › Parts for building applets), and the person's own components. It is the Parts applet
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
import { refreshComponents } from "../applet/useComponents";
import { listVaults } from "../vault/store";
import { whoseOf } from "../vault/whose";
import { createThemeModule } from "../applet/modules/theme";
import { createRouter } from "../applet/router";
import { deviceSaved } from "../shell/saved";
import { sheetFrameShown, tokensNow } from "../theme/store";
import { Bar } from "../ui/Bar";

/** Where this page's own saved state is kept on the device (the tab it was on, the counter its useSaved example keeps). */
// (an applet's subject starts with its vault's key, which is never empty: this one can be no applet's)
const SUBJECT = "\u0000parts";
const ROUTER = createRouter([
  createThemeModule({ theme: tokensNow }),
  createSavedModule({ all: () => deviceSaved().load(SUBJECT), put: (entries) => deviceSaved().put(SUBJECT, entries) }),
]);
const GRANT = {};

/** How long the page waits for the person's vaults before it draws without their components: a hub that doesn't answer
 *  (a box asleep) must not hold the parts, which need no vault, behind it. */
const OWN_WAIT_MS = 2000;
/** The person's own components: in each vault of theirs on this device, its name, id, glyph, note and props. It hands
 *  the page names only (the read itself is the shared one, code included, that Applets also uses). One made for a newer
 *  Parachute is left out: it can't be imported here. */
async function ownComponents() {
  const mine = listVaults().filter((v) => whoseOf(v) === "mine");
  const read = await Promise.all(mine.map((v) => refreshComponents(v).catch(() => null)));
  return read.flatMap((r, i) => (r?.state === "ok" ? r.entries.filter((c) => !c.newer).map((c) => ({ id: c.component.id, name: c.component.name, glyph: c.component.glyph, ...(c.component.note ? { note: c.component.note } : {}), vault: mine[i].vault, props: Object.keys(c.component.props) })) : []));
}
const LATE = Symbol("late");
const inTime = <T,>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<typeof LATE>((done) => setTimeout(() => done(LATE), ms))]);

export default function Parts() {
  // its frame gets the stylesheet, as an applet's screen does (theme/store.ts)
  useEffect(() => sheetFrameShown(), []);
  const [page, setPage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [own, setOwn] = useState<Awaited<ReturnType<typeof ownComponents>> | null>(null);
  const [late, setLate] = useState(false);
  useEffect(() => {
    let on = true;
    // what it saved is in hand before its first paint, as for any applet
    void deviceSaved().load(SUBJECT).then(() => { if (on) setSaved(true); });
    void inTime(ownComponents(), OWN_WAIT_MS).then((o) => { if (!on) return; if (o === LATE) { setLate(true); setOwn([]); } else setOwn(o); }, () => { if (on) setOwn([]); });
    prepare(body, "tsx").then(({ compiled }) => {
      if (!on) return;
      if (compiled?.ok) setPage(appletPage("tsx", body, compiled.js, "Parts")); else setError(compiled?.error ?? "it couldn't be read");
    }, (e: unknown) => { if (on) setError(e instanceof Error ? e.message : "it couldn't be read"); });
    return () => { on = false; };
  }, []);
  // read as it is sent, so a frame started again gets what was saved since
  const ready = useMemo(() => ({ applet: { id: "parts", name: "Parts" }, access: [], services: [], own: own ?? [], ownLate: late, get saved() { return deviceSaved().now(SUBJECT); } }), [own, late]);
  return (
    <main className="screen applet-screen">
      <Bar title="Parts" back="/applets" />
      {error && <p className="error" role="alert">The parts couldn't be drawn: {error}.</p>}
      {page && saved && own !== null && <AppletFrame sheet html={page} title="Parts" router={ROUTER} grant={GRANT} ready={ready} />}
    </main>
  );
}
