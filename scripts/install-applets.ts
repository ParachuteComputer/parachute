// Put applets from applets/ into a vault, and lay out the app around them, in one go: the records, then the bar and the
// home applet (in a bundle record), then the person's settings note (Parachute/Settings: their servers, the bundle). Shows what it would do and writes
// nothing unless asked (--apply). Run with Node (it strips the types):
//
//   node scripts/install-applets.ts --hub https://hub.example --vault home --token-file ~/token \
//     --applet starter --applet parts \
//     --bar starter,parts --start starter [--apply]
//
// A component an applet imports (`import Foo from "component:foo"`, applets/foo.json) goes in with it, before it; so do the applet's own files
// (applets/<name>/, `Applets/<Name>/<file>`). A file later removed from that folder stays in the vault, unused.
// --bar and --start go in a bundle record (docs/design/APP-RECORD.md): --bundle's, else the one the settings note names,
// else Everything. --bundle my-bundle [--bundle-name "My bundle"] makes Parachute/Bundles/my-bundle if it isn't there: every applet in the
// vault (and each --source: "*" for every vault on the hub, a vault, or vault/applet path), and makes it the bundle a
// device opens. A bundle the app ships (src/shell/default-bundles.json) is written with only what changes (and its
// name); the rest stays the app's. --parachute vault (or vault,connect, or all) has the bundle offer Parachute's own
// applets of those names (docs/design/PARACHUTE-SOURCE.md): they come with the app, so nothing is written for them but
// the bundle's `publishers` line; --parachute none takes it out. On --bar and --start, `parachute:vault` names one. As the app does, a new record takes the names the vault already uses (the older
// ones, which builds from before 11-20 read, until one is under the newer). (--app and --app-name are their older names, read until 2026-12-20.)
//
// On a schema-34 vault (core 0.9.2: `GET /api/vault` says `schema_version` 34 or more) the records are written as the
// app writes them there, each a `parachute/*` type with its fields at the top level (src/vault/builtins.ts reshape),
// and read back the way the script reads the older shape (unshape).
//
// The token is a vault write token (`parachute auth mint-token --scope vault:<vault>:write`); on a core where an applet
// takes admin (core #317, `applet_needs_admin`), an admin one (`--scope vault:<vault>:admin`). A record already at an
// applet's path is updated in place (its code and fields), so running it again changes only what changed. Each applet
// still asks the person on its card before it runs; changed code or a changed server asks again.
import { readFileSync } from "node:fs";
import { appletRecord, withImports, type AppletRecord } from "../applets/record.ts";
// the app's one map between the two shapes of Parachute's own records (docs/design/SHAPES.md): pure, so Node reads it
import { reshape, typeOfLegacy, unshape } from "../src/vault/builtins.ts";
const defaults = JSON.parse(readFileSync(new URL("../src/shell/default-bundles.json", import.meta.url), "utf8")) as { id: string; name?: string; bar?: unknown[] }[];
const shipped = defaults.map((b) => b.id);
// Parachute's own applets and where they are published: as src/applet/parachuteSource.ts has them (it imports the
// app's build, so it can't be read from here; src/shell/bundleTrust.test.ts holds the two in step)
const PARACHUTE_PUBLISHER = "https://parachute.computer/applets/";
const OFFICIAL_NAMES = ["vault", "capture"];

type Args = { hub: string; vault: string; token: string; applets: string[]; vars: Record<string, string>; bar: string[] | null; start: string | null; services: { name: string; kind: string; url: string }[]; apply: boolean; bundle: string | null; bundleName: string | null; sources: string[]; parachute: string[] | "all" | null };

function args(argv: string[]): Args {
  const a: Args = { hub: "", vault: "", token: "", applets: [], vars: {}, bar: null, start: null, services: [], apply: false, bundle: null, bundleName: null, sources: [], parachute: null };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i], v = argv[i + 1];
    const take = () => { i++; if (v === undefined) throw new Error(`${k} needs a value`); return v; };
    if (k === "--hub") a.hub = take().replace(/\/$/, "");
    else if (k === "--vault") a.vault = take();
    else if (k === "--token-file") a.token = readFileSync(take().replace(/^~/, process.env.HOME ?? "~"), "utf8").trim();
    else if (k === "--applet") a.applets.push(take());
    else if (k === "--set") { const [name, ...rest] = take().split("="); a.vars[name] = rest.join("="); }
    else if (k === "--bar") a.bar = take().split(",").filter(Boolean);
    else if (k === "--start") a.start = take();
    else if (k === "--service") { const m = /^([^=]+)=(nostr-relay|http):(.+)$/.exec(take()); if (!m) throw new Error("--service is Name=kind:url"); a.services.push({ name: m[1], kind: m[2], url: m[3] }); }
    else if (k === "--apply") a.apply = true;
    else if (k === "--bundle" || k === "--app") { a.bundle = take(); if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(a.bundle)) throw new Error(`${k} is an id: lower case, digits and dashes`); }
    else if (k === "--bundle-name" || k === "--app-name") a.bundleName = take();
    else if (k === "--source") a.sources.push(take());
    else if (k === "--parachute") {
      const v = take();
      if (v === "all") a.parachute = "all";
      else {
        const names = v === "none" ? [] : v.split(",").filter(Boolean);
        const unknown = names.filter((n) => !OFFICIAL_NAMES.includes(n));
        if (unknown.length || (v !== "none" && !names.length)) throw new Error(`--parachute is all, none, or names from ${OFFICIAL_NAMES.join(", ")}${unknown.length ? ` (not ${unknown.join(", ")})` : ""}`);
        // names given twice add up; `none` starts over
        a.parachute = v === "none" ? [] : [...new Set([...(Array.isArray(a.parachute) ? a.parachute : []), ...names])];
      }
    }
    else throw new Error(`unknown ${k}`);
  }
  if (!a.hub || !a.vault || !a.token) throw new Error("--hub, --vault and --token-file are needed");
  return a;
}

type Row = { id: string; path: string; updatedAt?: string; content?: string; metadata?: Record<string, unknown>; tags?: string[]; types?: string[] };

function hubApi(a: Args) {
  const base = `${a.hub}/vault/${a.vault}`;
  const auth = { authorization: `Bearer ${a.token}` };
  async function call(tool: string, args: Record<string, unknown>) {
    const r = await fetch(`${base}/mcp`, { method: "POST", headers: { ...auth, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: args } }) });
    const b = await r.json() as { result?: { isError?: boolean; content: { text: string }[] }; error?: unknown };
    if (r.status >= 300 || b.error || b.result?.isError) throw new Error(`${tool}: ${r.status} ${JSON.stringify(b).slice(0, 300)}`);
    return JSON.parse(b.result!.content[0].text);
  }
  let toolNames: Set<string> | null = null;
  const tools = async () => toolNames ??= new Set((await (await fetch(`${base}/mcp`, { method: "POST", headers: { ...auth, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }) })).json() as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name));
  // the vault's shape, asked once (src/vault/shape.ts): 34 or more is the new one
  let shape: Promise<boolean> | null = null;
  const v34 = () => shape ??= fetch(`${base}/api/vault`, { headers: auth }).then((r) => (r.ok ? r.json() : null)).then((b: { schema_version?: unknown } | null) => typeof b?.schema_version === "number" && b.schema_version >= 34, () => false);
  // a row read on 34, as the script reads the older shape: its old name among its tags, its blob rebuilt; its types kept
  const read = async (rows: Row[]) => (await v34()) ? rows.map((x) => { const u = unshape({ types: x.types, tags: x.tags, fields: x.metadata }); return { ...x, tags: u.tags, metadata: u.fields }; }) : rows;
  return {
    v34,
    async find(path: string): Promise<Row | null> {
      const r = await fetch(`${base}/api/notes?path_prefix=${encodeURIComponent(path)}&include_content=true&include_metadata=true&limit=20`, { headers: auth });
      if (!r.ok) throw new Error(`reading ${path}: ${r.status}`);
      return (await read((await r.json()) as Row[])).find((x) => x.path === path || x.path === `${path}.md`) ?? null;
    },
    async findTag(tag: string): Promise<Row[]> {
      // on 34 an old name is asked for as its type (the old name finds nothing there)
      const name = (await v34()) ? typeOfLegacy(tag) ?? tag : tag;
      const r = await fetch(`${base}/api/notes?tag=${encodeURIComponent(name)}&include_metadata=true&limit=20`, { headers: auth });
      if (!r.ok) throw new Error(`reading #${tag}: ${r.status}`);
      return read((await r.json()) as Row[]);
    },
    /** Create or update in record words where the hub has them (0.9), else note words (0.8). On 34 in its shape: a new
     *  record's names and blob reshaped, a change's blob flattened by the type of the record it changes (`was`). */
    async write(verb: "create" | "update", x: Record<string, unknown>, was: Row | null = null) {
      if (await v34()) {
        const shaped = reshape({ types: verb === "create" ? x.types : was?.types, tags: verb === "create" ? x.tags : [], fields: x.fields });
        x = verb === "create" ? { ...x, types: shaped.types, tags: shaped.tags, fields: shaped.fields } : { ...x, ...(x.fields !== undefined ? { fields: shaped.fields } : {}) };
      }
      const record = (await tools()).has(`${verb}-record`);
      if (record) return call(`${verb}-record`, x);
      const { body, fields, ...rest } = x;
      return call(`${verb}-note`, { ...rest, ...(body !== undefined ? { content: body } : {}), ...(fields !== undefined ? { metadata: fields } : {}) });
    },
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

async function main() {
  const a = args(process.argv.slice(2));
  const api = hubApi(a);
  const say = (s: string) => console.log(a.apply ? s : `(would) ${s}`);
  const records: Record<string, AppletRecord> = Object.fromEntries(a.applets.map((n) => [n, appletRecord(n, a.vars)]));
  // the components they import first, each once, so an applet never opens before what it imports is there
  const parts = new Map<string, AppletRecord>();
  for (const n of a.applets) for (const r of withImports(n, a.vars).slice(0, -1)) parts.set(r.path, r);
  for (const [name, rec] of [...[...parts.values()].map((r) => [r.path, r] as const), ...Object.entries(records)]) {
    const was = await api.find(rec.path);
    if (!was) { say(`add ${name} at ${rec.path}`); if (a.apply) await api.write("create", { ...rec }); continue; }
    const fieldsWere = { ...(was.metadata ?? {}) };
    if (was.content === rec.body && same(fieldsWere.applet, rec.fields.applet) && same(fieldsWere.services, rec.fields.services) && same(fieldsWere.opens, rec.fields.opens) && same(fieldsWere.component, rec.fields.component) && same(fieldsWere.app, rec.fields.app) && same(fieldsWere.needs, rec.fields.needs)) { console.log(`${name}: unchanged`); continue; }
    const onlyNeeds = was.content === rec.body && same(fieldsWere.applet, rec.fields.applet) && same(fieldsWere.services, rec.fields.services) && same(fieldsWere.opens, rec.fields.opens) && same(fieldsWere.component, rec.fields.component) && same(fieldsWere.app, rec.fields.app);
    say(`update ${name} at ${rec.path}${onlyNeeds ? ` (needs ${rec.fields.needs ?? "nothing"} now)` : " (its card will ask again)"}`);
    // `needs` (the oldest app it runs on, docs/design/VERSIONS.md) is the code's: one it no longer says goes (the hub
    // merges fields, so it is removed with null)
    const dropNeeds = fieldsWere.needs !== undefined && rec.fields.needs === undefined ? { needs: null } : {};
    if (a.apply) await api.write("update", { id: was.id, body: rec.body, fields: { ...fieldsWere, ...dropNeeds, ...rec.fields }, ...(was.updatedAt ? { if_updated_at: was.updatedAt } : {}) }, was);
  }
  const own = (n: string) => { const o = n.startsWith("parachute:") ? n.slice(10) : null; if (o !== null && !OFFICIAL_NAMES.includes(o)) throw new Error(`no applet ${n}`); return o; };
  const place = (n: string) => { if (own(n)) return { vault: a.vault, applet: n }; const r = records[n] ?? (() => { try { return appletRecord(n, new Proxy({}, { has: () => true, get: () => "" })); } catch { return null; } })(); if (!r) throw new Error(`no applet ${n}`); return { vault: a.vault, applet: r.path }; };
  const rows = await api.findTag("parachute-settings");
  if (rows.length > 1) throw new Error(`the vault has ${rows.length} settings notes; keep one`);
  const was = rows[0] ?? null;
  const p = { ...((was?.metadata?.parachute as Record<string, unknown> | undefined) ?? {}) };

  // the bundle record: the bar and the home live there, never in the settings note
  const id = a.bundle ?? (typeof p.bundle === "string" ? p.bundle : typeof p.app === "string" ? p.app : "start");
  if (a.bundle || a.bar || a.start || a.parachute) {
    const fresh = await api.find(`Parachute/Bundles/${id}`), old = fresh ? null : await api.find(`Parachute/Apps/${id}`);
    // a new record takes the names the vault already uses: the older ones (which builds from before 11-20 read) until one
    // is under the newer
    // (on 34 there is one name, `parachute/bundle`, and the newer path)
    const newer = !!fresh || (await api.v34()) || (!old && (await api.findTag("parachute-bundle")).length > 0);
    const had = fresh ?? old, path = had?.path ?? `Parachute/${newer ? "Bundles" : "Apps"}/${id}`, key = newer ? "bundle" : "app";
    const body = (had?.metadata?.[key] as Record<string, unknown> | undefined) ?? { contract: 1, id };
    // --source "*": every vault on this hub; "garden": every applet in garden; "garden/Applets/SeedLog": one applet
    const sources = [{ vault: a.vault, applet: "*" }, ...a.sources.map((x) => { if (x === "*") return { hub: new URL(a.hub).origin, vault: "*", applet: "*" }; const i = x.indexOf("/"); return i < 0 ? { vault: x, applet: "*" } : { vault: x.slice(0, i), applet: x.slice(i + 1) }; })];
    // a new bundle of the person's names itself and says where its applets come from; one the app ships says only what changes
    // (and its name, which a build from before 11-20 needs to read a record)
    const named = (x: string) => a.bundleName ?? x[0].toUpperCase() + x.slice(1);
    const made = had ? {} : !shipped.includes(id) ? { name: named(id), look: "launcher", sources } : { name: a.bundleName ?? defaults.find((d) => d.id === id)?.name ?? named(id) };
    // Parachute's own: every other publisher the record names stays; in the order the app lists them, so a second run changes nothing
    const publishers = a.parachute === null ? null : [...(Array.isArray(body.publishers) ? body.publishers as { url?: unknown }[] : []).filter((x) => x?.url !== PARACHUTE_PUBLISHER),
      ...(a.parachute === "all" ? [{ url: PARACHUTE_PUBLISHER }] : a.parachute.length ? [{ url: PARACHUTE_PUBLISHER, applets: OFFICIAL_NAMES.filter((n) => a.parachute!.includes(n)) }] : [])];
    const bundle = { ...body, ...made, ...(a.bundleName ? { name: a.bundleName } : {}), ...(a.sources.length ? { sources } : {}), ...(publishers ? { publishers } : {}),
      // a bundle the app ships keeps its own places (Capture, Connect…) before the pins, as the app shows them,
      // every run (so running it again changes nothing)
      ...(a.bar ? { bar: [...(defaults.find((d) => d.id === id)?.bar ?? []), ...a.bar.map((n) => (own(n) ? { shipped: own(n) } : place(n)))] } : {}), ...(a.start ? { start: place(a.start) } : {}) };
    if (had && same(body, bundle)) console.log(`bundle ${id}: unchanged`);
    else {
      say(`${had ? "update" : "add"} the bundle ${id} at ${path}${old ? " (under its older names until it is moved)" : ""}: ${JSON.stringify(bundle)}`);
      if (a.apply) {
        if (had) await api.write("update", { id: had.id, fields: { ...(had.metadata ?? {}), [key]: bundle }, ...(had.updatedAt ? { if_updated_at: had.updatedAt } : {}) }, had);
        else await api.write("create", { path, body: `The ${String(bundle.name ?? id)} bundle: where its applets come from, its bar and its home. See docs/design/APP-RECORD.md.`, tags: [newer ? "parachute-bundle" : "parachute-app"], fields: { [key]: bundle } });
      }
    }
  }

  // the settings note: only what was asked changes; everything else in it stays
  const next = { ...p };
  if (a.services.length) {
    const kept = Array.isArray(p.services) ? (p.services as { url?: string }[]).filter((s) => !a.services.some((n) => n.url === s.url)) : [];
    next.services = [...kept, ...a.services];
  }
  // under its older name too, which builds from before 11-20 read (until 2026-12-20)
  if (a.bundle) { next.bundle = a.bundle; next.app = a.bundle; }
  if (same(p, next)) console.log("settings: unchanged");
  else {
    for (const k of ["services", "bundle", "app"] as const) if (!same(p[k], next[k])) say(`settings ${k}: ${JSON.stringify(next[k] ?? null)}`);
    if (a.apply) {
      if (was) await api.write("update", { id: was.id, fields: { ...(was.metadata ?? {}), parachute: next }, ...(was.updatedAt ? { if_updated_at: was.updatedAt } : {}) }, was);
      else await api.write("create", { path: "Parachute/Settings", body: "The Parachutes, the servers and the bundle of the Parachute app. See docs/NAVIGATION.md.", tags: ["parachute-settings"], fields: { parachute: next } });
    }
  }
  if (!a.apply) console.log("Nothing written. Run again with --apply to write it.");
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
