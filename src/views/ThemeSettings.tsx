// Settings → Look: six semantic dials (Look, Appearance, Accent, Corners, Density, Daylight) plus Motion,
// paired with a live preview built from real kit parts and live WCAG AA contrast verification.
// Changes sync to `Parachute/Theme` in the main vault (copy-on-write on first change), so the dials need one; Daylight
// is this screen's own choice and works without a vault.
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Search } from "../kit/screen";
import { Card, Choice, List, Said } from "../kit/parts";
import { Tag } from "../kit/parts-figures";
import {
  makeThemeMine,
  readTheme,
  screenNow,
  setAccent,
  setCorners,
  setDaylight,
  setDensity,
  setLook,
  setMotion,
  setScheme,
  setScreen,
  personalThemeNow,
  useTheme,
} from "../theme/store";
import {
  ACCENT_PRESETS,
  ACCENT_PRESET_KEYS,
  auditContrast,
  type AccentPresetKey,
  type Corners,
  type Density,
  type LookName,
  type Motion,
  type Scheme,
  type Theme,
} from "../theme/theme";
import { homeVault } from "../shell/frameSource";

const LOOK_NAME: Record<LookName, string> = { paper: "Paper", ink: "Ink" };
export const LOOK_SAYS: Record<LookName, string> = {
  paper: "Warm paper surfaces with earthy ink contrast.",
  ink: "Crisp stone surfaces with neutral ink.",
};
const SCHEME_NAME: Record<Scheme, string> = { system: "As the device", light: "Light", dark: "Dark" };
export const SCHEME_SAYS: Record<Scheme, string> = {
  system: "Light or dark, as this device is set.",
  light: "Always light.",
  dark: "Always dark.",
};
const CORNERS_NAME: Record<Corners, string> = { sharp: "Sharp", soft: "Soft", round: "Round" };
export const CORNERS_SAYS: Record<Corners, string> = {
  sharp: "Crisp 4px corners across buttons and fields.",
  soft: "Balanced 10px corners across buttons and inputs.",
  round: "Pill buttons with softer 18px cards.",
};
const DENSITY_NAME: Record<Density, string> = { compact: "Compact", regular: "Regular", roomy: "Roomy" };
export const DENSITY_SAYS: Record<Density, string> = {
  compact: "Smaller text and tighter rows: more on a screen.",
  regular: "The usual size and spacing.",
  roomy: "Larger text and more room around it.",
};
const MOTION_NAME: Record<Motion, string> = { flowing: "Flowing", still: "Still" };
export const MOTION_SAYS: Record<Motion, string> = {
  flowing: "Sheets rise and screens ease in, briefly.",
  still: "Nothing moves: sheets and screens change at once.",
};

const DAYLIGHT_HOLDS = "This screen is on Daylight, so it doesn't show here.";

function heldStill(daylightActive: boolean): string | null {
  if (daylightActive) return "This screen is on Daylight, which is always still.";
  if (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) {
    return "This device is set to reduce motion, so it stays still here.";
  }
  if (typeof matchMedia === "function" && matchMedia("(update: slow)").matches) {
    return "This screen is slow to redraw, so it stays still here.";
  }
  return null;
}

export default function ThemeSettings() {
  const t = useTheme();
  // the controls change the person's own theme (Parachute/Theme); an active bundle's theme only layers over it
  const mine = t.personal;
  const home = homeVault();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<{ line: string; of: string } | null>(null);
  const [previewSearch, setPreviewSearch] = useState("");
  const [previewTab, setPreviewTab] = useState<"all" | "active" | "saved">("all");
  // the custom colour while the picker is open: shown at once, written to the vault once, when the person settles on it
  const [picking, setPicking] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const commitPick = useRef<(hex: string) => void>(() => {});
  useEffect(() => {
    const el = picker.current;
    if (!el) return;
    // the native `change` (the picker closed on a colour), not React's onChange, which fires on every drag step
    const done = () => commitPick.current(el.value);
    el.addEventListener("change", done);
    return () => el.removeEventListener("change", done);
  }, [home?.key]);

  useEffect(() => { void readTheme(); }, [home?.key]);

  const daylight = t.tokens.daylight === "true";
  const still = heldStill(daylight);
  const choices = `${mine.theme.look} ${mine.theme.scheme} ${mine.theme.accent} ${mine.theme.corners} ${mine.theme.density} ${mine.theme.motion} ${mine.theme.daylight} ${mine.from} ${screenNow()}`;

  const say = (line: string) => {
    const now = personalThemeNow();
    setSaid({
      line,
      of: `${now.theme.look} ${now.theme.scheme} ${now.theme.accent} ${now.theme.corners} ${now.theme.density} ${now.theme.motion} ${now.theme.daylight} ${now.from} ${screenNow()}`,
    });
  };

  const act = (f: () => Promise<void>, changed: string, holds: (now: Theme) => boolean = () => true) => async () => {
    setBusy(true);
    setError(null);
    setSaid(null);
    try {
      await f();
      if (holds(personalThemeNow().theme)) say(changed);
      else setError("Saved, but this device couldn't read it back yet. It shows when it has.");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const here = (line: string) => (daylight ? `${line} ${DAYLIGHT_HOLDS}` : line);
  commitPick.current = (hex) => { void act(() => setAccent(hex), here(`Accent is ${hex.toUpperCase()} now.`), (n) => n.accent === hex.toLowerCase() || ACCENT_PRESETS[n.accent as AccentPresetKey]?.hex === hex.toLowerCase())().finally(() => setPicking(null)); };

  const contrastChecks = useMemo(() => auditContrast(t.derived), [t.derived]);
  const failingChecks = contrastChecks.filter((c) => !c.pass).length;
  const minTextRatio = useMemo(
    () => Math.min(...contrastChecks.filter((c) => c.kind === "text").map((c) => c.ratio)),
    [contrastChecks],
  );
  const minControlRatio = useMemo(
    () => Math.min(...contrastChecks.filter((c) => c.kind === "control").map((c) => c.ratio)),
    [contrastChecks],
  );

  const toggleDaylight = async () => {
    setError(null);
    setSaid(null);
    if (daylight) {
      setScreen("theme");
      // A theme note that asks for Daylight (an older `daylight` look, migrated) holds every device on it: turning it off
      // here clears it there too, or the switch would do nothing.
      if (mine.theme.daylight) {
        setBusy(true);
        try {
          await setDaylight(false);
          say("Daylight is off, here and on your other devices.");
        } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
        return;
      }
      say("This screen follows the theme now.");
    } else {
      setScreen("daylight");
      say("This screen is on Daylight now: black on white, heavier rules, and nothing moves.");
    }
  };

  const accentLabel = t.derived.input.accentPreset
    ? ACCENT_PRESETS[t.derived.input.accentPreset].label
    : t.derived.input.accentHex.toUpperCase();

  return (
    <section className="card" aria-labelledby="s-look">
      <div className="look-head">
        <div>
          <h3 id="s-look" className="sr-only">Look</h3>
          <p role="status" className="look-status">
            {t.from === "bundle"
              ? <>Styled by your active setup <strong>{t.bundleName}</strong>. Your own theme in <strong>{home?.vault ?? "your main vault"}</strong> applies to setups without a theme.</>
              : t.from === "vault"
                ? <>Your own theme, kept in <strong>{home?.vault}</strong>. Change it here or in your vault.</>
                : "The built-in theme."}
          </p>
        </div>
      </div>

      <div className="look-grid">
        <div className="look-dials">
          {/* the theme lives in the main vault: without one, only this screen's own Daylight can change */}
          {home && (<>
          <Choice<LookName>
            label="Look"
            disabled={busy}
            value={mine.theme.look}
            onChange={(l) => { void act(() => setLook(l), here(`Look is ${LOOK_NAME[l]} now. ${LOOK_SAYS[l]}`), (n) => n.look === l)(); }}
            options={[
              { value: "paper", label: "Paper", says: here(LOOK_SAYS.paper) },
              { value: "ink", label: "Ink", says: here(LOOK_SAYS.ink) },
            ]}
          />

          <Choice<Scheme>
            label="Appearance"
            disabled={busy}
            value={mine.theme.scheme}
            onChange={(s) => { void act(() => setScheme(s), here(`Appearance is ${SCHEME_NAME[s]} now. ${SCHEME_SAYS[s]}`), (n) => n.scheme === s)(); }}
            options={[
              { value: "system", label: "System", says: here(SCHEME_SAYS.system) },
              { value: "light", label: "Light", says: here(SCHEME_SAYS.light) },
              { value: "dark", label: "Dark", says: here(SCHEME_SAYS.dark) },
            ]}
          />

          <div className="look-accent-group">
            <div className="look-accent-head">
              <span className="pa-choice-label">Accent</span>
              <span className="look-accent-readout">{accentLabel}</span>
            </div>
            <div className="look-accents" role="group" aria-label="Accent">
              {ACCENT_PRESET_KEYS.map((key: AccentPresetKey) => {
                const preset = ACCENT_PRESETS[key];
                const selected = t.derived.input.accentPreset === key;
                return (
                  <button
                    key={key}
                    type="button"
                    disabled={busy}
                    className={`look-swatch${selected ? " look-swatch-active" : ""}`}
                    aria-label={preset.label}
                    aria-pressed={selected}
                    title={`${preset.label} — ${preset.note}`}
                    onClick={act(() => setAccent(key), here(`Accent is ${preset.label} now.`), (n) => n.accent === key)}
                  >
                    <span className="look-swatch-dot" style={{ background: preset.hex }} />
                  </button>
                );
              })}
              <label className="look-color-picker" title="Pick a custom accent color">
                <input
                  ref={picker}
                  type="color"
                  disabled={busy}
                  value={picking ?? t.derived.input.accentHex}
                  aria-label="Custom accent color"
                  onChange={(e) => setPicking(e.target.value)}
                />
                <span>Custom</span>
              </label>
            </div>
          </div>

          <Choice<Corners>
            label="Corners"
            disabled={busy}
            value={mine.theme.corners}
            onChange={(c) => { void act(() => setCorners(c), `Corners are ${CORNERS_NAME[c]} now. ${CORNERS_SAYS[c]}`, (n) => n.corners === c)(); }}
            options={[
              { value: "sharp", label: "Sharp", says: CORNERS_SAYS.sharp },
              { value: "soft", label: "Soft", says: CORNERS_SAYS.soft },
              { value: "round", label: "Round", says: CORNERS_SAYS.round },
            ]}
          />

          <Choice<Density>
            label="Density"
            disabled={busy}
            value={mine.theme.density}
            onChange={(d) => { void act(() => setDensity(d), `Density is ${DENSITY_NAME[d]} now. ${DENSITY_SAYS[d]}`, (n) => n.density === d)(); }}
            options={[
              { value: "compact", label: "Compact", says: DENSITY_SAYS.compact },
              { value: "regular", label: "Regular", says: DENSITY_SAYS.regular },
              { value: "roomy", label: "Roomy", says: DENSITY_SAYS.roomy },
            ]}
          />

          <Choice<Motion>
            label="Motion"
            disabled={busy}
            value={mine.theme.motion}
            onChange={(m) => {
              void act(
                () => setMotion(m),
                `Motion is ${MOTION_NAME[m]} now. ${m === "flowing" && still ? still : MOTION_SAYS[m]}`,
                (n) => n.motion === m,
              )();
            }}
            options={[
              { value: "flowing", label: "Flowing", says: still ? `${MOTION_SAYS.flowing} ${still}` : MOTION_SAYS.flowing },
              { value: "still", label: "Still", says: MOTION_SAYS.still },
            ]}
          />

          </>)}

          <div className="look-daylight">
            <div>
              <span className="look-daylight-title" id="s-daylight-label">Daylight</span>
              <p className="look-daylight-says">Black on white, heavier rules and nothing moving, for an e-paper screen. This screen only.</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-labelledby="s-daylight-label"
              aria-checked={daylight}
              disabled={busy}
              className={`look-switch${daylight ? " look-switch-on" : ""}`}
              onClick={() => { void toggleDaylight(); }}
            >
              <span className="look-switch-knob" />
            </button>
          </div>

          <Said>{said && said.of === choices ? said.line : ""}</Said>

          {home && mine.from === "built-in" && (
            <div className="look-mine-row">
              <Button kind="plain" small disabled={busy} onClick={act(makeThemeMine, `This look is yours now, kept in ${home.vault}.`)}>
                Make this look mine
              </Button>
            </div>
          )}
          {error && <p className="error" role="alert">{error}</p>}
        </div>

        {/* Live preview built from real kit parts — no fake CSS preview boxes */}
        <div className="look-live" role="group" aria-label="Live preview">
          <div className="look-live-head">
            <span className="pa-choice-label">Live preview</span>
          </div>

          <Card>
            <Search
              label="Preview search"
              placeholder="Search notes"
              value={previewSearch}
              onChange={setPreviewSearch}
              onSearch={setPreviewSearch}
            />
            <Choice<"all" | "active" | "saved">
              label="Filter"
              value={previewTab}
              onChange={setPreviewTab}
              options={[
                { value: "all", label: "All" },
                { value: "active", label: "Active" },
                { value: "saved", label: "Saved" },
              ]}
            />
            <List
              label="Preview items"
              hideLabel
              rows={[
                { key: "sourdough", glyph: "¶", title: "Sourdough notes", meta: "Changed today · Kitchen", aside: "9:42", onPress: () => say("Opened preview row.") },
                { key: "seeds", glyph: "❦", title: "Spring seed list", meta: "Last week · Garden", aside: "4 min", onPress: () => say("Opened preview row.") },
              ]}
            />
            <div className="look-live-actions">
              <Button kind="primary" onClick={() => say("Primary button tapped.")}>Save</Button>
              <Button kind="plain" onClick={() => say("Secondary button tapped.")}>Preview</Button>
              <Button kind="quiet" onClick={() => say("Quiet action tapped.")}>Reset</Button>
              <Tag>Note</Tag>
              <Tag wants>Needs review</Tag>
            </div>
          </Card>

          <details className="look-a11y">
            <summary>Accessibility details</summary>
            <div className="look-a11y-body">
              <div className="look-a11y-row">
                <span className="look-aa-badge" title={`Live WCAG AA verification across all ${contrastChecks.length} color pairs`}>
                  {failingChecks ? `${failingChecks} below AA` : "AA"} · {minTextRatio.toFixed(1)}:1
                </span>
                <span className="look-live-ratios">
                  Text ≥ {minTextRatio.toFixed(1)}:1 · Controls ≥ {minControlRatio.toFixed(1)}:1
                </span>
              </div>
              <div className="look-ladder" aria-label="Surface ladder">
                <div className="look-ladder-chip" style={{ background: "var(--ground)" }}><span>ground</span></div>
                <div className="look-ladder-chip" style={{ background: "var(--surface)" }}><span>surface</span></div>
                <div className="look-ladder-chip" style={{ background: "var(--fill)" }}><span>fill</span></div>
                <div className="look-ladder-chip" style={{ background: "var(--accent-fill)", color: "var(--accent-text)" }}><span>wash</span></div>
                <div className="look-ladder-chip look-ladder-chip-solid" style={{ background: "var(--accent-solid)", color: "var(--on-accent)" }}>
                  <span>accent</span>
                </div>
              </div>
            </div>
          </details>
        </div>
      </div>
    </section>
  );
}
