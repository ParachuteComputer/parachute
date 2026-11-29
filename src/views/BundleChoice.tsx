// Which bundle opens (docs/NAVIGATION.md "Bundles"): Parachute Simplified, Everything, or one of the person's bundle records, and the
// home vault that holds them. The choice is this device's, and the settings note's `bundle` follows it, so a new device
// of theirs opens the same one; their agent can change that note too (`bundle` and `app` alike until 2026-12-20).
// Under it, what the open bundle opens on (its `start`): the list, or one of the applets on its bar. A tap here is the
// person's choice on this device, as the bar's long-press "Open on start" is (shell/start.ts).
import BarSettings from "./BarSettings";
import { Glyph } from "../ui/Glyph";
import { useEffect, useState, type ChangeEvent } from "react";
import { bundlesIn, chooseBundle, chooseBundleIn, effective, find, readSettings, setStart, useSettings, type Pin, type Settings, MAX_PLACES } from "../shell/homeSettings";
import { chooseStart, forgetStart } from "../shell/start";
import { barNames, DEFAULT_BUNDLES, homeFace, isAppPlace, type Bundle } from "../shell/bundles";
import { homeVault, setHome } from "../shell/frameSource";
import { useVaults } from "../vault/hooks";
import type { VaultRecord } from "../vault/store";
import { useWhose } from "../vault/whose";
import { siteOf } from "../vault/site";

export default function BundleChoice() {
  const { bundle, bundles, bar, settings } = useSettings();
  const vaults = useVaults();
  const isMine = useWhose();
  // only a vault that is the person's own can be the home (vault/whose.ts)
  const mine = vaults.filter((v) => isMine(v) === "mine");
  const oneHub = new Set(mine.map((v) => v.issuer)).size <= 1;
  const home = homeVault(vaults);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // the choice shows at once, while it is written
  const [choosing, setChoosing] = useState<string | null>(null);
  const [there, setThere] = useState<string | null>(null);
  // the bundles kept in the person's other vaults here (an older install's home, say): choosing one makes its vault home
  const others = useOtherBundles(mine.filter((v) => v.key !== home?.key));
  if (!home) return null;
  // (the choice shows at once, while it is read there and saved)
  const pickThere = (v: VaultRecord, id: string) => {
    if (busy) return;
    setBusy(true); setError(""); setThere(`${v.key} ${id}`);
    chooseBundleIn(v, id).then(() => { setBusy(false); setThere(null); }, (e: unknown) => { setError(e instanceof Error ? e.message : "That couldn't be saved."); setBusy(false); setThere(null); });
  };
  // what each puts on the bar: the home's bundles with the person's pins where they have no bar of their own
  // (only pins the bar finds, and no more than it shows, as barNow draws them)
  const found = settings.bar.filter((p) => isAppPlace(p) || !!find(p)).slice(0, MAX_PLACES);
  const onBar = (b: Bundle, pins: Settings["bar"] = []) => `On the bar: ${barNames(b, pins, (p) => find(p)?.name ?? null).join(", ")}.`;
  const pick = (id: string) => {
    if (id === bundle.id || busy) return;
    setBusy(true); setError("");
    chooseBundle(id).then(() => setBusy(false), (e: unknown) => { setError(e instanceof Error ? e.message : "That couldn't be saved."); setBusy(false); });
  };
  // what it opens on: the list (Notes, for a bundle that looks like Parachute Simplified), or an applet of the person's
  // own on its bar; a home that isn't on the bar is a choice too, so it shows checked
  const starts = effective(settings, bundles).start;
  const own = (vault: string) => { const v = vaults.find((x) => x.key === vault); return !!v && isMine(v) === "mine"; };
  const firsts = [...(bar.start && !bar.pins.some((p) => p.vault === bar.start!.vault && p.noteId === bar.start!.noteId) ? [bar.start] : []), ...bar.pins].filter((p) => own(p.vault));
  const keyOf = (p: { vault: string; noteId: string } | null) => (p ? `${p.vault}/${p.noteId}` : "");
  const now = choosing ?? (starts ? (bar.start ? keyOf(bar.start) : null) : "");
  // as the bar's long-press does: the pin's own place into the record, then this device's choice (a person's tap only)
  const opensOn = (e: ChangeEvent, to: Pin | null) => {
    if (busy || !e.nativeEvent.isTrusted) return;
    setBusy(true); setError(""); setChoosing(keyOf(to));
    setStart(to?.place ?? null).then(() => {
      if (to) chooseStart(to.vault, to.noteId); else forgetStart();
    }, (e: unknown) => { setError(e instanceof Error ? e.message : "That couldn't be saved."); }).finally(() => { setBusy(false); setChoosing(null); });
  };
  // the ones the app ships first, in their order, then the person's own, by name
  const order = [...bundles].sort((a, b) => rank(a.id) - rank(b.id) || a.name.localeCompare(b.name));
  return (
    <section className="card" aria-labelledby="s-bundle">
      <h3 id="s-bundle">Your bundle</h3>
      <fieldset className="plain" disabled={busy}>
        <legend className="sr-only">Which bundle opens</legend>
        {order.map((a) => (
          <label key={a.id} className="line"><span><input type="radio" name="bundle" checked={!there && a.id === bundle.id} onChange={() => pick(a.id)} /> <span aria-hidden="true"><Glyph g={a.glyph} /></span> <b>{a.name}</b>{a.note ? <>: {a.note.replace(/\.$/, "")}.</> : "."} {onBar(a, found)}{a.live ? <span className="quiet"> · from {siteOf(a.live.hub)}</span> : null}</span></label>
        ))}
        {others.filter((o) => o.v.key !== home.key).map(({ v, b }) => (
          <label key={`${v.key} ${b.id}`} className="line"><span><input type="radio" name="bundle" checked={there === `${v.key} ${b.id}`} onChange={() => pickThere(v, b.id)} /> <span aria-hidden="true"><Glyph g={b.glyph} /></span> <b>{b.name}</b>, in {v.vault}. {onBar(b)}</span></label>
        ))}
      </fieldset>
      <p className="quiet small">The applets in your list, the bar and what opens first. Kept in {home.vault}, so your other devices show the same.{others.some((o) => o.v.key !== home.key) ? " Choosing a bundle kept in another vault makes that vault your home." : ""}</p>
      {/* someone else's bundle: its first screen is theirs, as its bar is */}
      {!bundle.live && <fieldset className="plain" disabled={busy}>
        <legend className="settings-sub">Opens on</legend>
        <label className="line"><span><input type="radio" name="opens-on" checked={now === ""} onChange={(e) => opensOn(e, null)} /> <span aria-hidden="true"><Glyph g={homeFace(bundle).glyph} /></span> <b>{homeFace(bundle).name}</b></span></label>
        {firsts.map((p) => (
          <label key={`${p.vault}/${p.noteId}`} className="line"><span><input type="radio" name="opens-on" checked={now === keyOf(p)} onChange={(e) => opensOn(e, p)} /> <span aria-hidden="true"><Glyph g={p.glyph} /></span> <b>{p.name}</b></span></label>
        ))}
      </fieldset>}
      {/* what is on the open bundle's bar: move, unpin, pin another (BarSettings.tsx) */}
      <BarSettings />
      {/* where each is, only when they are on more than one Parachute */}
      {mine.length > 1 && (
        <fieldset className="plain">
          <legend className="settings-sub">Home vault</legend>
          {mine.map((v) => (
            <label key={v.key} className="line"><span><input type="radio" name="home" checked={home.key === v.key} onChange={() => { setHome(v.key); void readSettings(); }} /> <strong>{v.vault}</strong>{oneHub ? null : <span className="quiet"> on {siteOf(v.issuer)}</span>}</span></label>
          ))}
        </fieldset>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
const rank = (id: string) => { const i = DEFAULT_BUNDLES.findIndex((r) => r.id === id); return i < 0 ? DEFAULT_BUNDLES.length : i; };

/** The person's bundle records in these vaults, read when Settings shows (a vault that can't be read offers none). */
function useOtherBundles(vaults: readonly VaultRecord[]): { v: VaultRecord; b: Bundle }[] {
  const [found, setFound] = useState<{ v: VaultRecord; b: Bundle }[]>([]);
  const keys = vaults.map((v) => v.key).join();
  useEffect(() => {
    let on = true;
    void Promise.all(vaults.map((v) => bundlesIn(v).then((bs) => bs.map((b) => ({ v, b })), () => []))).then((all) => { if (on) setFound(all.flat()); });
    return () => { on = false; };
  }, [keys]); // eslint-disable-line react-hooks/exhaustive-deps
  return found;
}
