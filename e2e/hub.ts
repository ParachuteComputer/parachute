// Two real Parachute hubs for the end-to-end tests: `parachute-core` (from @openparachute/core), each in a throwaway home
// on a loopback port. Nothing here touches any other hub.
//   home     at 127.0.0.1, the person's own Parachute: three vaults, `kitchen` seeded from e2e/fixtures, `letters` and
//            `pantry` with an applet each (named after kitchen, so kitchen is the default home: the first by name, while no vault holds a settings note). The person is its owner (a password) and their key is linked to them.
//   techne   at localhost (another host, so the browser keeps its sign-in apart): an org's Parachute with two vaults,
//            `techne` and `board`. The person is a member there by their Nostr key alone: the hub's owner granted the
//            key `read` on `techne` only (grant-access), and the person signs in through the hub's key door (keys.ts).
//   PARACHUTE_CORE   the parachute-core binary (default: `parachute-core` on PATH)
// Addresses, the owner's password and a throwaway key go to e2e/.hub.json for the tests; teardown stops both hubs and
// removes their homes.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { newKey, pubOf } from "./keys";
import { recordsFetch } from "../src/vault/records";
import { isBuiltinType, reshape, typedOf, unshape } from "../src/vault/builtins";
import { answerFrom34 } from "../src/vault/shape";

export const STATE = join(import.meta.dirname, ".hub.json");
export const VAULT = "kitchen";
export const ORG_VAULT = "techne";
/** The person's other vaults at home, each with one applet; and Techne's vault the person isn't given. */
export const MORE_VAULTS = [{ vault: "letters", applet: "Post", glyph: "✉" }, { vault: "pantry", applet: "Shelves", glyph: "❦" }] as const;
export const NOT_GIVEN = "board";
export type HubState = { origin: string; password: string; home: string; pid: number; token: string; vaultPort?: number };
/** The person's key (a throwaway, made per run), and the org's hub. */
export type State = HubState & { key: string; techne?: HubState; appletsNeedAdmin?: boolean };

const BIN = process.env.PARACHUTE_CORE || "parachute-core";
/** PARACHUTE_CORE_FROM: an older core the hubs are made and seeded with first, then served by PARACHUTE_CORE on the same
 *  homes: a vault the person has had, moved by the newer engine as it opens it (0.9 → schema 34, T-643). The specs then
 *  run against the moved vaults. While setup runs on the older core its commands are that core's. */
const FROM = process.env.PARACHUTE_CORE_FROM || null;
let setupBin: string | null = null;
const bin = () => setupBin ?? BIN;
/** A free port below the ephemeral range (a machine whose ephemeral ports are nearly all held can't give one there). */
const freePort = async (): Promise<number> => {
  for (let i = 0; i < 50; i++) {
    const p = 20000 + Math.floor(Math.random() * 12000);
    const ok = await new Promise<boolean>((res) => { const s = createServer(); s.once("error", () => res(false)); s.listen(p, "127.0.0.1", () => s.close(() => res(true))); });
    if (ok) return p;
  }
  throw new Error("no free port");
};

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : [p]; });
}

/** Is this vault on schema 34 (core #247: Parachute's own records as `parachute/*` types)? Asked once per vault. */
const schemas = new Map<string, Promise<boolean>>();
export function onV34(state: Pick<HubState, "origin" | "token">, vault = VAULT): Promise<boolean> {
  const key = `${state.origin} ${vault}`;
  if (!schemas.has(key)) schemas.set(key, fetch(`${state.origin}/vault/${vault}/api/vault`, { headers: { authorization: `Bearer ${state.token}` } })
    .then((r) => r.json()).then((b: { schema_version?: unknown }) => typeof b?.schema_version === "number" && b.schema_version >= 34, () => false));
  return schemas.get(key)!;
}
/** The specs write Parachute's own records in the old shape (a tag and a blob), as the app does inside: on a schema-34
 *  vault they go through the app's own turn (src/vault/records.ts recordsFetch), which reshapes them as the app's writes
 *  are, and answers in the old shape. Elsewhere straight to the hub. */
const turned = recordsFetch();
/** The vault's admin token for a spec's clean-up, minted once per vault (a spec may remove 1,500 records). */
const admins = new Map<string, string>();
const adminOf = (h: HubState, vault: string) => {
  const key = `${h.origin} ${vault}`;
  if (!admins.has(key)) admins.set(key, mintToken(`vault:${vault}:admin`, h));
  return admins.get(key)!;
};

const plainObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const hasStr = (arr: unknown, target: string) => Array.isArray(arr) && arr.includes(target);
const namesInChange = (x: unknown, target: string) =>
  hasStr(x, target) || (plainObj(x) && (hasStr(x.add, target) || hasStr(x.remove, target)));

/** Does a write payload create, retype or touch a `parachute/applet` (old or schema-34 shape)? */
function writesAppletBody(b: unknown): boolean {
  if (!plainObj(b)) return false;
  if (namesInChange(b.types, "parachute/applet") || namesInChange(b.tags, "parachute/applet")) return true;
  const fields = plainObj(b.fields) ? b.fields : plainObj(b.metadata) ? b.metadata : null;
  if (namesInChange(b.tags, "applet") && fields && plainObj(fields.applet)) return true;
  if (Array.isArray(b.records) && b.records.some(writesAppletBody)) return true;
  if (Array.isArray(b.notes) && b.notes.some(writesAppletBody)) return true;
  return false;
}

/** The e2e hub's own owner handle when `state` carries that hub's owner token; null for any custom, scoped or member token. */
function ownerHandle(state: Pick<HubState, "origin" | "token">): HubState | null {
  let saved: State | null = null;
  try { saved = hubState(); } catch { /* globalSetup before first keep() */ }
  const match = saved ? [saved, saved.techne].find((x) => x?.origin === state.origin) : undefined;
  if (match) return state.token === match.token ? match : null;
  return "home" in state ? state as HubState : null;
}

/** Whether an existing schema-34 record is a `parachute/applet`. */
async function isExistingApplet(state: Pick<HubState, "origin" | "token">, vault: string, id: string): Promise<boolean> {
  try {
    const r = await fetch(`${state.origin}/vault/${vault}/api/records/${encodeURIComponent(id)}?include_body=false`, { headers: { authorization: `Bearer ${state.token}` } });
    if (!r.ok) return false;
    const was = await r.json() as { types?: unknown };
    return Array.isArray(was.types) && was.types.includes("parachute/applet");
  } catch { return false; }
}

export async function api(state: Pick<HubState, "origin" | "token">, method: string, path: string, body?: unknown, vault = VAULT) {
  const v34 = await onV34(state, vault);
  // a spec's clean-up: on schema 34 removing one of Parachute's own records takes admin or the key that made it (core's
  // BUILTIN_CLASS_FORBIDDEN), and a spec's records are made by several keys, so it is done as the vault's admin
  // (a spec's own token for a vault, `{origin, token}`, is cleaned up as that hub's admin too)
  const h = "home" in state ? state as HubState : [hubState(), hubState().techne].find((x) => x?.origin === state.origin);
  let token = v34 && method === "DELETE" && h ? adminOf(h, vault) : state.token;
  // core #317 (F-02): writing or changing a `parachute/applet` requires vault admin on schema 34+. Upgrade ONLY when
  // `state` is the e2e hub's owner handle (never bypass a spec testing a custom, scoped, or member token).
  if (v34 && (method === "POST" || method === "PATCH" || method === "PUT")) {
    const owner = ownerHandle(state);
    if (owner) {
      let appletWrite = writesAppletBody(body);
      if (!appletWrite && (method === "PATCH" || method === "PUT")) {
        const m = /^(?:notes|records)\/([^/?#]+)/.exec(path);
        if (m) appletWrite = await isExistingApplet(state, vault, decodeURIComponent(m[1]));
      }
      if (appletWrite) token = adminOf(owner, vault);
    }
  }
  const r = await (v34 ? turned : fetch)(`${state.origin}/vault/${vault}/api/${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  if (r.status >= 300) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}

/** Start one hub in a throwaway home, with one vault; `host` is the address the browser uses for it. */
async function startHub(vault: string, host: string, onStarted: (h: HubState) => void): Promise<HubState> {
  const home = mkdtempSync(join(tmpdir(), "parachute-e2e-hub-"));
  const password = randomBytes(18).toString("base64url");
  writeFileSync(join(home, "pw"), password, { mode: 0o600 });
  const env = { ...process.env, PARACHUTE_HOME: join(home, "home") };
  execFileSync(bin(), ["bootstrap", "--embedded", "--home", env.PARACHUTE_HOME, "--username", "owner", "--password-file", join(home, "pw"), "--vault", vault, "--json"], { env, stdio: "pipe" });
  const port = await freePort(), vaultPort = await freePort();
  const origin = `http://${host}:${port}`;
  const started: HubState = { origin, password, home, pid: 0, token: "", vaultPort };
  started.pid = await serve(started, () => onStarted(started));
  return { ...started, token: cli(started, ["auth", "mint-token", "--scope", `vault:${vault}:write`, "--json"]).token as string };
}

/** Serve a hub's home (made by startHub) with the core in use; its pid. `onSpawned`: as soon as it runs, so teardown
 *  can find it even if it never gets ready. */
async function serve(h: HubState, onSpawned: () => void = () => {}): Promise<number> {
  const env = { ...process.env, PARACHUTE_HOME: join(h.home, "home") };
  const port = new URL(h.origin).port;
  // a clock a spec can move on (e2e/clock.ts): the hub runs on Bun, which preloads it
  const clock = join(h.home, "clock");
  const child = spawn(bin(), ["serve", "--embedded", "--home", env.PARACHUTE_HOME, "--listen", `127.0.0.1:${port}`, "--vault-listen", `127.0.0.1:${h.vaultPort}`],
    // PARACHUTE_APP_ORIGIN: where this app is served for the specs, so a hub that hands an AI links into the app
    // (core's app-links, T-476) hands out ones a spec can open (e2e/ailinks.spec.ts)
    // PARACHUTE_DOCS_URL: a closed port, so a hub's `docs` tool answers from the copy built into core and no spec waits
    // on, or changes with, parachute.computer (e2e/airecipe.spec.ts reads the applet recipe from it)
    { env: { ...env, PARACHUTE_HUB_ORIGIN: h.origin, PARACHUTE_APP_ORIGIN: `http://localhost:${process.env.E2E_PORT ?? "4173"}`, PARACHUTE_DOCS_URL: "http://127.0.0.1:9", PARACHUTE_E2E_CLOCK: clock, BUN_OPTIONS: `${process.env.BUN_OPTIONS ?? ""} --preload ${join(import.meta.dirname, "clock.ts")}`.trim() },
      stdio: ["ignore", "pipe", "pipe"], detached: true });
  h.pid = child.pid!;
  // from here on, teardown can find the hub and its home even if the rest of setup fails
  onSpawned();
  let log = "";
  child.stdout.on("data", (d) => { log += d; }); child.stderr.on("data", (d) => { log += d; });
  const until = Date.now() + 30_000;
  while (!/ready: hub/.test(log)) {
    if (Date.now() > until || child.exitCode !== null) throw new Error(`the e2e hub didn't start:\n${log.slice(-2000)}`);
    await new Promise((r) => setTimeout(r, 200));
  }
  child.unref();
  return child.pid!;
}

/** Stop a hub and serve its home again with PARACHUTE_CORE (PARACHUTE_CORE_FROM made it): the newer engine moves its vaults. */
async function moveOn(h: HubState): Promise<void> {
  // what was asked of its vaults before the move answers for the older engine
  for (const k of [...schemas.keys()]) if (k.startsWith(`${h.origin} `)) schemas.delete(k);
  stop(h);
  for (const until = Date.now() + 10_000; alive(h.pid);) {
    if (Date.now() > until) throw new Error("the older hub didn't stop");
    await new Promise((r) => setTimeout(r, 100));
  }
  setupBin = null;
  await serve(h);
}
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** One `parachute-core` command against a hub of the tests, as its operator; its JSON answer. */
export function cli(h: Pick<HubState, "home" | "origin">, args: string[]) {
  const env = { ...process.env, PARACHUTE_HOME: join(h.home, "home"), PORT: new URL(h.origin).port };
  const out = execFileSync(bin(), args, { env, stdio: "pipe" }).toString();
  try { return JSON.parse(out); } catch { return { out }; }
}

/** One tool of a hub's account MCP (grant-access, revoke-access), as its owner. */
export async function account(h: Pick<HubState, "home" | "origin">, tool: string, args: Record<string, unknown>) {
  const token = cli(h, ["auth", "mint-token", "--scope", "account:vaults", "--json"]).token as string;
  const r = await fetch(`${h.origin}/account/mcp`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: args } }) });
  const body = await r.json() as { result?: { isError?: boolean; content: { text: string }[] }; error?: unknown };
  if (r.status >= 300 || body.error || body.result?.isError) throw new Error(`${tool}: ${r.status} ${JSON.stringify(body).slice(0, 300)}`);
  return JSON.parse(body.result!.content[0].text);
}

/** Every spec takes `test` from e2e/test.ts, which keeps the saved sign-ins as a device keeps its own. */
function everySpecKeepsSignIns() {
  const direct = readdirSync(import.meta.dirname).filter((f) => f.endsWith(".ts") && f !== "test.ts")
    .filter((f) => /import\s*\{[^}]*\btest\b[^}]*\}\s*from\s*["']@playwright\/test["']/.test(readFileSync(join(import.meta.dirname, f), "utf8")));
  if (direct.length) throw new Error(`take test from "./test", not "@playwright/test" (e2e/test.ts keeps the saved sign-ins): ${direct.join(", ")}`);
}

export default async function globalSetup() {
  everySpecKeepsSignIns();
  const state: Partial<State> = { key: newKey() };
  const keep = () => writeFileSync(STATE, JSON.stringify(state), { mode: 0o600 });
  setupBin = FROM;
  try {
    Object.assign(state, await startHub(VAULT, "127.0.0.1", (h) => { Object.assign(state, h); keep(); }));
    keep();
    const root = join(import.meta.dirname, "fixtures/vault");
    for (const f of files(root)) {
      if (f.endsWith(".json")) continue;
      if (f.endsWith(".html")) {
        // an applet: its HTML, tagged applet, with the manifest (and what it opens) from the .json beside it
        await api(state as State, "POST", "notes", { path: relative(root, f).replace(/\.html$/, ""), content: readFileSync(f, "utf8"), extension: "html", tags: ["applet"], metadata: JSON.parse(readFileSync(f.replace(/\.html$/, ".json"), "utf8")) });
        continue;
      }
      const path = relative(root, f).replace(/\.md$/, "");
      await api(state as State, "POST", "notes", { path, content: readFileSync(f, "utf8"), ...(path.startsWith("Recipes/") ? { tags: ["recipe"] } : {}) });
    }
    // the person's other vaults at home, each with an applet that says which vault it is in
    const seedV34 = await onV34(state as State, VAULT);
    for (const m of MORE_VAULTS) {
      cli(state as State, ["vault", "create", m.vault, "--json", "--no-mirror"]);
      await api({ origin: state.origin!, token: mintToken(`vault:${m.vault}:${seedV34 ? "admin" : "write"}`, state as State) }, "POST", "notes", { path: `Applets/${m.applet}`, extension: "html", tags: ["applet"],
        content: `<!doctype html><h1>${m.applet}</h1><p>In ${m.vault}.</p>`, metadata: { applet: { contract: 2, id: m.applet.toLowerCase(), name: m.applet, glyph: m.glyph, access: [] } } }, m.vault);
    }
    // the same key is the owner's at home, and a member's (read) at techne, where another vault isn't theirs
    const pub = pubOf(state.key!);
    cli(state as State, ["auth", "link-pubkey", "--user", "owner", pub]);
    state.techne = await startHub(ORG_VAULT, "localhost", (h) => { state.techne = h; keep(); });
    keep();
    cli(state.techne, ["vault", "create", NOT_GIVEN, "--json", "--no-mirror"]);
    await account(state.techne, "grant-access", { pubkey: pub, vault: ORG_VAULT, role: "read" });
    keep();
    if (FROM) {
      // both hubs, made and seeded by the older core, served from here on by the newer one, which moves their vaults
      await moveOn(state as State); keep();
      await moveOn(state.techne); keep();
      const moved = await fetch(`${state.origin}/vault/${VAULT}/api/vault`, { headers: { authorization: `Bearer ${state.token}` } }).then((r) => r.json()) as { schema_version?: unknown };
      if (typeof moved.schema_version !== "number" || moved.schema_version < 34) throw new Error(`the vaults weren't moved to schema 34 by ${BIN}: ${JSON.stringify(moved)}`);
      process.stdout.write(`e2e hubs: made with ${FROM}, served by ${BIN}: ${VAULT} at schema ${moved.schema_version}\n`);
    }
    state.appletsNeedAdmin = await refusesWriteApplet(state as State);
    keep();
  } catch (e) {
    await globalTeardown();
    throw e;
  }
}

/** Make a name a type with fields, as the vault's admin: `PUT /api/types/<name>` on schema 34 (core #247: a plain tag
 *  takes only a description there, and refuses `fields` with 422), `PUT /api/tags/<name>` before it. */
export async function defineType(name: string, def: Record<string, unknown>, vault = VAULT): Promise<Response> {
  const h = hubState();
  const admin = mintToken(`vault:${vault}:admin`, h);
  const where = (await onV34(h, vault)) ? "types" : "tags";
  return fetch(`${h.origin}/vault/${vault}/api/${where}/${encodeURIComponent(name)}`, { method: "PUT", headers: { authorization: `Bearer ${admin}`, "content-type": "application/json" }, body: JSON.stringify(def) });
}

/** A token with another scope on the e2e hub (e.g. `vault:kitchen:admin`, to change what a tag is). */
export function mintToken(scope: string, h: Pick<HubState, "home" | "origin"> = hubState(), more: string[] = []): string {
  return cli(h, ["auth", "mint-token", "--scope", scope, ...more, "--json"]).token as string;
}

/** What the hub is told of a vault's place (core's `PUT /account/vaults/<v>/brief`, from 0.9.1): `main`, so a sign-in
 *  goes straight to it and `list-vaults` names it the person's main one. A sign-in tells the hub its vault is the main,
 *  so a spec that signs in to a vault of its own says so first. False when the hub has no such door (before 0.9.1). */
export async function hubMain(vault: string, main: boolean, h: Pick<HubState, "home" | "origin"> = hubState()): Promise<boolean> {
  const res = await fetch(`${h.origin}/account/vaults/${vault}/brief`, {
    method: "PUT", headers: { authorization: `Bearer ${mintToken(`vault:${vault}:write`, h)}`, "content-type": "application/json" }, body: JSON.stringify({ main }),
  });
  return res.ok;
}
/** No main vault the hub names, among the e2e vaults: a sign-in offers them all. */
export async function noMainVault(h: Pick<HubState, "home" | "origin"> = hubState()): Promise<boolean> {
  let ok = true;
  for (const v of [VAULT, ...MORE_VAULTS.map((m) => m.vault)]) ok = (await hubMain(v, false, h)) && ok;
  return ok;
}

/** Put a hub's clock `aheadMs` ahead of the real time (e2e/clock.ts): the hub's and its vault's, and wait until both are. */
export async function moveClock(h: Pick<HubState, "home">, aheadMs: number) {
  const file = join(h.home, "clock");
  const keepers = (() => { try { return readdirSync(`${file}.d`); } catch { return []; } })();
  if (keepers.length < 2) throw new Error(`the hub and its vault keep no e2e clock (e2e/clock.ts wasn't preloaded): ${keepers.length}`);
  writeFileSync(file, String(aheadMs));
  const moved: string[] = [];
  for (const pid of keepers) {
    try { process.kill(Number(pid), "SIGUSR2"); moved.push(pid); } catch { rmSync(join(`${file}.d`, pid), { force: true }); /* gone (a vault restarted) */ }
  }
  const at = (pid: string) => { try { return readFileSync(join(`${file}.d`, pid), "utf8"); } catch { return null; } };
  for (const until = Date.now() + 10_000; moved.some((pid) => at(pid) !== String(aheadMs));) {
    if (Date.now() > until) throw new Error("the hub's clock didn't move");
    await new Promise((r) => setTimeout(r, 50));
  }
}

export function hubState(): State { return JSON.parse(readFileSync(STATE, "utf8")) as State; }
/** The org's hub. */
export function techneState(): HubState { const t = hubState().techne; if (!t) throw new Error("the techne hub didn't start"); return t; }

const stop = (h: Partial<HubState> | undefined) => {
  if (!h?.pid) return;
  try { process.kill(-h.pid, "SIGTERM"); } catch { try { process.kill(h.pid, "SIGTERM"); } catch { /* already gone */ } }
};
export async function globalTeardown() {
  let s: Partial<State>;
  try { s = hubState(); } catch { return; }
  stop(s); stop(s.techne);
  await new Promise((r) => setTimeout(r, 500));
  for (const h of [s, s.techne]) if (h?.home) rmSync(h.home, { recursive: true, force: true });
  rmSync(STATE, { force: true });
}

/** Which tools the hub's MCP offers (asked once): core 0.9 has the record tools, 0.8 only the note ones. */
const toolNames = new Map<string, Promise<Set<string>>>();
async function tools(state: Pick<HubState, "origin" | "token">, vault = VAULT): Promise<Set<string>> {
  const key = `${state.origin} ${vault}`;
  if (!toolNames.has(key)) toolNames.set(key, fetch(`${state.origin}/vault/${vault}/mcp`, {
    method: "POST",
    headers: { authorization: `Bearer ${state.token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  }).then((r) => r.json()).then((b: { result: { tools: { name: string }[] } }) => new Set(b.result.tools.map((t) => t.name))));
  return toolNames.get(key)!;
}
/** Write a record as a chat AI would: `create-record` / `update-record` in record words where the hub has them, else
 *  the note tools with the older words (body → content, fields → metadata). The answer comes back in note words. */
export async function record(state: Pick<HubState, "origin" | "token">, verb: "create" | "update", args: Record<string, unknown>, vault = VAULT) {
  if ((await tools(state, vault)).has(`${verb}-record`)) {
    // a name the vault holds as a type goes in `types` (the record door refuses it in `tags`)
    const kinds = await fetch(`${state.origin}/vault/${vault}/api/types`, { headers: { authorization: `Bearer ${state.token}` } }).then((r) => r.json()) as { name: string; kind?: string }[];
    // (schema 34's /types lists only types, its rows with no kind)
    const types = new Set(kinds.filter((k) => k.kind === "type" || k.kind === undefined).map((k) => k.name));
    const v34 = await onV34(state, vault);
    // on pre-schema-34 hubs, unshape schema-34 built-in records (e.g. docs/WRITE-AN-APPLET.md examples) back to legacy
    // tag + nested blob shape so the same specs run against both pre-34 and schema-34 hubs
    if (!v34 && verb === "create" && Array.isArray(args.types) && typedOf(args.types as string[])) {
      const u = unshape({ types: args.types, tags: args.tags, fields: args.fields });
      const nonBuiltin = (args.types as string[]).filter((t) => !isBuiltinType(t));
      const { types: _dropped, ...rest } = args;
      args = { ...rest, ...(nonBuiltin.length ? { types: nonBuiltin } : {}), tags: u.tags, fields: u.fields };
    }
    const tags = Array.isArray(args.tags) ? (args.tags as string[]) : null;
    if (tags?.some((t) => types.has(t))) {
      const existingTypes = Array.isArray(args.types) ? (args.types as string[]) : [];
      args = { ...args, tags: tags.filter((t) => !types.has(t)), types: [...new Set([...existingTypes, ...tags.filter((t) => types.has(t))])] };
    }
    // on schema 34 an AI writes Parachute's own records as the hub's docs say: the built-in type, its fields at the top
    // level (src/vault/builtins.ts reshape, the app's own map); the answer read back in the old shape, as the app reads it
    let appletWrite = false;
    const owner = v34 ? ownerHandle(state) : null;
    if (v34 && (Array.isArray(args.tags) || Array.isArray(args.types)) && verb === "create") {
      const shaped = reshape({ types: args.types, tags: args.tags, fields: args.fields });
      args = { ...args, types: shaped.types, tags: shaped.tags, ...(args.fields !== undefined || shaped.types.length ? { fields: shaped.fields } : {}) };
      appletWrite = writesAppletBody(args);
    } else if (v34 && verb === "update" && typeof args.id === "string") {
      appletWrite = writesAppletBody(args);
      if (args.fields !== undefined || (owner && !appletWrite)) {
        // a change's blob, flattened by the type of the record it changes (and checks whether it is a parachute/applet)
        // (a record not there, or not readable, is no applet: the call's own answer says what is wrong)
        const was = await fetch(`${state.origin}/vault/${vault}/api/records/${encodeURIComponent(args.id)}?include_body=false`, { headers: { authorization: `Bearer ${state.token}` } })
          .then((r) => r.ok ? r.json() : {}, () => ({})) as { types?: string[] };
        if (args.fields !== undefined) args = { ...args, fields: reshape({ types: was.types ?? [], tags: [], fields: args.fields }).fields };
        if (Array.isArray(was.types) && was.types.includes("parachute/applet")) appletWrite = true;
      }
    }
    const callState = v34 && appletWrite && owner ? { ...state, token: adminOf(owner, vault) } : state;
    const r = v34 ? answerFrom34(await mcp(callState, `${verb}-record`, args, vault)) : await mcp(callState, `${verb}-record`, args, vault);
    const { body, fields, ...rest } = r as Record<string, unknown>;
    return { ...rest, ...(body !== undefined ? { content: body } : {}), ...(fields !== undefined ? { metadata: fields } : {}) };
  }
  // Core 0.8 (`create-note` / `update-note`): unshape schema-34 built-in records to legacy tag + nested metadata blob
  if (verb === "create" && Array.isArray(args.types) && typedOf(args.types as string[])) {
    const u = unshape({ types: args.types, tags: args.tags, fields: args.fields });
    const { types: _dropped, ...rest } = args;
    args = { ...rest, tags: u.tags, fields: u.fields };
  }
  const { body, fields, ...rest } = args;
  return mcp(state, `${verb}-note`, { ...rest, ...(body !== undefined ? { content: body } : {}), ...(fields !== undefined ? { metadata: fields } : {}) }, vault);
}

/** One MCP tool call to the e2e vault, as a chat AI with the Parachute MCP makes it: JSON-RPC `tools/call` over HTTP. */
export async function mcp(state: Pick<HubState, "origin" | "token">, tool: string, args: Record<string, unknown>, vault = VAULT) {
  const r = await fetch(`${state.origin}/vault/${vault}/mcp`, {
    method: "POST",
    headers: { authorization: `Bearer ${state.token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: args } }),
  });
  const body = await r.json() as { result?: { isError?: boolean; content: { type: string; text: string }[] }; error?: unknown };
  if (r.status >= 300 || body.error || body.result?.isError) throw new Error(`${tool}: ${r.status} ${JSON.stringify(body).slice(0, 300)}`);
  return JSON.parse(body.result!.content[0].text);
}

/** A key for an AI, as Sharing's Give an AI a key makes one (the hub's /account/keys, kind "agent"), so a hub that lists
 *  its writers names it an agent; a key `keys new` makes on the operator's command line is the person's own (kind
 *  person), which is no AI's. Such a key is never admin, so on a hub where an applet takes admin (appletsNeedAdmin) it
 *  can't make one: an AI that does is connected over OAuth (aiThatMakesApplets). */
export async function aiKey(name: string): Promise<string> {
  const hub = hubState();
  const admin = cli(hub, ["auth", "mint-token", "--scope", `vault:${VAULT}:admin`, "--json"]).token as string;
  const r = await fetch(`${hub.origin}/account/keys`, { method: "POST", headers: { authorization: `Bearer ${admin}`, "content-type": "application/json" }, body: JSON.stringify({ name, vault: VAULT, can: "write", kind: "agent" }) });
  if (!r.ok) throw new Error(`/account/keys: ${r.status} ${(await r.text()).slice(0, 200)}`);
  const b = await r.json() as { token?: string; secret?: string; key?: string }; const t = b.token ?? b.secret ?? b.key;
  if (typeof t === "string") return t;
  throw new Error(`no token in ${JSON.stringify(Object.keys(b))}`);
}

/** Does this core refuse an applet from a write key (core #317, F-02: making, changing or deleting a `parachute/applet`
 *  takes whole-vault admin)? globalSetup asks once, by trying it, on the engine the specs run against. Where it does, a
 *  spec that makes an applet with a key of its own makes it with admin; elsewhere with write, as before. */
export async function appletsNeedAdmin(): Promise<boolean> {
  return hubState().appletsNeedAdmin === true;
}
async function refusesWriteApplet(h: HubState): Promise<boolean> {
  const id = `probe-${randomBytes(4).toString("hex")}`;
  let made: { id: string } | null = null;
  try {
    made = await api({ origin: h.origin, token: mintToken(`vault:${VAULT}:write`, h) }, "POST", "notes", { path: `Applets/${id}`, extension: "html", tags: ["applet"],
      content: "<h1>probe</h1>", metadata: { applet: { contract: 2, id, name: id, glyph: "✦", access: [] } } }) as { id: string };
    return false;
  } catch (e) {
    if (/applet_needs_admin/.test(String(e))) return true;
    throw e;
  } finally {
    if (made) await api(h, "DELETE", `notes/${made.id}`).catch(() => {});
  }
}

/** An AI connected over OAuth as the person connects Claude, with whole-vault admin as the hub's applet recipe asks:
 *  registered under `name`, approved with the person's hub sign-in (the page's context holds it). A hub that lists its
 *  writers names it an app, under the name it registered. */
export async function connectAi(page: { context(): { cookies(url: string): Promise<{ name: string; value: string }[]> } }, name: string): Promise<string> {
  const hub = hubState();
  const cookie = (await page.context().cookies(hub.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
  const redirect = "https://claude.example/oauth/callback";
  const reg = await (await fetch(`${hub.origin}/oauth/register`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ client_name: name, redirect_uris: [redirect], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }) })).json() as { client_id: string };
  const verifier = randomBytes(32).toString("base64url");
  const params = { client_id: reg.client_id, redirect_uri: redirect, response_type: "code", code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256", scope: `vault:${VAULT}:read vault:${VAULT}:write vault:${VAULT}:admin`, state: randomBytes(8).toString("hex") };
  const auth = await fetch(`${hub.origin}/oauth/authorize?${new URLSearchParams(params)}`, { redirect: "manual", headers: { cookie } });
  let location = auth.headers.get("location");
  if (auth.status !== 302) {
    const html = await auth.text();
    if (!html.includes('value="consent"')) throw new Error(`no consent page for ${name}: ${auth.status} ${html.slice(0, 200)}`);
    const csrf = auth.headers.getSetCookie().find((c) => c.startsWith("parachute_hub_csrf="))?.split(";")[0].slice("parachute_hub_csrf=".length) ?? "";
    // no granted_scope boxes posted: the person approves everything asked
    const consent = await fetch(`${hub.origin}/oauth/authorize`, { method: "POST", redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", cookie: `${cookie}; parachute_hub_csrf=${csrf}`, origin: hub.origin },
      body: new URLSearchParams({ ...params, __action: "consent", __csrf: /name="__csrf"\s+value="([^"]+)"/.exec(html)?.[1] ?? csrf, approve: "yes", vault_pick: VAULT }) });
    if (consent.status !== 302) throw new Error(`the person's Approve for ${name}: ${consent.status}`);
    location = consent.headers.get("location");
  }
  const code = new URL(location ?? "about:blank").searchParams.get("code");
  if (!code) throw new Error(`no code for ${name}: ${location}`);
  const tok = await fetch(`${hub.origin}/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, client_id: reg.client_id, redirect_uri: redirect, code_verifier: verifier }) });
  const j = await tok.json() as { access_token?: string; scope?: string };
  if (!j.access_token) throw new Error(`no token for ${name}: ${JSON.stringify(j).slice(0, 200)}`);
  return j.access_token;
}

/** The person's AI, able to make an applet on this hub: a Give an AI a key key (write) where that is enough, else
 *  connected over OAuth with admin (connectAi). */
export async function aiThatMakesApplets(page: Parameters<typeof connectAi>[0], name: string): Promise<string> {
  return (await appletsNeedAdmin()) ? connectAi(page, name) : aiKey(name);
}
/** Does the e2e vault list its writers (core's GET /api/writers, T-476)? A released core (0.8.0, 0.9.0-pre.2) doesn't,
 *  nor makes a key of kind agent: a spec about what the person's AI made skips there (E2E_CORE_WRITERS=1: never). */
export async function writersListed(): Promise<boolean> {
  const hub = hubState();
  const r = await fetch(`${hub.origin}/vault/${VAULT}/api/writers`, { headers: { authorization: `Bearer ${hub.token}` } });
  return r.status !== 404 || process.env.E2E_CORE_WRITERS === "1";
}
