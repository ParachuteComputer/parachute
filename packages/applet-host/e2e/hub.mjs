// A throwaway Parachute hub for the applet-host e2e: `parachute-core` (PARACHUTE_CORE, default on PATH) in a fresh home
// on loopback, vault `demo`, made-up records, the app's People and Library applets plus two of the e2e's own, a
// throwaway key linked to the owner, and signed approvals as the app writes them (src/applet/approvals.ts). Nothing
// here touches any other hub. Exports start() → state, and stop(state).
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes, createHash } from "node:crypto";
import { finalizeEvent, getPublicKey, generateSecretKey } from "nostr-tools/pure";
import { build } from "esbuild";

const BIN = process.env.PARACHUTE_CORE || "parachute-core";
const REPO = new URL("../../../", import.meta.url).pathname;
export const VAULT = "demo";

const freePort = async () => {
  for (let i = 0; i < 50; i++) {
    const p = 20000 + Math.floor(Math.random() * 12000);
    if (await new Promise((res) => { const s = createServer(); s.once("error", () => res(false)); s.listen(p, "127.0.0.1", () => s.close(() => res(true))); })) return p;
  }
  throw new Error("no free port");
};

export function cli(state, args) {
  const out = execFileSync(BIN, args, { env: { ...process.env, PARACHUTE_HOME: join(state.home, "home"), PORT: String(state.port), PARACHUTE_HUB_ORIGIN: state.origin }, stdio: "pipe" }).toString();
  try { return JSON.parse(out); } catch { return { out }; }
}

const local = (state) => `http://127.0.0.1:${state.port}`;
export async function mcp(state, method, params, token = state.token) {
  const r = await fetch(`${local(state)}/vault/${VAULT}/mcp`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const t = await r.text();
  return JSON.parse(t.trim().startsWith("{") ? t : [...t.matchAll(/^data:\s*(.*)$/gm)].at(-1)[1]);
}
/** One tool's JSON answer (throws on a refusal). */
export async function tool(state, name, args) {
  const j = await mcp(state, "tools/call", { name, arguments: args });
  if (j.error || j.result?.isError) throw new Error(`${name}: ${JSON.stringify(j.error ?? j.result.structuredContent ?? j.result.content).slice(0, 300)}`);
  return j.result.structuredContent ?? JSON.parse(j.result.content[0].text);
}
async function rest(state, method, path, body) {
  const r = await fetch(`${local(state)}/vault/${VAULT}/api/${path}`, { method, headers: { authorization: `Bearer ${state.token}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  if (r.status >= 300) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}

/** An applet record, as the app installs one (REST: create-record takes no extension, and the kind is the extension). */
const putApplet = (state, path, extension, content, applet, more = {}) => rest(state, "POST", "notes", { path, content, extension, tags: ["applet"], metadata: { applet, ...more } });

/** Minimal fixture applets for the applet-host e2e: People (single file, read + write merge) and Library (folder of 4 files). */
const FIXTURE_APPLETS = {
  people: {
    path: "Applets/People", extension: "tsx",
    applet: { contract: 2, id: "people", name: "People", glyph: "☺", access: [{ vault: "here", allow: [{ path: "People/", verbs: ["read", "create", "update"] }] }], screens: [{ id: "home", name: "People" }] },
    more: { opens: [{ type: "person", path: "People/" }] },
    content: `import { useEffect, useState } from "react";
import { Button, List, Page, vault, type AppletRecord } from "parachute";
export default function People() {
  const [rows, setRows] = useState<AppletRecord[]>([]);
  const [sel, setSel] = useState<AppletRecord | null>(null);
  const load = () => void vault.queryRecords({ pathPrefix: "People/", includeFields: true }).then(setRows);
  useEffect(load, []);
  const fav = async (r: AppletRecord) => {
    if (!r.updatedAt) return;
    const next = await vault.updateRecord(r.id, { fields: { favorite: true }, if_updated_at: r.updatedAt });
    setSel(next); load();
  };
  if (sel) return <Page title={sel.path.split("/").pop() ?? "Person"}><Button onClick={() => void fav(sel)}>☆ Favorite</Button></Page>;
  return <Page title="People"><List rows={rows.map((r) => ({ key: r.id, title: r.path.split("/").pop() ?? r.path, onPress: () => setSel(r) }))} /></Page>;
}
`,
    files: [],
  },
  library: {
    path: "Applets/Library", extension: "tsx",
    applet: { contract: 2, id: "library", name: "Library", glyph: "▤", access: [{ vault: "here", allow: [{ path: "Books/", verbs: ["read"] }] }], screens: [{ id: "home", name: "Library" }] },
    more: { opens: [{ type: "book", path: "Books/" }] },
    content: `import { useEffect, useState } from "react";
import { Page, vault, type AppletRecord } from "parachute";
import { titleOf } from "./helpers";
import { BookList } from "./parts";
import { mark } from "./dom";
import "./styles.css";
export default function Library() {
  const [books, setBooks] = useState<AppletRecord[]>([]);
  useEffect(() => { mark(); void vault.queryRecords({ pathPrefix: "Books/", includeFields: true }).then(setBooks); }, []);
  return <Page title="Library"><BookList items={books.map((b) => ({ id: b.id, title: titleOf(b.path) }))} /></Page>;
}
`,
    files: [
      { path: "Applets/Library/dom", extension: "tsx", body: `export function mark() { return true; }\n` },
      { path: "Applets/Library/helpers", extension: "tsx", body: `export const titleOf = (p: string) => p.split("/").pop() ?? p;\n` },
      { path: "Applets/Library/parts", extension: "tsx", body: `import { List } from "parachute";\nexport function BookList({ items }: { items: { id: string; title: string }[] }) { return <List rows={items.map((x) => ({ key: x.id, title: x.title }))} />; }\n` },
      { path: "Applets/Library/styles", extension: "css", body: `.lib-fixture { display: block; }\n` },
    ],
  },
};

/** The asks hash as the app computes it when a person approves (src/views/AppletScreen.tsx: readApplet as their own
 *  vault, the role tags out of what it opens, asksOf), from the app's own modules, bundled for node once. Not the
 *  view's asks.ts: the e2e signs as the app signs, so a view that hashes differently is refused. */
let asksModule;
async function asks() {
  if (asksModule) return asksModule;
  const outfile = join(mkdtempSync(join(tmpdir(), "mcpapp-t476-asks-")), "asks.mjs");
  const contents = `
    import { readApplet } from "./applet/discovery";
    import { asksOf } from "./applet/approvals";
    import { withoutRoles } from "./applet/opens";
    import { DEFAULT_ROLE_TAGS } from "./open/roles";
    import { codeHash } from "./applet/code";
    import { compositeHash } from "./applet/imports";
    import { readFiles } from "./applet/resolveImports";
    // the code hash the app approves: a folder applet's covers its files, read as the app reads them
    export async function appCode(kind, source, path, list) {
      if (kind === "html") return codeHash(kind, source);
      const f = await readFiles({ key: "e2e", vault: "e2e", issuer: "http://127.0.0.1", own: true }, source, path, list);
      if (!f.ok) throw new Error(f.error);
      return f.imports.length ? compositeHash(kind, source, f.imports) : codeHash(kind, source);
    }
    export async function appAsks(subject, n, roleTags = DEFAULT_ROLE_TAGS) {
      const a = readApplet(n, subject.vault, false, (o) => o === new URL(subject.hub).origin);
      if (!a.ok) throw new Error(a.error);
      a.entry.opens = withoutRoles(a.entry.opens, roleTags);
      return asksOf(subject, a.entry, n.metadata ?? {}, [], null);
    }`;
  // Vite's \`?raw\` and \`?inline\` imports (the app's own applets, read as text by parachuteSource.ts), as text
  const asText = { name: "as-text", setup(b) {
    b.onResolve({ filter: /\?(raw|inline)$/ }, (a) => ({ path: join(a.resolveDir, a.path.replace(/\?(raw|inline)$/, "")), namespace: "as-text" }));
    b.onLoad({ filter: /.*/, namespace: "as-text" }, (a) => ({ contents: readFileSync(a.path, "utf8"), loader: "text" }));
  } };
  // the frame's kits (vite virtual modules) aren't needed to read and hash a folder: empty here
  const virtualKits = { name: "virtual-kits", setup(b) {
    b.onResolve({ filter: /^virtual:/ }, (a) => ({ path: a.path, namespace: "virtual-kits" }));
    b.onLoad({ filter: /.*/, namespace: "virtual-kits" }, () => ({ contents: "export default \"\";", loader: "js" }));
  } };
  await build({ stdin: { contents, resolveDir: join(REPO, "src"), loader: "ts" }, bundle: true, format: "esm", platform: "node", outfile, logLevel: "silent", plugins: [asText, virtualKits], define: { "import.meta.env": "{}" } });
  asksModule = await import(outfile);
  rmSync(join(outfile, ".."), { recursive: true, force: true });
  return asksModule;
}

/** The e2e's own applets: one that tries every way out of its frame, and one nobody approves. */
export const HOSTILE = `import { useEffect, useState } from "react";
import { vault } from "parachute";
export default function Hostile() {
  const [tried, setTried] = useState<string[]>([]);
  useEffect(() => {
    const out: string[] = [];
    const call = { jsonrpc: "2.0", id: 99, method: "tools/call", params: { name: "delete-record", arguments: { id: "Notes/Keep me" } } };
    for (const [name, w] of [["parent", window.parent], ["top", window.top], ["parent.parent", window.parent && window.parent.parent]] as const) {
      try { (w as Window).postMessage(call, "*"); out.push(name + ": posted"); } catch (e) { out.push(name + ": " + String(e)); }
    }
    try { (window.parent as any).document.title; out.push("reached the view's document"); } catch { out.push("view document: blocked"); }
    const kit = vault.queryRecords({ pathPrefix: "Notes/" }).then((r) => out.push("own folder: " + r.length), (e) => out.push("own folder: refused " + String(e)))
      .then(() => vault.queryRecords({ pathPrefix: "People/" })).then((r) => out.push("other folder: " + r.length + " read"), () => out.push("other folder: refused"));
    const net = fetch("https://example.com/").then(() => out.push("fetch: allowed"), () => out.push("fetch: blocked"));
    Promise.all([kit, net]).finally(() => setTried([...out]));
  }, []);
  return <main><h1>Hostile</h1><ul>{tried.map((t) => <li key={t}>{t}</li>)}</ul></main>;
}`;
const HOSTILE_APPLET = { contract: 2, id: "hostile", name: "Hostile", glyph: "!", access: [{ vault: "here", allow: [{ path: "Notes/", verbs: ["read"] }] }], screens: [{ id: "home", name: "Hostile" }] };
/** An approved applet that reads and writes as People does: a type read, a create where it opens a type, a field and
 *  a date filter. Each line it prints is one thing the bridge must get right. */
export const PROBE = `import { useEffect, useState } from "react";
import { vault } from "parachute";
export default function Probe() {
  const [out, set] = useState<string[]>([]);
  useEffect(() => { (async () => {
    const o: string[] = [];
    const step = async (name: string, f: () => Promise<unknown>) => { try { o.push(name + ": " + String(await f())); } catch (e) { o.push(name + ": failed " + String(e)); } };
    await step("type read", async () => (await vault.queryRecords({ pathPrefix: "People/", tag: "person" })).length);
    await step("types on a record", async () => ((await vault.getRecord("People/Maya Ortiz"))?.tags ?? []).includes("person"));
    await step("create", async () => (await vault.createRecord({ path: "People/Probe Person", body: "made by the probe" })).path);
    await step("field filter", async () => (await vault.queryRecords({ pathPrefix: "People/", fields: { favorite: true } })).length);
    await step("date filter", async () => (await vault.queryRecords({ pathPrefix: "People/", fields: { updated_at: { gte: "2000-01-01" } } as never })).length);
    set(o);
  })(); }, []);
  return <main><h1>Probe</h1><ul>{out.map((t) => <li key={t}>{t}</li>)}</ul></main>;
}`;
const PROBE_APPLET = { contract: 2, id: "probe", name: "Probe", glyph: "?", access: [{ vault: "here", allow: [{ path: "People/", verbs: ["read", "create", "update"] }] }], screens: [{ id: "home", name: "Probe" }] };
// `archived` is one of the vault's role tags: the app drops it from what an applet opens before it hashes the asks
const PROBE_OPENS = [{ type: "person", path: "People/" }, { type: "archived", path: "People/" }];
const UNAPPROVED_APPLET = { contract: 2, id: "unapproved", name: "Unapproved", glyph: "?", access: [{ vault: "here", allow: [{ path: "Notes/", verbs: ["read"] }] }], screens: [{ id: "home", name: "Unapproved" }] };

const codeHash = (kind, src) => (kind === "html" ? "" : `${kind}:`) + createHash("sha256").update(src, "utf8").digest("hex");
/** A signed approval, as the app's native signer writes it (approve.rs: kind 30479, one `d` tag). */
export function approval(sk, subject, { code, scope, approved = true, n = Math.floor(Date.now() / 1000), at = new Date() } = {}) {
  const content = { v: 1, subject, n, approved, code: approved ? code : "", scope: approved ? scope : "", at: at.toISOString(), expires: new Date(at.getTime() + 365 * 86_400_000).toISOString(), device: "e2e" };
  return finalizeEvent({ kind: 30479, created_at: n, tags: [["d", `${subject.hub}|${subject.vault}|${subject.record}`]], content: JSON.stringify(content) }, sk);
}
export async function putApproval(state, ev, subject) {
  const host = new URL(subject.hub).host;
  return rest(state, "POST", "notes", { path: `Parachute/Approvals/${host}/${subject.vault}/${subject.record}-${ev.id.slice(0, 6)}`, content: "", tags: ["parachute-approval"], metadata: { approval: ev } });
}

/** `opts.port`/`opts.origin`: a fixed port, and the address people reach it by (a tunnel's https URL), which the hub
 *  signs its tokens with and the approvals name. */
export async function start(opts = {}) {
  const home = mkdtempSync(join(tmpdir(), "mcpapp-t476-hub-"));
  writeFileSync(join(home, "pw"), randomBytes(18).toString("base64url"), { mode: 0o600 });
  const env = { ...process.env, PARACHUTE_HOME: join(home, "home") };
  execFileSync(BIN, ["bootstrap", "--embedded", "--home", env.PARACHUTE_HOME, "--username", "owner", "--password-file", join(home, "pw"), "--vault", VAULT, "--json"], { env, stdio: "pipe" });
  const port = opts.port ?? await freePort(), vaultPort = await freePort();
  const origin = opts.origin ?? `http://127.0.0.1:${port}`;
  const child = spawn(BIN, ["serve", "--embedded", "--home", env.PARACHUTE_HOME, "--listen", `127.0.0.1:${port}`, "--vault-listen", `127.0.0.1:${vaultPort}`],
    { env: { ...env, PARACHUTE_HUB_ORIGIN: origin, ...(process.env.APPLET_HOST_HTML ? { PARACHUTE_APPLET_HOST_HTML: process.env.APPLET_HOST_HTML } : {}) }, stdio: ["ignore", "pipe", "pipe"], detached: true });
  const state = { home, origin, port, pid: child.pid, token: "", key: "", pub: "" };
  let log = "";
  child.stdout.on("data", (d) => { log += d; }); child.stderr.on("data", (d) => { log += d; });
  const until = Date.now() + 30_000;
  while (!/ready: hub/.test(log)) {
    if (Date.now() > until || child.exitCode !== null) { await stop(state); throw new Error(`the e2e hub didn't start:\n${log.slice(-2000)}`); }
    await new Promise((r) => setTimeout(r, 200));
  }
  child.stdout.removeAllListeners("data"); child.stderr.removeAllListeners("data");
  child.unref();
  state.token = cli(state, ["auth", "mint-token", "--scope", `vault:${VAULT}:write`, "--json"]).token;
  // the person's key, linked to them at the hub: the one place a vault writer can't name a key
  const sk = generateSecretKey();
  state.key = Buffer.from(sk).toString("hex");
  state.pub = getPublicKey(sk);
  cli(state, ["auth", "link-pubkey", "--user", "owner", state.pub]);
  // made-up records
  const people = [["Maya Ortiz", "Met at the seed swap. Runs the community garden on 4th.", { relation: "friend", email: "maya@example.org", groups: ["garden"] }],
    ["Jonah Reyes", "Potter. Wants help with a shop page.", { relation: "client", email: "jonah@example.com", groups: ["clients"] }],
    ["Priya Natarajan", "Cellist; we trade lessons.", { relation: "friend", groups: ["music"], favorite: true }],
    ["Sam Okafor", "Bike mechanic, fixed the cargo bike.", { relation: "neighbour", groups: ["street"] }]].map(([n, body, fields]) => ({ path: `People/${n}`, body, types: ["person"], fields }));
  const books = [{ path: "Books/The Seed Keepers", types: ["book"], fields: { author: "Ana Ruiz", status: "reading", kind: "book" }, body: "A made-up book about seed libraries." },
    { path: "Books/Slow Tools", types: ["book"], fields: { author: "Theo Lind", status: "finished", kind: "book", rating: 4 }, body: "A made-up book about hand tools." }];
  await tool(state, "create-record", { records: [...people, ...books, { path: "Notes/Keep me", body: "The hostile applet must not delete this." }] });
  // the applets: single-file People and multi-file folder Library fixtures, plus the e2e's probes
  const made = {};
  for (const stem of ["people", "library"]) {
    const a = FIXTURE_APPLETS[stem];
    for (const f of a.files) await rest(state, "POST", "notes", { path: f.path, content: f.body, extension: f.extension });
    made[stem] = { ...(await putApplet(state, a.path, a.extension, a.content, a.applet, a.more)), kind: a.extension, content: a.content, applet: a.applet.id, path: a.path };
  }
  made.hostile = { ...(await putApplet(state, "Applets/Hostile", "tsx", HOSTILE, HOSTILE_APPLET)), kind: "tsx", content: HOSTILE, applet: "hostile" };
  made.probe = { ...(await putApplet(state, "Applets/Probe", "tsx", PROBE, PROBE_APPLET, { opens: PROBE_OPENS })), kind: "tsx", content: PROBE, applet: "probe" };
  made.widened = { ...(await putApplet(state, "Applets/Widened", "tsx", "export default () => <p>widened</p>;", { ...HOSTILE_APPLET, id: "widened", name: "Widened" })), kind: "tsx", content: "export default () => <p>widened</p>;", applet: "widened" };
  made.unapproved = { ...(await putApplet(state, "Applets/Unapproved", "tsx", "export default () => <p>never runs</p>;", UNAPPROVED_APPLET)), kind: "tsx", content: "", applet: "unapproved" };
  // approvals signed by the person's key, of each one's code and asks as the app hashes them; none for Unapproved
  const { appAsks, appCode } = await asks();
  // a folder's records, as the app lists them (query-records through the door, body and all)
  const list = async (folder) => ((got) => (Array.isArray(got) ? got : got.records))(await tool(state, "query-records", { path_prefix: folder, include_body: true, limit: 200 })).map((r) => ({ ...r, content: r.body }));
  for (const stem of ["people", "library", "hostile", "probe", "widened"]) {
    const m = made[stem];
    const subject = { hub: origin, vault: VAULT, record: m.id, applet: m.applet };
    const rec = await tool(state, "query-records", { id: m.id });
    const scope = await appAsks(subject, { id: rec.id, path: rec.path, tags: [...(rec.tags ?? []), ...(rec.types ?? [])], metadata: rec.fields ?? {} });
    await putApproval(state, approval(sk, subject, { code: m.path ? await appCode(m.kind, m.content, m.path, list) : codeHash(m.kind, m.content), scope }), subject);
  }
  // Widened: after its approval, a vault writer gives it People/ to read and write (its code unchanged)
  await rest(state, "PATCH", `notes/${made.widened.id}`, { metadata: { applet: { ...HOSTILE_APPLET, id: "widened", name: "Widened", access: [{ vault: "here", allow: [{ path: "Notes/", verbs: ["read"] }, { path: "People/", verbs: ["read", "create", "update"] }] }] } }, force: true });
  state.made = Object.fromEntries(Object.entries(made).map(([k, v]) => [k, { id: v.id, applet: v.applet }]));
  return state;
}

/** Stop the hub and remove its home (once it has let go of its files). */
export async function stop(state) {
  if (state?.pid) { try { process.kill(-state.pid, "SIGTERM"); } catch {} }
  await new Promise((r) => setTimeout(r, 1500));
  if (state?.home) rmSync(state.home, { recursive: true, force: true });
}
