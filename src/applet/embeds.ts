// A page's embeds (docs/design/EMBED.md): `fields.embeds` on an applet in a vault of the person's own. Each names a
// component or an applet (in the host's vault) or a pointer to one (in the home vault), and the props the page hands it. Each runs in
// its own sealed frame, made and spoken to only by the shell, under the page's own content; each has its own grant,
// per place. Pure.
//
//   embeds:
//     - name: events                                         # a word for it on this page
//       record: Parachute/From/techne.example/techne/component-events
//       props: { days: 7 }

import { hasHidden, hasOnly, plain } from "./contract.ts";
import { canonical as canonicalJson } from "./grant.ts";
import { sha256Hex } from "./needs.ts";
import type { Rule } from "./manifest.ts";
import type { AppWord } from "./app.ts";
import { ACCENT_PRESET_KEYS, COLOR_KEYS, CORNERS, DEFAULT_ACCENT, DEFAULT_LOOK, DEFAULT_THEME, DENSITIES, FONT_KEYS, HOURS, LOOK_NAMES, MATERIAL_KEYS, tokensOf, type Corners, type Density, type Hour, type LookName, type Palette } from "../theme/theme.ts";

/** The built-in values of the material tokens (theme.ts MATERIAL_KEYS), light or dark alike. */
const BUILT_IN_MATERIALS: Record<string, string> = (() => {
  const t = tokensOf(DEFAULT_THEME, false);
  return Object.fromEntries(MATERIAL_KEYS.map((k) => [k, t[k]]));
})();

export type Embed = { name: string; record: string; props: Record<string, unknown> };
export const MAX_EMBEDS = 8;
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** `fields.embeds` as a list: at most 8, each name once (a later one with a taken name is dropped), anything that
 *  isn't an embed dropped. Absent is none. */
export function parseEmbeds(raw: unknown): Embed[] {
  if (!Array.isArray(raw)) return [];
  const out: Embed[] = [];
  for (const e of raw.slice(0, 50)) {
    if (out.length >= MAX_EMBEDS) break;
    if (!plain(e) || !hasOnly(e, ["name", "record", "props"])) continue;
    if (typeof e.name !== "string" || e.name.length > 40 || !NAME.test(e.name) || out.some((x) => x.name === e.name)) continue;
    if (typeof e.record !== "string" || !e.record || e.record.length > 300 || hasHidden(e.record) || /[\u0000-\u001f]/.test(e.record)) continue;
    out.push({ name: e.name, record: e.record, props: plain(e.props) ? e.props : {} });
  }
  return out;
}

/** What an embed's grant is stored under: the place on the page (the host's vault and note, the embed's name) and the
 *  vault its component comes from (this device's key for it), so signing out of either ends it. It starts with a
 *  character no vault's key can, so no applet's grant (grants.ts `subjectOf`) can share it. */
export const embedSubject = (hostVault: string, hostNote: string, name: string, from: string) => `\u0001embed\u0000${hostVault}\u0000${hostNote}\u0000${name}\u0000${from}`;
export const isEmbedSubject = (s: string) => s.startsWith("\u0001embed\u0000");
/** The parts of an embed's subject. */
export function embedSubjectParts(s: string): { hostVault: string; hostNote: string; name: string; from: string } | null {
  if (!isEmbedSubject(s)) return null;
  const [hostVault, hostNote, name, from] = s.slice("\u0001embed\u0000".length).split("\u0000");
  return hostVault && hostNote && name && from ? { hostVault, hostNote, name, from } : null;
}
/** Does this grant belong to that vault (an applet's in it, or an embed's on a page in it or of a component from it)? */
export const grantInVault = (subject: string, vaultSubjectPrefix: string, key: string) => {
  const e = embedSubjectParts(subject);
  return e ? e.hostVault === key || e.from === key : subject.startsWith(vaultSubjectPrefix);
};

/** What an embed's frame may ask of the app (app.ts, modules/app.ts): to go to a note or an applet at a tap (`open`), and
 *  for an applet that asks for it, a web link (`links`). A component asks for `open` by being embedded; an applet only
 *  for what its record asks. Nothing more crosses into a page's embed. */
export const EMBED_APP_WORDS = ["open", "links"] as const satisfies readonly AppWord[];
export const COMPONENT_APP: AppWord[] = ["open"];
export const embedAppOf = (asked: readonly AppWord[]): AppWord[] => EMBED_APP_WORDS.filter((w) => asked.includes(w));

/** The grant's key for an embed: what it is (hub, vault, record; an applet says so), its rules, what it may ask of the
 *  app, and the props the page hands it. A change to any asks again. */
export const embedKey = (what: { hub: string; vault: string; record: string; allow: Rule[]; props: Record<string, unknown>; app?: readonly AppWord[]; applet?: boolean }) =>
  sha256Hex(canonicalJson({ v: 1, kind: "embed", hub: what.hub, vault: what.vault, record: what.record, allow: what.allow.map((r) => ({ path: r.path, verbs: [...r.verbs].sort() })), props: what.props,
    ...(what.app?.length ? { app: [...what.app].sort() } : {}), ...(what.applet ? { what: "applet" } : {}) }));

/** The look an embed gets: derived from the host's look/scheme/accent/corners/density/daylight with colours sanitized to
 *  #rrggbb and always the app's own fonts. The theme record is free text an agent can write, so only safe derived values
 *  cross (docs/design/EMBED.md). A theme's materials don't cross either: an embed sits in someone's page in the
 *  built-in corners, borders, shadows, type scale and times, with no ground image or texture (its body is see-through
 *  to the page around it). */
export function embedTokens(t: Record<string, string>, accentSeed?: string): Record<string, string> {
  const rawLook = typeof t.look === "string" ? t.look.trim().toLowerCase() : "";
  const look: LookName = (LOOK_NAMES as readonly string[]).includes(rawLook) ? (rawLook as LookName) : DEFAULT_LOOK;
  const daylight = t.daylight === "true" || rawLook === "daylight";
  const dark = t.scheme === "dark";
  const density: Density = typeof t.density === "string" && (DENSITIES as readonly string[]).includes(t.density) ? (t.density as Density) : "regular";
  const corners: Corners = typeof t.corners === "string" && (CORNERS as readonly string[]).includes(t.corners) ? (t.corners as Corners) : "soft";
  const hour: Hour = typeof t.hour === "string" && (HOURS as readonly string[]).includes(t.hour) ? (t.hour as Hour) : "midday";

  const hex6 = (raw: unknown): string | null => {
    const v = typeof raw === "string" ? raw.trim() : "";
    if (/^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase();
    if (/^#[0-9a-f]{3}$/i.test(v)) return `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}`.toLowerCase();
    if (/^#[0-9a-f]{8}$/i.test(v)) return v.slice(0, 7).toLowerCase();
    return null;
  };

  // the theme's own accent setting (a preset's name or a hex), not the host's derived accent: derived again from the
  // derived text colour, the primary button's fill and ink would not match the app's around the embed
  const seed = typeof accentSeed === "string" ? accentSeed.trim().toLowerCase() : "";
  const accent = (ACCENT_PRESET_KEYS as readonly string[]).includes(seed) ? seed : hex6(seed) ?? hex6(t.accent) ?? DEFAULT_ACCENT;
  const overrides: Partial<Palette> = {};
  if (!daylight) {
    for (const k of COLOR_KEYS) {
      const clean = hex6(t[k]);
      if (clean) overrides[k] = clean;
    }
  }

  const derived = tokensOf({
    look,
    scheme: dark ? "dark" : "light",
    accent,
    corners,
    density,
    motion: daylight || t.motion === "still" ? "still" : "flowing",
    daylight,
    fonts: { ...DEFAULT_THEME.fonts },
    ...(Object.keys(overrides).length ? (dark ? { dark: overrides } : { colors: overrides }) : {}),
  }, dark, hour);

  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(derived)) {
    if (typeof v === "string") out[k] = v;
    else if (typeof v === "boolean") out[k] = v ? "true" : "false";
  }
  for (const k of FONT_KEYS) out[k] = DEFAULT_THEME.fonts[k];
  // (made with no materials, so each of those tokens is already the built-in one; said again, so no later change to
  // the call above can let a host's material through)
  for (const [k, v] of Object.entries(BUILT_IN_MATERIALS)) out[k] = v;
  return out;
}
