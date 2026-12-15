// An applet's settings (docs/WRITE-AN-APPLET.md "Its settings", T-568 / T-625): the choices a person makes for how an
// applet works live in a record of their own, `Parachute/Settings/<Name>` (with legacy `Settings/<Name>` read and
// updated as fallback for existing 0.9.0 vaults). Its fields hold the choices; its body says in plain words what they
// mean, for the person reading their vault and for their AI. Never in the applet's own record (a change there changes
// its code's fingerprint, asks to be allowed again, and an update would write over the choices), and never in what the
// app keeps on one device (`useSaved`): settings follow the person to every device.
//
//   const s = settings("Capture", { folder: "Inbox/" }, { explain: (v) => `Captures land in ${v.folder}.` });
//   const { values } = await s.read();   // the defaults until it is saved once; nothing is written by reading
//   await s.save({ folder: "Ideas/" });  // the record made, or changed (naming the version read: if_updated_at)
//   const [values, save, state] = useSettings("Capture", DEFAULTS, { explain });
//
// The applet asks for that record like any other: `{ path: "Parachute/Settings/Capture", verbs: [read, create, update] }`
// in its `access` (one record, not a folder). An applet working through `vaults` passes `store: settings.vaults(key)`;
// any `{ get, create, update }` does.
import { useCallback, useEffect, useRef, useState } from "react";

/** A settings record as a store gives it back. */
export type SettingsRecord = { id: string; path?: string; updatedAt?: string | null; fields?: Record<string, unknown> | null; body?: string | null };
/** Where the record is kept: read by its path (null when it isn't there), made, changed. */
export type SettingsStore = {
  get(path: string): Promise<SettingsRecord | null>;
  create(rec: { path: string; body: string; fields: Record<string, unknown> }): Promise<SettingsRecord>;
  update(id: string, change: { if_updated_at?: string; body: string; fields: Record<string, unknown> }): Promise<SettingsRecord>;
  /** Keeps the record only at legacy `Settings/<name>` (settings.vaults: `vaults` keeps no Parachute/Settings/<Name>). */
  legacyOnly?: boolean;
};
export type SettingsOptions<T> = {
  /** What the choices mean, in plain words: the record's body under its heading. */
  explain?: (values: T) => string;
  /** The applet's name as the body says it (the record's name by default). */
  title?: string;
  /** Where the record is kept: the applet's own vault through `vault` by default. */
  store?: SettingsStore;
  /** useSettings only (T-734): what the record is written with the first time the applet runs and has none, so the person
   *  and their AI can see its choices in their vault from the start: the defaults, unless this says the choices it
   *  really starts with (Capture's four starter modes, not its empty list). Written only in a vault of the person's own
   *  this device may change (`vault.mayKeepSettings`), never asking anyone; `false`: never written until a save. */
  initialSave?: T | (() => T) | false;
};
export type Settings<T> = {
  /** Where a new record goes, `Parachute/Settings/<name>`; one already kept at legacy `Settings/<name>` stays there,
   *  and through `settings.vaults` the record is always `Settings/<name>`. */
  path: string;
  /** The choices: the record's where it has one of the right kind, else the default. `saved`: the record is there. */
  read(): Promise<{ values: T; saved: boolean }>;
  /** Keeps these choices in the record (made the first time). Resolves what was kept. */
  save(values: T): Promise<T>;
  /** (Internal, for useSettings `initialSave`.) The first write, at `Parachute/Settings/<name>` only, and only where
   *  there is none yet: null when one was there, or it couldn't be written (an applet granted only the legacy path). */
  first?(values: T): Promise<T | null>;
  /** The body the record is given for these choices. */
  body(values: T): string;
};

type VaultLike = {
  mayKeepSettings?(): Promise<boolean>;
  getRecord(ref: string): Promise<SettingsRecord | null>;
  createRecord(rec: { path: string; body: string; fields: Record<string, unknown> }): Promise<SettingsRecord>;
  updateRecord(id: string, change: { if_updated_at?: string; body: string; fields: Record<string, unknown> }): Promise<SettingsRecord>;
};
type VaultsLike = {
  query(key: string, q: { path?: string; limit?: number; offset?: number }): Promise<{ records: (SettingsRecord & { path: string })[]; more?: boolean }>;
  get(key: string, id: string): Promise<SettingsRecord>;
  create(key: string, rec: { path: string; body: string; fields: Record<string, unknown> }): Promise<SettingsRecord>;
  update(key: string, id: string, change: { if_updated_at?: string; body: string; fields: Record<string, unknown> }): Promise<SettingsRecord>;
};
const kit = () => (globalThis as unknown as { parachute?: { vault?: VaultLike; vaults?: VaultsLike; onFresh?(cb: () => void): () => void } }).parachute;

/** The applet's own vault, through `vault` (its card names the record). */
const vaultStore: SettingsStore = {
  get: (path) => { const v = kit()?.vault; if (!v) throw new Error("no vault here"); return v.getRecord(path); },
  create: (rec) => { const v = kit()?.vault; if (!v) throw new Error("no vault here"); return v.createRecord(rec); },
  update: (id, change) => { const v = kit()?.vault; if (!v) throw new Error("no vault here"); return v.updateRecord(id, change); },
};

/** A vault reached through `vaults` (an applet held to the vault the person picked): its key. */
function vaultsStore(key: string): SettingsStore {
  const vs = () => { const v = kit()?.vaults; if (!v) throw new Error("this app has no vaults here"); return v; };
  /** `vaults` doesn't know which applet calls, so it keeps no applet's Parachute/Settings/<Name> (tiers.ts canVaultsWrite):
   *  through it the record is the legacy `Settings/<name>`, and the new place is refused here, before any call. */
  const canonical = (path: string) => path.startsWith("Parachute/Settings/");
  const notHere = () => Object.assign(new Error("out_of_scope: vaults keeps settings at Settings/<name>"), { code: "out_of_scope" });
  return {
    legacyOnly: true,
    // the Settings/ folder read a page at a time (a query names a folder, never one record) until the record of that
    // path is found; a list has no body, so that one is then read whole
    get: async (path) => {
      if (canonical(path)) return null;
      const folder = path.slice(0, path.lastIndexOf("/") + 1);
      for (let offset = 0, pages = 0; pages < 10; pages++, offset += 200) {
        const { records, more } = await vs().query(key, { path: folder, limit: 200, offset });
        const hit = records.find((r) => r.path === path);
        if (hit) return vs().get(key, hit.id);
        if (!more) return null;
      }
      throw new Error(`${folder} holds too many notes to find ${path}`);
    },
    create: async (rec) => { if (canonical(rec.path)) throw notHere(); return vs().create(key, rec); },
    update: (id, change) => vs().update(key, id, change),
  };
}

const conflict = (e: unknown) => (e as { status?: number })?.status === 409 || /conflict|elsewhere/i.test(String((e as { message?: unknown })?.message ?? e));
/** The record's place refused (not granted to the applet): the legacy one is tried. */
const scopeRefused = (e: unknown) => (e as { status?: number })?.status === 403 || (e as { code?: unknown })?.code === "out_of_scope" || /out.?of.?scope|not in a folder/i.test(String((e as { message?: unknown })?.message ?? e));
const kind = (x: unknown) => (Array.isArray(x) ? "list" : x === null ? "null" : typeof x);
/** Each default's value as the record holds it, when the record holds one of the same kind (an AI or a hand may write
 *  anything there); a choice the applet no longer has is left out. */
function choicesOf<T extends Record<string, unknown>>(defaults: T, fields: Record<string, unknown> | null | undefined): T {
  const out: Record<string, unknown> = { ...defaults };
  if (fields && typeof fields === "object") for (const k of Object.keys(defaults)) if (k in fields && kind(fields[k]) === kind(defaults[k])) out[k] = fields[k];
  return out as T;
}
/** The words a choice is said in, in the body's list. */
const said = (x: unknown) => (Array.isArray(x) ? (x.length ? x.join(", ") : "none") : x === "" || x === null || x === undefined ? "none" : typeof x === "boolean" ? (x ? "yes" : "no") : String(x));

/** An applet's settings record, `Parachute/Settings/<name>` (falls back to legacy `Settings/<name>` when it already exists). */
export function settings<T extends Record<string, unknown>>(name: string, defaults: T, o: SettingsOptions<T> = {}): Settings<T> {
  if (typeof name !== "string" || !name.trim() || /[/\\\u0000-\u001f%]/.test(name) || name.trim() !== name || name.length > 80 || name === "." || name === "..") {
    throw new TypeError("settings takes the applet's name: one record, Parachute/Settings/<name>");
  }
  const store = o.store ?? vaultStore;
  const legacyPath = `Settings/${name}`;
  // (through `vaults` the record is always the legacy one: settings.vaults)
  const path = store.legacyOnly ? legacyPath : `Parachute/Settings/${name}`;
  const title = o.title ?? name;
  const body = (values: T) => {
    const lines = Object.keys(values).map((k) => `- ${k}: ${said(values[k])}`);
    const words = o.explain ? o.explain(values).trim() : "";
    return `# ${title} settings\n\n${words ? `${words}\n\n` : ""}${title} reads its choices from this note's fields, and changes them when you do in ${title}. You or your AI may change them here too.\n\n${lines.join("\n")}\n`;
  };
  /** `Parachute/Settings/<name>` if it is there, else legacy `Settings/<name>`. Both are asked at once: one wait, not two,
   *  for an applet that waits on its settings before it reads anything else (Capture's list). */
  const findExisting = async (): Promise<{ rec: SettingsRecord; canonical: boolean } | null> => {
    const get = (p: string) => store.get(p).catch((e) => { if (!scopeRefused(e)) throw e; return null; });
    const [canonical, legacy] = await Promise.all([get(path), path === legacyPath ? null : get(legacyPath)]);
    if (canonical) return { rec: canonical, canonical: !store.legacyOnly };
    return legacy ? { rec: legacy, canonical: false } : null;
  };
  const read = async () => {
    const found = await findExisting();
    return { values: choicesOf(defaults, found?.rec.fields), saved: !!found };
  };
  const save = async (values: T) => {
    const fields = choicesOf(defaults, values);
    const text = body(fields);
    // the record as it is now, so the change names the version it changes (one changed meanwhile: read once more)
    for (let tries = 0; ; tries++) {
      const found = await findExisting();
      try {
        if (found) {
          try {
            await store.update(found.rec.id, { ...(found.rec.updatedAt ? { if_updated_at: found.rec.updatedAt } : {}), body: text, fields });
          } catch (e) {
            // read-only fallback on legacy Settings/<name>: migrate cleanly to canonical Parachute/Settings/<name>
            if (!scopeRefused(e) || found.canonical || store.legacyOnly) throw e;
            await store.create({ path, body: text, fields });
          }
        } else {
          try { await store.create({ path, body: text, fields }); }
          catch (e) {
            if (!scopeRefused(e)) throw e;
            // legacy 0.9.0 applet whose manifest only granted Settings/<name>
            await store.create({ path: legacyPath, body: text, fields });
          }
        }
        return fields;
      } catch (e) { if (!conflict(e) || tries >= 2) throw e; }
    }
  };
  /** The first write (useSettings `initialSave`): only where there is no record yet, never over one (a save of the
   *  person's that got there first stands). null: not written. */
  const first = async (values: T): Promise<T | null> => {
    if (await findExisting().catch(() => true)) return null;
    const fields = choicesOf(defaults, values);
    try { await store.create({ path, body: body(fields), fields }); return fields; } catch { return null; }
  };
  return { path, read, save, body, first };
}
/** The store for a vault reached through `vaults`: `settings("Capture", d, { store: settings.vaults(key) })`. */
settings.vaults = vaultsStore;

/**
 * An applet's settings as state: the defaults at first, then the record's choices once read. `save` shows the new
 * choices at once and keeps them in the record; a save that fails shows the ones before again, and throws.
 *   const [choices, save, { ready, saved, error }] = useSettings("Capture", { folder: "Inbox/" }, { explain });
 */
export function useSettings<T extends Record<string, unknown>>(name: string, defaults: T, o: SettingsOptions<T> = {}):
  [T, (next: T) => Promise<void>, { ready: boolean; saved: boolean; error: unknown; reload: () => Promise<void> }] {
  // one helper for the life of the screen (the defaults and options of its first draw: a constant, as a rule)
  const s = useRef<{ name: string; s: Settings<T> } | null>(null);
  // each save counts here (as it starts and as it ends): a read that overlapped a save may hold what was there before
  // it, and is left
  const saves = useRef(0);
  // whether the record has been read once: until then the choices shown are the defaults, never to be saved over it
  const read = useRef(false);
  const [state, setState] = useState<{ name: string; values: T; ready: boolean; saved: boolean; error: unknown }>({ name, values: defaults, ready: false, saved: false, error: null });
  // another record (the name changed): nothing of the last one's carries, until this one is read
  if (!s.current || s.current.name !== name) { s.current = { name, s: settings(name, defaults, o) }; read.current = false; saves.current++; }
  if (state.name !== name) setState({ name, values: defaults, ready: false, saved: false, error: null });
  /** Read the record; says whether one was there (null: not read, or overtaken by a save). */
  const readNow = useCallback(async (): Promise<boolean | null> => {
    const at = saves.current;
    try {
      const r = await s.current!.s.read();
      if (saves.current !== at) return null;
      read.current = true;
      setState({ name, values: r.values, ready: true, saved: r.saved, error: null });
      return r.saved;
    } catch (e) { if (saves.current === at) setState((was) => ({ ...was, ready: true, error: e })); return null; }
  }, [name]); // eslint-disable-line react-hooks/exhaustive-deps
  const reload = useCallback(async () => { await readNow(); }, [readNow]);
  // written the first time, with the choices it starts with, where that asks no one (T-734): only through the applet's
  // own vault (a store passed in is the applet's own business), and only once a read found none
  const first = useRef(false);
  const materialize = useCallback(async (at: number) => {
    const initial = o.initialSave;
    if (first.current || initial === false || o.store || !read.current) return;
    first.current = true;
    const v = kit()?.vault;
    if (typeof v?.mayKeepSettings !== "function" || !(await v.mayKeepSettings().catch(() => false)) || saves.current !== at) return;
    const values = typeof initial === "function" ? (initial as () => T)() : initial ?? defaults;
    // (a save of the person's meanwhile is theirs: this one never writes over a record, and shows nothing once one began)
    const kept = await s.current!.s.first?.(values).catch(() => null);
    if (kept && saves.current === at) setState({ name, values: kept, ready: true, saved: true, error: null });
  }, [name]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { first.current = false; void readNow().then((saved) => (saved === false ? materialize(saves.current) : undefined)); }, [readNow, materialize]);
  // a read the app answered from what it kept, and the vault's answer differs (one saved on another device, by an AI):
  // read again
  useEffect(() => kit()?.onFresh?.(() => { void reload(); }), [reload]);
  const now = useRef(state.values);
  now.current = state.values;
  const save = useCallback(async (next: T) => {
    // the record couldn't be read: what is shown is the defaults, and saving them would write over the person's choices
    if (!read.current) { void reload(); throw new Error("Its settings couldn't be read just now, so nothing was changed. Try again in a moment."); }
    saves.current++;
    const before = now.current;
    setState((was) => ({ ...was, values: next }));
    try { const kept = await s.current!.s.save(next); setState({ name, values: kept, ready: true, saved: true, error: null }); }
    catch (e) { setState((was) => ({ ...was, values: before, error: e })); throw e; }
    finally { saves.current++; }
  }, [name]); // eslint-disable-line react-hooks/exhaustive-deps
  return [state.values, save, { ready: state.ready, saved: state.saved, error: state.error, reload }];
}
