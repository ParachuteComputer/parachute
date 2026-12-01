// Settings → Look: the theme the app shows, where it comes from, and the choices most people want to change by hand
// (the built-in look it starts from, density, light or dark, whether things move). Anything else (colours, fonts) is the theme note's, changed there by the person or their
// agent (docs/THEME.md). The first change copies the built-in theme into the home vault (copy-on-write).
//
// Every choice says what it does and shows it (T-476, Aaron 12-01: "changing Flowing to Still, theres no clear feedback
// on wahts even hapening"): a small sample of a screen drawn in the look as it is now (LookPreview), whose sheet comes
// up again at each change, so Flowing is seen to move and Still to not; one line under each group saying what the
// choice in force does; and one line saying what the last tap changed, or why this device shows no difference.
import { useEffect, useState } from "react";
import { makeThemeMine, readTheme, screenNow, setDensity, setLook, setMotion, setScheme, setScreen, useTheme } from "../theme/store";
import { COLOR_KEYS, DENSITIES, LOOK_NAMES, MOTIONS, SCHEMES, type Density, type LookName, type Motion, type Scheme } from "../theme/theme";
import { homeVault } from "../shell/frameSource";

const DENSITY_NAME: Record<Density, string> = { compact: "Compact", regular: "Regular", roomy: "Roomy" };
const SCHEME_NAME: Record<Scheme, string> = { system: "As the device", light: "Light", dark: "Dark" };
const MOTION_NAME: Record<Motion, string> = { flowing: "Flowing", still: "Still" };
const LOOK_NAME: Record<LookName, string> = { paper: "Paper", almanac: "Almanac", book: "Book", daylight: "Daylight" };
/** What each choice does, in one line: shown under its group for the one in force. */
export const LOOK_SAYS: Record<LookName, string> = {
  paper: "Warm paper under the hour's sky, with fine lines.",
  almanac: "Ink rules and type, like an old almanac.",
  book: "A printed page: no raised cards, small capitals.",
  daylight: "Black on white, nothing moving, for e-paper.",
};
export const DENSITY_SAYS: Record<Density, string> = {
  compact: "Smaller text and tighter rows: more on a screen.",
  regular: "The usual size and spacing.",
  roomy: "Larger text and more room around it.",
};
export const SCHEME_SAYS: Record<Scheme, string> = {
  system: "Light or dark, as this device is set.",
  light: "Always light.",
  dark: "Always dark.",
};
export const MOTION_SAYS: Record<Motion, string> = {
  flowing: "Sheets rise and screens ease in, briefly.",
  still: "Nothing moves: sheets and screens change at once.",
};

/** Why this device stays still whatever the theme says, if it does (theme.ts MOTION_CSS; the Daylight screen choice). */
function heldStill(): string | null {
  if (screenNow() === "daylight") return "This screen is on Daylight, which is always still.";
  if (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) return "This device is set to reduce motion, so it stays still here.";
  if (typeof matchMedia === "function" && matchMedia("(update: slow)").matches) return "This screen is slow to redraw, so it stays still here.";
  return null;
}

/** A small sample of a screen in the look as it is now: a title, two rows, a button, and a sheet that comes up again
 *  each time `beat` changes, on the theme's own times (so it rises when Flowing, and is simply there when Still). It is
 *  drawn with the theme's variables only, so every choice shows in it as it shows in the app. */
function LookPreview({ beat, onPlay }: { beat: number; onPlay: () => void }) {
  return (
    <div className="look-preview" role="group" aria-label="Preview">
      <div className="look-preview-screen" aria-hidden="true">
        <p className="look-preview-title">Kitchen</p>
        <ul className="plain">
          <li><span className="row-title">Sourdough</span><span className="row-sub">Changed today</span></li>
          <li><span className="row-title">Seed list</span><span className="row-sub">Last week</span></li>
        </ul>
        <span className="look-preview-button">Save</span>
        <div key={beat} className="look-preview-sheet" data-beat={beat}><strong>A sheet</strong><span>comes up like this</span></div>
      </div>
      <button type="button" className="quiet-button" onClick={onPlay}>Show it again</button>
    </div>
  );
}

/** The looks to choose for every device; Daylight is this screen's own choice, below. */
const STYLES = LOOK_NAMES.filter((l) => l !== "daylight");

export default function ThemeSettings() {
  const t = useTheme();
  const home = homeVault();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // read when shown, as the frame area does: what an agent changed is seen here even with the live query down
  useEffect(() => { void readTheme(); }, [home?.key]);
  // what the last tap changed, in words, and the preview's sheet coming up again to show it
  const [said, setSaid] = useState("");
  const [beat, setBeat] = useState(0);
  const act = (f: () => Promise<void>, changed = "") => async () => {
    setBusy(true); setError(null); setSaid(changed && "Saving…");
    try { await f(); setSaid(changed); setBeat((b) => b + 1); } catch (e) { setSaid(""); setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  const still = heldStill();
  const says = (line: string) => <p className="choice-says small quiet">{line}</p>;
  const palette = t.tokens.scheme === "dark" ? t.theme.dark : t.theme.colors;
  return (
    <section className="card" aria-labelledby="s-look">
      <h3 id="s-look">Look</h3>
      <p role="status" className="look-status">{t.from === "vault" ? <>Your own theme, kept in <strong>{home?.vault}</strong>. Change it there (Vault, Parachute's own), or ask your agent to.</> : "The built-in theme."}</p>
      <p className="swatches" aria-label="Colours">{COLOR_KEYS.map((k) => <span key={k} className="swatch" title={k} style={{ background: palette[k] }} />)}</p>
      <LookPreview beat={beat} onPlay={() => setBeat((b) => b + 1)} />
      {/* (not a second status: the line above is the region's) */}
      <p className="look-said small" aria-live="polite">{said}</p>
      {home && (
        <>
          <fieldset className="plain choice" disabled={busy}>
            <legend className="settings-sub">Style</legend>
            {(t.theme.look === "daylight" ? LOOK_NAMES : STYLES).map((l) => <label key={l}><input type="radio" name="look" checked={t.theme.look === l} onChange={act(() => setLook(l), `Style is ${LOOK_NAME[l]} now. ${LOOK_SAYS[l]}`)} /> {LOOK_NAME[l]}</label>)}
            {says(LOOK_SAYS[t.theme.look])}
          </fieldset>
          <fieldset className="plain choice" disabled={busy}>
            <legend className="settings-sub">Density</legend>
            {DENSITIES.map((d) => <label key={d}><input type="radio" name="density" checked={t.theme.density === d} onChange={act(() => setDensity(d), `Density is ${DENSITY_NAME[d]} now. ${DENSITY_SAYS[d]}`)} /> {DENSITY_NAME[d]}</label>)}
            {says(DENSITY_SAYS[t.theme.density])}
          </fieldset>
          <fieldset className="plain choice" disabled={busy}>
            <legend className="settings-sub">Light or dark</legend>
            {SCHEMES.map((s) => <label key={s}><input type="radio" name="scheme" checked={t.theme.scheme === s} onChange={act(() => setScheme(s), `Light or dark is ${SCHEME_NAME[s]} now. ${SCHEME_SAYS[s]}`)} /> {SCHEME_NAME[s]}</label>)}
            {says(SCHEME_SAYS[t.theme.scheme])}
          </fieldset>
          <fieldset className="plain choice" disabled={busy}>
            <legend className="settings-sub">Motion</legend>
            {MOTIONS.map((m) => <label key={m}><input type="radio" name="motion" checked={t.theme.motion === m} onChange={act(() => setMotion(m), `Motion is ${MOTION_NAME[m]} now. ${m === "flowing" && still ? still : MOTION_SAYS[m]}`)} /> {MOTION_NAME[m]}</label>)}
            {says(t.theme.motion === "flowing" && still ? `${MOTION_SAYS.flowing} ${still}` : MOTION_SAYS[t.theme.motion])}
          </fieldset>
          {t.from === "built-in" && <button type="button" className="quiet-button" disabled={busy} onClick={act(makeThemeMine)}>Make this look mine</button>}
        </>
      )}
      <fieldset className="plain choice">
        <legend className="settings-sub">This screen</legend>
        <label><input type="radio" name="screen" checked={screenNow() === "theme"} onChange={() => { setScreen("theme"); setSaid("This screen follows the theme now."); setBeat((b) => b + 1); }} /> As the theme</label>
        <label><input type="radio" name="screen" checked={screenNow() === "daylight"} onChange={() => { setScreen("daylight"); setSaid(`This screen is on Daylight now. ${LOOK_SAYS.daylight}`); setBeat((b) => b + 1); }} /> Daylight: black on white, for e-paper</label>
      </fieldset>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
