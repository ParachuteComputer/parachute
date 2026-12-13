// The applets in a vault: notes tagged `applet` whose manifest parses (manifest.ts), with what they open (opens.ts).
// A note whose manifest doesn't parse, or a second note with an id already taken, is skipped and counted, never
// half-shown. A bad `opens` makes an applet open nothing by itself, but it is still listed. Pure.
// (From the Uni app's src/interface/sealedApplet.ts, contract 2 only.)

import { plain, stripExt } from "./contract.ts";
import { parseManifest, shownGlyph, shownId, shownName, type Manifest } from "./manifest.ts";
import { APP_LEVEL, neededWhy, tooNew } from "./level.ts";
import { parseOpens, type Opens } from "./opens.ts";
import { asksVaults } from "./vaultPick.ts";
import { parseApp, type AppWord } from "./app.ts";
import type { Need, Resolved } from "./needs.ts";
import { resolveNeeds } from "./needs.ts";
import { parseEmbeds, type Embed } from "./embeds.ts";
import { originOf, parseServices, type Service } from "./services.ts";
import { isTechneOrigin, parseTechne, type Techne } from "./techne.ts";
import { parseSignals, type Signal } from "./signals.ts";
import { parseSettings, type SettingsSection } from "./settingsSection.ts";
import { parseOffline, type OfflineKeep } from "./offline.ts";
import { inParachuteSpace } from "./parachuteSource.ts";
import { copiedFromOf, type CopiedFrom } from "./mine.ts";
import { marked } from "../vault/builtins";

/** The app's own applet ids: a note may not take one. */
export const BUILT_IN_IDS = ["vault"];

export type AppletEntry = {
  manifest: Manifest;
  vault: string;
  noteId: string;
  path: string;
  opens: Opens[];
  /** What it may ask of the app beyond its vault (app.ts). */
  app: AppWord[];
  /** why `app` was refused, when it was (the applet then asks nothing of the app) */
  appError?: string;
  /** why `opens` was refused, when it was */
  opensError?: string;
  /** What its page embeds (embeds.ts): only for an applet in a vault of the person's own. */
  embeds: Embed[];
  /** The servers it may reach through the shell (services.ts, docs/design/SERVICES.md): only in a vault of the person's own. */
  services: Service[];
  /** why `services` was refused, when it was (the applet then reaches no service) */
  servicesError?: string;
  /** What counts as something for the person (signals.ts): the badge on the bar, and the notification. */
  signals: Signal[];
  /** why `signals` was refused, when it was (the applet then shows no count) */
  signalsError?: string;
  /** A section of Settings it draws (settingsSection.ts): only for an applet in a vault of the person's own. */
  settings?: SettingsSection;
  /** `pick: "one"` on its record: it reaches across vaults one vault at a time, the one the person picks (vaultPick.ts,
   *  docs/ACCESS.md proposal 5). Only for an applet that asks for a word across vaults. */
  pickOne?: true;
  /** why `settings` was refused, when it was (the applet then has no section) */
  settingsError?: string;
  /** What it may do as the person on Techne (techne.ts, docs/design/TECHNE.md): only in a vault of the person's own. */
  techne?: Techne;
  /** why `techne` was refused, when it was (the applet then reaches nothing on Techne) */
  techneError?: string;
  /** Folders kept offline on this device (`fields.offline.keep`, offline.ts). */
  offline?: OfflineKeep[];
  /** why `offline` was refused, when it was */
  offlineError?: string;
  /** Which of the note's asks this device left out (someone else's vault here, a server at one of this device's hubs, a
   *  field it couldn't read). Part of the asks' hash (approvals.ts): an approval made where its card left something out
   *  doesn't allow the applet on a device that leaves nothing out. */
  left?: string[];
  /** Written for a newer app than this one (`needs` above this build's level, or a manifest key or contract it doesn't
   *  know: level.ts). Listed by its name so its place on the bar stays, with nothing allowed: its screen says "Update
   *  Parachute to open …" and nothing of it runs. */
  newer?: true;
  /** Why it reads as newer, in a few words: the level it needs, or the manifest's key this app doesn't know. */
  newerWhy?: string;
  /** Made by Make it mine from one of Parachute's own (mine.ts): which, and the version copied. Only in a vault of the
   *  person's own; it says where the copy came from, and allows nothing. */
  copiedFrom?: CopiedFrom;
  /** A sub-applet (docs/SUB-APPLETS.md): its record sits in another applet's folder (`…/Applets/Reading/Stats` under
   *  `…/Applets/Reading`), so it is part of that one, by its path alone (no key in its manifest: an older app lists it
   *  as any other). Never on the bar or under New, listed under its parent; it opens (app.open, a link) in its own
   *  sealed frame with its own grant, as any applet. */
  parent?: { noteId: string; id: string; name: string };
};
/** An applet record left out of the list, said in it instead of dropped: its manifest can't be read (`reason` says
 *  why), or (`duplicate`) another record already uses its id, so it isn't shown. Never runnable. */
export type SkippedApplet = {
  noteId: string;
  path: string;
  name: string;
  reason: string;
  duplicate?: true;
};
export type Discovery = { entries: AppletEntry[]; skipped: number; unreadable: SkippedApplet[] };
type Row = { id?: unknown; path?: unknown; tags?: unknown; metadata?: unknown };

/** `theirs`: the vault isn't the person's own (vault/whose.ts): its applets ask nothing of the app, whatever `app` says,
 *  reach no service and no microphone. `isHub`: is an origin one of the person's Parachute hubs (never a service). */
/** An applet written for a newer app: its name and glyph (when they read as such), and nothing it asks. */
function newerEntry(r: { id: string; path: string }, raw: unknown, vault: string, why: string): AppletEntry {
  const name = shownName(raw) ?? stripExt(r.path).split("/").pop() ?? "this applet";
  const own = shownId(raw);
  const manifest: Manifest = { contract: 2, id: own && !BUILT_IN_IDS.includes(own) ? own : `newer-${r.id.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`.slice(0, 40).replace(/-+$/, ""), name, glyph: shownGlyph(raw), allow: [], search: [], screens: [{ id: "home", name }] };
  return { manifest, vault, noteId: r.id, path: r.path, opens: [], app: [], embeds: [], services: [], signals: [], newer: true, newerWhy: why };
}

/** `level`: this build's (level.ts); a test gives an older one. */
export function readApplet(r: Row, vault: string, theirs = false, isHub: (origin: string) => boolean = () => false, level = APP_LEVEL): { ok: true; entry: AppletEntry } | { ok: false; error: string } {
  if (typeof r.id !== "string" || !r.id || typeof r.path !== "string" || !r.path) return { ok: false, error: "it isn't a note" };
  // on a schema-34 vault only a parachute/applet is one: an old-shape record planted there isn't (vault/builtins.ts)
  if (!Array.isArray(r.tags) || !marked(r, "applet")) return { ok: false, error: "it isn't tagged applet" };
  const meta = plain(r.metadata) ? r.metadata : {};
  // written for a newer app: listed, never read further or run
  if (tooNew(meta.needs, level)) return { ok: true, entry: newerEntry({ id: r.id, path: r.path }, meta.applet, vault, neededWhy(meta.needs, level)) };
  const parsed = parseManifest(meta.applet);
  if (!parsed.ok && parsed.newer) return { ok: true, entry: newerEntry({ id: r.id, path: r.path }, meta.applet, vault, `its manifest: ${parsed.error}`) };
  if (!parsed.ok) return { ok: false, error: `its manifest is invalid: ${parsed.error}` };
  if (BUILT_IN_IDS.includes(parsed.manifest.id)) return { ok: false, error: `the id ${parsed.manifest.id} is the app's own` };
  if (meta.interface !== undefined && meta.interface !== null) return { ok: false, error: "a contract 2 applet has one manifest. Its note must not carry interface too" };
  const left: string[] = [];
  // as with `app`: an applet in someone else's vault gets no microphone, whatever its manifest says
  if (theirs && parsed.manifest.reach) left.push("reach");
  if (theirs && parsed.manifest.reach) { const { reach: _dropped, ...rest } = parsed.manifest; parsed.manifest = rest; }
  // as with `opens`: a bad `app` costs the applet what it asked of the app, not the applet
  const app = theirs ? { ok: false as const, error: "an applet in someone else's vault can't ask the app for anything" } : parseApp(meta.app);
  const opens = parseOpens(meta.opens, parsed.manifest);
  // as with services: someone else's applet gets no Techne, and a bad `techne` costs it Techne, not the applet
  const techne = theirs ? (meta.techne === undefined ? { ok: true as const, techne: null } : { ok: false as const, error: "an applet in someone else's vault reaches no Techne" }) : parseTechne(meta.techne, isHub);
  const t = techne.ok ? techne.techne : null;
  const parsedServices = theirs ? (meta.services === undefined ? { ok: true as const, services: [] } : { ok: false as const, error: "an applet in someone else's vault reaches no service" }) : parseServices(meta.services, isHub);
  // Techne is not a service (docs/design/TECHNE.md): its AppView as a plain signed server would sign every call, past
  // the capabilities. Refused whole, as a hub is
  const atTechne = parsedServices.ok ? parsedServices.services.find((s) => isTechneOrigin(originOf(s), t)) : undefined;
  const services = atTechne ? { ok: false as const, error: `${atTechne.id}: that address is Techne, which an applet reaches only through techne` } : parsedServices;
  // as with `opens`: a bad `signals` costs the applet its counts, not the applet
  const signals = parseSignals(meta.signals, parsed.manifest, services.ok ? services.services : [], theirs, isHub);
  // as with `opens`: a bad `settings` costs the applet its section, not the applet; someone else's applet has none
  const settings = theirs ? { ok: true as const, value: null } : parseSettings(meta.settings, parsed.manifest);
  // as with `opens`: a bad `offline` costs the applet its automatic offline keep, not the applet
  const offline = parseOffline(meta.offline, parsed.manifest);
  if (meta.app !== undefined && !app.ok) left.push("app");
  if (!services.ok) left.push("services");
  if (!signals.ok) left.push("signals");
  if (meta.techne !== undefined && !techne.ok) left.push("techne");
  return { ok: true, entry: { manifest: parsed.manifest, vault, noteId: r.id, path: r.path, opens: opens.ok ? opens.opens : [], app: app.ok ? app.app : [], embeds: theirs ? [] : parseEmbeds(meta.embeds), services: services.ok ? services.services : [],
    signals: signals.ok ? signals.value : [], ...(left.length ? { left } : {}), ...(meta.pick === "one" && app.ok && asksVaults(app.app) ? { pickOne: true as const } : {}), ...(settings.ok && settings.value ? { settings: settings.value } : {}), ...(settings.ok ? {} : { settingsError: settings.error }),
    ...(t ? { techne: t } : {}), ...(techne.ok ? {} : { techneError: techne.error }),
    ...(offline.ok && offline.offline.length ? { offline: offline.offline } : {}), ...(offline.ok ? {} : { offlineError: offline.error }),
    ...(!theirs && copiedFromOf(meta.copied_from) ? { copiedFrom: copiedFromOf(meta.copied_from)! } : {}),
    ...(app.ok ? {} : { appError: app.error }), ...(opens.ok ? {} : { opensError: opens.error }), ...(services.ok ? {} : { servicesError: services.error }), ...(signals.ok ? {} : { signalsError: signals.error }) } };
}

export function discoverApplets(rows: readonly Row[], vault: string, theirs = false, isHub: (origin: string) => boolean = () => false, level = APP_LEVEL): Discovery {
  const entries: AppletEntry[] = [];
  const unreadable: SkippedApplet[] = [];
  const ids = new Set<string>();
  let skipped = 0;
  const sorted = [...rows].sort((a, b) => String(a.path ?? "").localeCompare(String(b.path ?? "")));
  for (const r of sorted) {
    // an id in Parachute's own space is never a vault's (a hub's ids are ULIDs): those load from the Parachute source
    if (inParachuteSpace(typeof r.id === "string" ? r.id : null)) { skipped++; continue; }
    const a = readApplet(r, vault, theirs, isHub, level);
    if (!a.ok) {
      skipped++;
      if (typeof r.id === "string" && r.id && typeof r.path === "string" && r.path && marked(r, "applet")) {
        const meta = plain(r.metadata) ? r.metadata : {};
        const name = shownName(meta.applet) ?? stripExt(r.path).split("/").pop() ?? r.path;
        unreadable.push({ noteId: r.id, path: r.path, name, reason: a.error });
      }
      continue;
    }
    if (ids.has(a.entry.manifest.id)) {
      skipped++;
      unreadable.push({ noteId: a.entry.noteId, path: a.entry.path, name: a.entry.manifest.name, reason: `another applet already uses the id ${a.entry.manifest.id}`, duplicate: true });
      continue;
    }
    ids.add(a.entry.manifest.id);
    entries.push(a.entry);
  }
  return { entries: withParents(entries), skipped, unreadable };
}

/** The folders an applet's sub-applets sit in: its own (`…/Applets/Reading/` for `…/Applets/Reading`), and, when it is
 *  a folder's main record (`…/Applets/Reading/Reading` or `…/Applets/Reading/index`), that folder. Only an applet in an
 *  `Applets/` folder has any: a record elsewhere (`Notes`, at the vault's top) never takes in others. Lowercase, as the
 *  hub matches folders whatever their case. */
export function subFolders(path: string): string[] {
  const parts = stripExt(path).split("/");
  const at = parts.map((x) => x.toLowerCase()).lastIndexOf("applets");
  if (at < 0 || at === parts.length - 1) return [];
  const out = [`${parts.join("/")}/`];
  const last = parts[parts.length - 1].toLowerCase();
  if (parts.length - 1 === at + 2 && (last === "index" || last === parts[at + 1].toLowerCase())) out.push(`${parts.slice(0, at + 2).join("/")}/`);
  return out.map((f) => f.toLowerCase());
}

/** Each applet whose record sits in another's folder (subFolders), marked with that one: the nearest, when folders nest. */
export function withParents<E extends Pick<AppletEntry, "noteId" | "path" | "manifest" | "parent">>(entries: E[]): E[] {
  const folders = entries.flatMap((e) => subFolders(e.path).map((f) => ({ f, e })));
  const parentOf = new Map<string, E>();
  for (const e of entries) {
    const p = stripExt(e.path).toLowerCase();
    const best = folders.filter((x) => x.e.noteId !== e.noteId && p.startsWith(x.f)).sort((a, b) => b.f.length - a.f.length)[0];
    if (best) parentOf.set(e.noteId, best.e);
  }
  // two main records of one folder (`Reading/Reading` and `Reading/index`) would each be the other's: the first by path
  // stays at the top
  for (const e of entries) {
    const seen = [e];
    for (let up = parentOf.get(e.noteId); up && !seen.includes(up); up = parentOf.get(up.noteId)) seen.push(up);
    const up = parentOf.get(seen[seen.length - 1].noteId);
    if (up && seen.includes(up)) parentOf.delete(seen.slice(seen.indexOf(up)).sort((a, b) => a.path.localeCompare(b.path))[0].noteId);
  }
  return entries.map((e) => { const p = parentOf.get(e.noteId); return p ? { ...e, parent: { noteId: p.noteId, id: p.manifest.id, name: p.manifest.name } } : e; });
}

const VERB_CAP = { read: "vault.read", create: "vault.create", update: "vault.update" } as const;

/** What the frame may ask for: one need per folder and verb. */
export function needsOf(m: Manifest): Need[] {
  return m.allow.flatMap((r) => r.verbs.map((v) => ({ cap: VERB_CAP[v], scope: r.path })));
}
export const resolvedOf = (m: Manifest): Resolved => resolveNeeds(needsOf(m));

/** The folder an applet's note lives in ("Applets/" for `Applets/Recipes`), or null at the vault's top. */
export const ownFolder = (notePath: string): string | null => { const p = stripExt(notePath); const i = p.lastIndexOf("/"); return i > 0 ? p.slice(0, i + 1) : null; };
