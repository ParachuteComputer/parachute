// The shell's side of the bridge (bridge/protocol.ts). It answers the frame's calls from what the shell holds, and
// never with a token, a client id or a grant. A tap counts only when the shell itself sees the person's live user
// activation (a tap inside the frame gives it to the shell too; a script's click doesn't): that is what lets an applet
// start (open/mark.ts). Everything is injected, so tests can play a hostile frame against it.
import { originOf, vaultUrlOf } from "../vault/store";
import { reachedNoOne } from "../vault/readCache";
import type { VaultClient } from "@openparachute/surface-client";
import { RateLimiter } from "../applet/contract";
import { allowedDestination, FRAME_LIMITS, parseRequest, PF, type AddEmbedResult, type Events, type FrameApplets, type FrameHome, type FrameComponents, type FramePointer, type FrameVault, type Decided, type Method, type Query } from "../bridge/protocol";
import type { VaultRecord } from "../vault/store";
export { FRAME_LIMITS };

export type HostDeps = {
  vaults(): VaultRecord[];
  client(rec: VaultRecord): Pick<VaultClient, "queryNotes" | "getNote">;
  /** Reads answered from the copy kept of them at once, the hub asked behind (vault/readCache.ts), and the reads made
   *  through it (its path and query, as `onFresh` names them: vault/client.ts `keptReaderFor`). */
  kept(rec: VaultRecord): { client: Pick<VaultClient, "getNote"> & Partial<Pick<VaultClient, "queryNotes">>; reads: ReadonlySet<string> };
  roles(rec: VaultRecord): Promise<string[]>;
  applets(rec: VaultRecord, fresh: boolean): Promise<FrameApplets>;
  /** `set` refuses (throws) a choice that names no applet of that vault, or one too many. */
  defaults: { get(vault: string): Record<string, string>; set(vault: string, type: string, choice: string | null): void };
  /** The bar and the home; `pin` and `start` write the person's settings note (only ever called during a tap). */
  home: { get(): FrameHome | Promise<FrameHome>; pin(vault: string, noteId: string, on: boolean): Promise<void>; start(vault: string, noteId: string | null): Promise<void>;
    /** Write a pointer to that applet or component in the home vault (only ever called during a tap). */
    bringIn(vault: string, noteId: string): Promise<void>;
    /** Put that component on the home applet's page (only ever called during a tap). */
    addEmbed(vault: string, noteId: string, stepUp: boolean): Promise<AddEmbedResult>;
    /** Start temporary admin sign-in for Add to home (only ever called during a tap). */
    addEmbedAdmin(vault: string, noteId: string): Promise<void>;
    /** End any unused temporary admin held for Add to home. */
    endAddEmbedManage(): void;
    /** Open the hub's consent for a vault it offers (only ever called during a tap). */
    addVault(hub: string, vault: string): Promise<void>;
    /** Stop offering that vault on this device (only ever called during a tap). */
    dismissVault(hub: string, vault: string): void; notNow(vault: string, noteId: string): Promise<void>;
    /** User-editable applet groups in the open setup (T-777; only ever called during a tap). */
    groupCreate(name: string, places: { vault: string; noteId: string }[]): Promise<void>;
    groupAdd(index: number, name: string, vault: string, noteId: string): Promise<void>;
    groupRemove(index: number, name: string, vault: string, noteId: string): Promise<void>;
    groupRename(index: number, name: string, to: string): Promise<void>;
    groupMove(index: number, name: string, by: -1 | 1): Promise<void>;
    groupMoveMember(index: number, name: string, vault: string, noteId: string, by: -1 | 1): Promise<void>;
    groupDelete(index: number, name: string): Promise<void> };
  components(rec: VaultRecord): Promise<FrameComponents>;
  pointers(): Promise<FramePointer[]>;
  go(to: string, replace: boolean): void;
  /** The shell's address now (its path). */
  here(): string;
  back(): void;
  /** Keep what the note's route decided for a history entry. */
  decide(key: string, kind: Decided): void;
  /** Is the person tapping right now (live user activation in the shell's own window)? */
  tapNow(): boolean;
  /** Whether the frame is on screen: kept running hidden behind a shell screen (shell/FrameArea.tsx), it moves nothing. */
  shown(): boolean;
  mark: { tap(path: string): void; carry(from: string, to: string): boolean; clear(): void };
  copy(text: string): Promise<boolean>;
  /** Open it (or, for a frame of the person's, ask first): whether it was opened. */
  openOut(url: string): Promise<boolean>;
  /** Whose each vault is (vault/whose.ts), the home vault's key, and what this device may do there. */
  whose?(r: VaultRecord): FrameVault["whose"];
  homeKey?(): string | null;
  level?(r: VaultRecord): "read" | "write" | null;
  may?(r: VaultRecord): "read" | "write" | null;
  cloud?(r: VaultRecord): boolean;
  /** A picture attached to a note in `rec`, verified by first bytes (never SVG). */
  file?(rec: VaultRecord, id: string, path: string): Promise<{ type: string; bytes: ArrayBuffer }>;
  /** Save a stored file attached to a note in `rec` into Downloads (only called during a tap). */
  saveFile?(rec: VaultRecord, id: string, path: string): Promise<{ saved: string }>;
  /** For errors from the vault: a message for the person (`vault`: the vault the call named, by this device's key). */
  message(e: unknown, vault?: string): string;
  now?: () => number;
};

/** The addresses a link out may open: the web, mail and phone. */
export const LINK_OUT = /^(https?:\/\/|mailto:|tel:)/i;

export const frameVault = (r: VaultRecord, whose?: FrameVault["whose"], home?: boolean, level?: "read" | "write" | null, may?: "read" | "write" | null, cloud?: boolean): FrameVault => {
  let host = r.issuer;
  try { host = new URL(r.issuer).host; } catch { /* as given */ }
  return { key: r.key, vault: r.vault, host, issuer: r.issuer, hub: originOf(r.issuer), url: vaultUrlOf(r), ...(whose ? { whose } : {}), ...(home ? { home: true } : {}), ...(level !== undefined ? { level } : {}), ...(may ? { may } : {}), ...(cloud ? { cloud: true } : {}) };
};

/** Strip hub stamp fields (`createdVia` / `lastUpdatedVia` carry `key:<oauth-client-id>-…` on Core 0.9, so returning
 *  raw records would hand the shell's OAuth client id to an untrusted frame). */
function frameNote<T>(note: T): T {
  if (!note || typeof note !== "object") return note;
  const r = note as Record<string, unknown>;
  if (!("createdVia" in r) && !("lastUpdatedVia" in r)) return note;
  const { createdVia: _c, lastUpdatedVia: _u, ...rest } = r;
  return rest as T;
}

const pathOf = (to: string) => new URL(to, "http://app.invalid").pathname;

/** What moves the person or writes anything: refused while the frame is hidden behind a shell screen, and always for a
 *  frame run as a preview before its card is signed (`preview`). */
export const MOVES: readonly Method[] = ["nav.go", "nav.back", "nav.decided", "clipboard.write", "link.out", "vault.saveFile", "defaults.set", "home.pin", "home.start", "home.bringIn", "home.addEmbed", "home.addEmbedAdmin", "home.endAddEmbedManage", "home.addVault", "home.dismissVault", "home.notNow", "home.groupCreate", "home.groupAdd", "home.groupRemove", "home.groupRename", "home.groupMove", "home.groupMoveMember", "home.groupDelete"];
/** What only reads: answered to a preview too (sealed, it can neither send nor keep what it reads). Every method is one
 *  or the other (frameBridge.test.ts holds the two lists to METHODS). */
export const READS: readonly Method[] = ["vaults.list", "vault.query", "vault.note", "vault.file", "vault.roles", "applets.list", "defaults.get", "home.get", "pointers.list", "components.list"];
/** What a frame's `Bar` may ask, in the bar's slot: to go somewhere, on the person's tap in it. Everything else it needs
 *  it is told (the `bar` event: the places, the counts, the address). */
export const BAR_CALLS: readonly Method[] = ["nav.go"];

/** `preview`: the frame runs as its card's preview, not approved: every call in MOVES is refused. `slot: "bar"`: a
 *  frame's `Bar` in the bar's slot: only BAR_CALLS, and `nav.go` only during a tap in it. */
export function createFrameHost(post: (m: unknown) => void, deps: HostDeps, opts: { preview?: boolean; slot?: "bar" } = {}) {
  const limiter = new RateLimiter(FRAME_LIMITS.perWindow, FRAME_LIMITS.windowMs);
  const now = deps.now ?? Date.now;
  let pending = 0;
  let closed = false;
  const send = (m: unknown) => { if (!closed) post(m); };
  // per vault, the frame's reads from the copy: the ones it is told of when the hub's answer differs
  // (made again when the vault's address changes, as vault/client.ts clientFor is)
  const readers = new Map<string, { at: string; reader: ReturnType<HostDeps["kept"]> }>();
  const reader = (rec: VaultRecord) => {
    const at = `${rec.issuer} ${rec.vault} ${rec.url ?? ""}`;
    let r = readers.get(rec.key);
    if (!r || r.at !== at) readers.set(rec.key, r = { at, reader: deps.kept(rec) });
    return r.reader;
  };
  const vault = (key: string) => {
    const rec = deps.vaults().find((r) => r.key === key);
    if (!rec) throw new Error("This device doesn't hold that vault.");
    return rec;
  };
  const run = async (method: Method, p: Record<string, unknown>): Promise<unknown> => {
    // the bar's slot: only what a Bar may ask, and a move only on the person's own tap in it (a Bar that moves by
    // itself could keep them from Settings, where the frame is turned off)
    if (opts.slot === "bar" && (!BAR_CALLS.includes(method) || !deps.tapNow())) throw new Error("not_allowed");
    // hidden behind a shell screen (an applet, Settings, a sign-in), or run as a preview before its card is signed, the
    // frame may still read, but it moves nothing: no address, no Back, no decision for an entry, nothing a tap would do
    if ((opts.preview || !deps.shown()) && MOVES.includes(method)) {
      if (method === "clipboard.write" || method === "link.out") return false;
      throw new Error("not_allowed");
    }
    switch (method) {
      case "vaults.list": return deps.vaults().map((r) => frameVault(r, deps.whose?.(r), deps.homeKey?.() === r.key, deps.level?.(r), deps.may?.(r), deps.cloud?.(r)));
      case "vault.query": {
        const rec = vault(p.vault as string);
        const kept = reader(rec).client;
        const c = kept.queryNotes ? kept : deps.client(rec);
        return (await c.queryNotes!(p.query as Query)).map(frameNote);
      }
      case "vault.note": {
        const rec = vault(p.vault as string);
        try {
          return frameNote(await (p.kept === true ? reader(rec).client : deps.client(rec)).getNote(p.id as string));
        } catch (e) {
          if ((e as { status?: number } | null)?.status === 404) return null;
          if (p.kept !== true && reachedNoOne(e)) {
            try { return frameNote(await reader(rec).client.getNote(p.id as string)); } catch (e2) { if ((e2 as { status?: number } | null)?.status === 404) return null; }
          }
          throw e;
        }
      }
      case "vault.file": {
        const rec = vault(p.vault as string);
        if (!deps.file) throw new Error("not_allowed");
        return deps.file(rec, p.id as string, p.path as string);
      }
      case "vault.saveFile": {
        const rec = vault(p.vault as string);
        if (!deps.tapNow() || !deps.saveFile) throw new Error("not_allowed");
        return deps.saveFile(rec, p.id as string, p.path as string);
      }
      case "vault.roles": return deps.roles(vault(p.vault as string)).catch(() => null);
      case "applets.list": return deps.applets(vault(p.vault as string), p.fresh as boolean);
      case "defaults.get": vault(p.vault as string); return deps.defaults.get(p.vault as string);
      case "defaults.set": vault(p.vault as string); if (!deps.tapNow()) throw new Error("not_allowed"); deps.defaults.set(p.vault as string, p.type as string, p.choice as string | null); return null;
      case "home.get": return deps.home.get();
      case "home.pin": vault(p.vault as string); if (!deps.tapNow()) throw new Error("not_allowed"); await deps.home.pin(p.vault as string, p.noteId as string, p.on as boolean); return null;
      case "home.start": vault(p.vault as string); if (!deps.tapNow()) throw new Error("not_allowed"); await deps.home.start(p.vault as string, p.noteId as string | null); return null;
      case "pointers.list": return deps.pointers();
      case "home.bringIn": vault(p.vault as string); if (!deps.tapNow()) throw new Error("not_allowed"); await deps.home.bringIn(p.vault as string, p.noteId as string); return null;
      case "home.addEmbed": vault(p.vault as string); if (!deps.tapNow()) throw new Error("not_allowed"); return deps.home.addEmbed(p.vault as string, p.noteId as string, p.stepUp === true);
      case "home.addEmbedAdmin": vault(p.vault as string); if (!deps.tapNow()) throw new Error("not_allowed"); await deps.home.addEmbedAdmin(p.vault as string, p.noteId as string); return null;
      case "home.endAddEmbedManage": deps.home.endAddEmbedManage(); return null;
      case "home.addVault": if (!deps.tapNow()) throw new Error("not_allowed"); await deps.home.addVault(p.hub as string, p.vault as string); return null;
      case "home.dismissVault": if (!deps.tapNow()) throw new Error("not_allowed"); deps.home.dismissVault(p.hub as string, p.vault as string); return null;
      case "home.notNow": vault(p.vault as string); if (!deps.tapNow()) throw new Error("not_allowed"); await deps.home.notNow(p.vault as string, p.noteId as string); return null;
      case "home.groupCreate": { const places = p.places as { vault: string; noteId: string }[]; for (const pl of places) vault(pl.vault); if (!deps.tapNow()) throw new Error("not_allowed"); await deps.home.groupCreate(p.name as string, places); return null; }
      case "home.groupAdd": vault(p.vault as string); if (!deps.tapNow()) throw new Error("not_allowed"); await deps.home.groupAdd(p.index as number, p.name as string, p.vault as string, p.noteId as string); return null;
      case "home.groupRemove": vault(p.vault as string); if (!deps.tapNow()) throw new Error("not_allowed"); await deps.home.groupRemove(p.index as number, p.name as string, p.vault as string, p.noteId as string); return null;
      case "home.groupRename": if (!deps.tapNow()) throw new Error("not_allowed"); await deps.home.groupRename(p.index as number, p.name as string, p.to as string); return null;
      case "home.groupMove": if (!deps.tapNow()) throw new Error("not_allowed"); await deps.home.groupMove(p.index as number, p.name as string, p.by as -1 | 1); return null;
      case "home.groupMoveMember": vault(p.vault as string); if (!deps.tapNow()) throw new Error("not_allowed"); await deps.home.groupMoveMember(p.index as number, p.name as string, p.vault as string, p.noteId as string, p.by as -1 | 1); return null;
      case "home.groupDelete": if (!deps.tapNow()) throw new Error("not_allowed"); await deps.home.groupDelete(p.index as number, p.name as string); return null;
      case "components.list": return deps.components(vault(p.vault as string));
      case "nav.go": {
        const to = p.to as string;
        if (!allowedDestination(to)) throw new Error("not_allowed");
        const from = p.carryFrom as string | undefined;
        // a tap marks where it leads; the note's route may carry that mark on to the applet it opens, once
        // a carry is the note's route sending the person on: only from where they still are
        if (from !== undefined && from !== deps.here()) throw new Error("not_allowed");
        if (from !== undefined) deps.mark.carry(from, pathOf(to));
        else if (deps.tapNow()) deps.mark.tap(pathOf(to));
        else deps.mark.clear();
        deps.go(to, p.replace === true);
        return null;
      }
      case "nav.back": deps.back(); return null;
      case "nav.decided": deps.decide(p.key as string, p.kind as Decided); return null;
      case "clipboard.write": return deps.tapNow() ? deps.copy(p.text as string) : false;
      case "link.out": {
        const url = p.url as string;
        if (!deps.tapNow() || !LINK_OUT.test(url)) return false;
        return deps.openOut(url);
      }
    }
  };
  return {
    handle(data: unknown) {
      if (closed) return;
      const req = parseRequest(data);
      if ("error" in req) { if (req.id) send({ pf: PF, id: req.id, error: req.error }); return; }
      if (pending >= FRAME_LIMITS.pending || !limiter.take(now())) { send({ pf: PF, id: req.id, error: "rate_limited" }); return; }
      pending++;
      run(req.method, req.params).finally(() => { pending--; }).then(
        (result) => send({ pf: PF, id: req.id, result: result ?? null }),
        (e: unknown) => send({ pf: PF, id: req.id, error: e instanceof Error && e.message === "not_allowed" ? "not_allowed" : deps.message(e, typeof (req.params as { vault?: unknown } | undefined)?.vault === "string" ? (req.params as { vault: string }).vault : undefined) }),
      );
    },
    event<E extends keyof Events>(event: E, data: Events[E]) { send({ pf: PF, event, data }); },
    /** The hub's answer to a read of `vault` (its path and query, readCache `onFresh`) differs from the copy: a read of a
     *  note or query the frame made from the copy is told to it. */
    fresh(vault: string, read: string) {
      if (closed) return;
      if (!readers.get(vault)?.reader.reads.has(read)) return;
      let id: string | null = null;
      try { id = new URLSearchParams(read.slice(read.indexOf("?") + 1)).get("id"); } catch { /* not a read of one note */ }
      if (id !== null) send({ pf: PF, event: "changed", data: { what: "note", vault, id } });
      else send({ pf: PF, event: "changed", data: { what: "notes", vault } });
    },
    /** End this session: drop all pending replies and ignore further calls or events (token rotation, reload, stop). */
    close() { closed = true; },
  };
}
export type FrameHostApi = ReturnType<typeof createFrameHost>;
