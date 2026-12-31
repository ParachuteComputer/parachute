// What the `vaults` and `sharing` words reach (applet/modules/vaults.ts), answered by the shell: each vault's own API
// with this device's sign-in (a change to a vault held only for reading is refused before it is sent, and the person
// is asked: vault/writeAsk.ts), the vault's live changes, and what the app knows of who reaches a vault.
import { severalVaults } from "../vault/several";
import { shapeKnown, shapeOfVersion } from "../vault/shape";
import { readWords, sayLine, tellMain } from "../vault/words";
import type { VaultClient } from "@openparachute/surface-client";
import { NOT_GIVEN, type AccessRow, type HeldVault, type HubRow, type ReachRow, type VaultsDeps, type VaultsQueuedRow, type WatchEvent } from "../applet/modules/vaults";
import { askManage } from "../vault/signInFlow";
import { endManage, endReach, hubLists, listReach, makeKey, ManageEndedError, manageHeld, promoteWorkingRule, readWorkingRules, type HubGrantRow } from "../vault/manage";
import { markWritten, reachedNoOne } from "../vault/readCache";
import { describe, oneAddress } from "../vault/parachute";
import { readHosted } from "../vault/hosted";
import { clientFor, keptClientFor, lastRefreshFailure, signInState } from "../vault/client";
import { connectorAddress, findVault, hostOf, listVaults, originOf, runsCloudWorkers, vaultUrlOf, type VaultRecord } from "../vault/store";
import { signOutVault } from "../vault/signOut";
import { draftsFor, leaveRefusal } from "../vault/drafts";
import { isMine } from "../vault/whose";
import { wakeful } from "../vault/wakeful";
import { heldLevel, giveBack, appletLevel } from "../vault/reach";
import { forgetOwnWrite } from "../vault/writeAsk";
import { homeVault } from "./frameSource";
import { userOf } from "../services/signals";
import { reachOf, viewBase } from "../vault/published";
import { onCloud } from "../vault/onCloud";
import { inShell } from "../vault/oauth";
import { deviceGrants, subjectOf } from "../applet/grants";
import { appletsNow, refreshApplets } from "../applet/useApplets";
import { subjectOf as approvalSubjectOf, takeBack } from "../applet/approvalStore";
import { dOf } from "../applet/approvals";
import { setDevicePick } from "../applet/pickStore";
import { forgetSaved } from "./saved";
import { revokeAppletKept } from "../vault/kept/lifecycle";
import { officialCopyOf } from "../applet/parachuteSource";
import { changeQueuedCreate, queueWrite, unsentFor } from "../vault/outbox";
import { deviceOutbox } from "../vault/outbox/store";
import { DONE_KEEP_MS, recordingIdsOf, type OutboxBlob, type OutboxItem } from "../vault/outbox/types";
import { downloadVault, endAccess, inviteTo, knownNames, leaveVault, takeBackInvite, vaultNames, vaultPeople } from "../vault/sharing";
import { bareName, extensionFor, fileKind } from "../applet/files";
import { vaultDeps } from "../applet/vaultDeps";
import type { ChosenFile } from "../applet/modules/app";
import { deviceMediaCache } from "../vault/mediaCache";
import { openMediaViewer, type MediaViewerSession } from "./mediaViewerState";
import { refKey } from "../applet/vaultPick";
import { hiddenNow, readHidden, setHidden, hiddenSettled, shownHidden } from "../applet/vaultHidden";
import { notTapped } from "../applet/modules/app";
import { frontOf, mayIn, toWriteIn } from "../vault/newVaults";
import { aiPageFor, cloudFrontFor, openOtherVault, otherVaults } from "./vaultList";
import { relistVaults, SOON_MS } from "../vault/newVaults";
import { goTo } from "../vault/hubPage";

type Requesting = { request<T>(path: string, init?: RequestInit): Promise<T> };
const doors = new Map<string, Promise<"records" | "notes">>();

const held = (key: string): VaultRecord => {
  const r = findVault(key);
  if (!r) throw new Error("This device doesn't hold that vault.");
  return r;
};

/** The vaults this device holds, as the `vaults` words show them; `given`: only those (an applet's pick). `hidden`:
 *  Parachute's own Vault, which lists every vault and marks the ones the person hid (T-476). */
export function heldVaults(given?: (key: string) => boolean, hidden?: ReadonlySet<string>): HeldVault[] {
  const home = homeVault();
  // (Vault's own list only: whether the person reaches more than one vault, so its screens needn't ask for the others)
  const several = hidden ? severalVaults() : false;
  const shell = inShell();
  return listVaults().filter((v) => !given || given(v.key)).map((v) => {
    const hub = originOf(v.issuer), ref = refKey({ hub, vault: v.vault }), mine = isMine(v), cloud = onCloud(v), level = heldLevel(v);
    // someone else's: what the person may do there, as its door said (Cloud's `shared` rows; read-only by default on
    // Cloud while held for reading before the listing loads), and where they say what their AI may do there
    // (Cloud's workers: hosted Cloud, or a personal door, which may still say "cloud"; opening in the browser is Cloud's)
    const workers = cloud || runsCloudWorkers(v.door);
    const may = mine ? null : mayIn(hub, v.vault) ?? (workers && level === "read" ? "read" : null);
    const front = !mine && hidden ? (frontOf(hub) ?? (workers ? cloudFrontFor(hub) : null)) : null;
    const browserInvite = shell && (cloud || v.door === "cloud") ? cloudFrontFor(hub) : undefined;
    return { key: v.key, name: v.vault, host: hostOf(v.issuer), mine, home: home?.key === v.key, level, connector: connectorAddress(v), view: viewBase(v), reach: reachOf(vaultUrlOf(v)), cloud,
      ref, ...(may ? { may } : {}), ...(hidden ? { hidden: hidden.has(ref), several } : {}), ...(front && (workers || toWriteIn(hub, v.vault)) ? { aiPage: aiPageFor(front, v.vault) } : {}), ...(browserInvite ? { browserInvite } : {}) };
  });
}

/** Each hub's one address, asked of its description once a session. A hub that doesn't answer within 4 s, or can't
 *  be read, counts as none and is asked again after a minute; one slow hub never holds back the others. */
const addresses = new Map<string, Promise<string | null>>();
const ASK_MS = 4000, RETRY_MS = 60_000;
const addressOf = (hub: string) => {
  let a = addresses.get(hub);
  if (!a) {
    const timed: typeof fetch = (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(ASK_MS) });
    a = readHosted().then(() => describe(hub, timed)).then(oneAddress, () => { setTimeout(() => addresses.delete(hub), RETRY_MS); return null; });
    addresses.set(hub, a);
  }
  return a;
};

/** The hubs the device holds vaults on, in the order of `heldVaults`, each with its one address (T-476). `given`: only
 *  the vaults an applet was given are named; `everyHub`: every hub the device holds a vault on is listed, its vaults
 *  named only when given (Connect: one address per door, which reads no notes). */
export async function heldHubs(given?: (key: string) => boolean, everyHub = false): Promise<HubRow[]> {
  const by = new Map<string, HubRow & { hub: string }>();
  for (const v of listVaults().filter((x) => everyHub || !given || given(x.key))) {
    const hub = originOf(v.issuer);
    const row = by.get(hub) ?? { hub, host: hostOf(v.issuer), address: null, vaults: [] };
    if (!given || given(v.key)) row.vaults.push(v.key);
    by.set(hub, row);
  }
  return Promise.all([...by.values()].map(async ({ hub, ...row }) => ({ ...row, address: await addressOf(hub) })));
}

/** A vault that refuses this device's sign-in, when the hub also refused to refresh it, is no longer reached (its owner
 *  may have ended the share: docs/design/SHARING.md); a refusal while the hub is out of reach stays what it was. */
const noReach = (key: string) => async (e: unknown): Promise<never> => {
  const status = (e as { status?: number })?.status;
  // the refresh the client just tried says it; only when none has failed yet is the hub asked (one refresh)
  if ((e as { name?: string })?.name === "VaultAuthError" && status === 401 && (lastRefreshFailure(key) ?? await signInState(key).catch(() => "unreachable")) === "refused") {
    throw Object.assign(new Error(`no_reach: this device's sign-in to the vault was refused`), { name: "NoReachError" });
  }
  throw e;
};

/** A row of the hub's list as Vault shows it: in force only, what it may do in a word, its types (null: all). */
function reachRow(r: HubGrantRow, self: string | null): ReachRow {
  const types = Object.keys(r.types ?? {});
  const writes = types.some((t) => (r.types[t] ?? []).some((v) => v !== "read"));
  const who = (["person", "agent", "app", "service"] as const).find((k) => k === r.kind) ?? "app";
  // a person the vault is shared with: one row for them and every sign-in of theirs (core T-476 one list)
  const member = r.kind === "person" && r.by === "self" ? { key: typeof r.grantee === "string" ? r.grantee : null, role: r.member?.role ?? (r.admin ? "write" : writes ? "member" : "read") } : null;
  return { id: r.id, name: r.name, who, app: r.app, can: r.admin ? "manage" : r.export ? "backup" : writes ? "change" : "read",
    types: types.length === 0 || types.includes("*") ? null : types.sort(), until: r.expires_at, lastUsed: r.last_used_at, self: !!self && r.client === self,
    ...(member ? { member } : {}), ...(!member && r.person?.name ? { of: r.person.name } : {}) };
}

export function vaultsDeps(opts: { confirm(q: { title: string; body: string; act: string }): Promise<"yes" | "no" | "untapped">; emit(event: string, data: unknown): void; back(): string;
  /** The applet these words serve (its subject): what it manages is held for it alone (vault/manage.ts). */ applet?: string;
  /** The applet's display name (for outbox entries queued via `vaults.queue`). */ appletName?: string;
  /** Navigate the shell (e.g. to Conflict Compare) during a tap. */ go?: (path: string) => void;
  /** Whether a call comes during the person's tap in this applet. */ tapped?: () => boolean;
  /** The shell's own sheet that shows a key's secret once, never handing it to the applet. */ reveal?(k: { name: string; vault: string; token: string; address: string; until: string }): Promise<void>;
  /** Each read made from the kept copies (the vault, the read's path and query as readCache names it). */ read?(vault: string, read: string): void;
  /** The shell's own picker over the applet, during a tap (Import from Notion). */ pick?: VaultsDeps["pick"];
  /** Resolve a picked file handle from `app.pick({ bytes: false })` on this screen. */ files?: (handle: string) => ChosenFile | undefined;
  /** The vaults the applet was given (docs/ACCESS.md proposal 5), by this device's key: every call that names another
   *  is refused, and `list` and `hubs` name none of the others. Asked at each call, so a change of pick holds at once. */
  given: (key: string) => boolean;
  /** The shell's sheet to change which vaults it reaches, during a tap (`vaults.ask`). */ ask?: VaultsDeps["ask"];
  /** Parachute's own Vault (T-476): every vault the person reaches, with the ones they hid marked, and during a tap of
   *  theirs (`tapped`) a vault hidden or shown, or one not held opened for reading. */
  lists?: { tapped: () => boolean; /** to a shell screen (New vault) */ go?: (path: string) => void };
  /** Parachute's own Connect (T-476): every hub the device holds a vault on, for its one address. */
  everyHub?: boolean;
  /** The vault the applet runs in (its record's): `list` marks it `here`, so an applet held to one vault of several
   *  knows which it works in (T-568). */
  here?: string;
  /** Open the shared shell-owned full-screen Media Viewer for verified attachments. */
  view?: (session: MediaViewerSession) => void }): VaultsDeps {
  // a vault it wasn't given is refused as one this device doesn't hold: here too, under the module's own check
  const rec = (key: string): VaultRecord => {
    if (!opts.given(key)) throw new Error(NOT_GIVEN);
    return held(key);
  };
  const req = (key: string) => clientFor(rec(key)) as unknown as VaultClient & Requesting;
  const applet = opts.applet ?? "";
  const doorOf = (key: string): Promise<"records" | "notes"> => {
    let d = doors.get(key);
    if (!d) {
      // the answer kept from before, when there is one (a hub doesn't lose its door): no ask before the first read
      d = (keptClientFor(rec(key)) as unknown as VaultClient & Requesting).request("/api/records?limit=1").then(() => "records" as const, (e: unknown) => {
        // only "no such route" says there is no door; anything else is asked again next time
        if ((e as { status?: number })?.status === 404 || (e as { name?: string })?.name === "VaultNotFoundError") return "notes" as const;
        doors.delete(key);
        return noReach(key)(e);
      });
      doors.set(key, d);
    }
    return d;
  };
  // what the vault's reads already found out (shape.ts), else its engine asked: null when it doesn't answer
  const shapeOfKey = async (key: string) => shapeKnown(`${vaultUrlOf(rec(key))}/api`)
    ?? req(key).request("/api/vault").then((v) => shapeOfVersion((v as { schema_version?: unknown } | null)?.schema_version), () => null);
  return {
    ...(opts.pick ? { pick: opts.pick } : {}),
    ...(opts.files ? { files: opts.files } : {}),
    attachFile: (key, id, chosen, progress, closed) => {
      const v = rec(key);
      return vaultDeps(clientFor(v), keptClientFor(v)).upload!(id, chosen, progress, closed);
    },
    shape: shapeOfKey,
    ...(opts.ask ? { ask: opts.ask } : {}),
    list: () => heldVaults(opts.given, opts.lists ? hiddenNow() : undefined).map((v) => (v.key === opts.here ? { ...v, here: true } : v)),
    hubs: () => heldHubs(opts.given, !!opts.everyHub),
    ...(opts.lists ? ((l) => ({
      // what the person hid, read before the list is given (signed in the main vault, or kept on this device)
      listed: async () => { tellMain(homeVault()); return heldVaults(opts.given, shownHidden(await readHidden().catch(() => hiddenNow()))).map((v) => (v.key === opts.here ? { ...v, here: true } : v)); },
      // the list was shown at once with what this device kept: true when the read under way then changed what is hidden
      settled: () => hiddenSettled(),
      // (asked as the list shows: a vault made elsewhere a moment ago is found then, and told to the list: AppletScreen)
      others: async () => { void relistVaults(Date.now(), SOON_MS); return otherVaults(await readHidden().catch(() => hiddenNow())); },
      hide: async (ref: string, hidden: boolean) => {
        if (!l.tapped()) throw notTapped();
        const i = ref.indexOf(" ");
        if (i < 1) throw new Error("That isn't a vault.");
        await setHidden({ hub: ref.slice(0, i), vault: ref.slice(i + 1) }, hidden);
      },
      // what the person says of a vault for their AI: its line, kept by the vault's door (vault/words.ts)
      words: async (key: string) => readWords(rec(key)),
      say: async (key: string, line: string) => {
        if (!l.tapped()) throw notTapped();
        return sayLine(rec(key), line);
      },
      newVault: async (share?: { vault: string; folder: string }) => {
        if (!l.tapped()) throw notTapped();
        const to = share ? `/vaults/new?${new URLSearchParams({ share: share.vault, folder: share.folder })}` : "/vaults/new";
        if (l.go) l.go(to); else await goTo(to);
      },
      moves: { tapped: l.tapped },
      openOther: async (ref: string) => {
        if (!l.tapped()) throw notTapped();
        await goTo(await openOtherVault(ref, opts.back()));
      },
    }))(opts.lists) : {}),
    // this device's Parachute signed in as an app: its writes are its key's, named for this client id (core keys.ts)
    self: (key) => (opts.given(key) ? findVault(key)?.clientId ?? null : null),
    // the person's own account on that hub: the sign-in's subject (a write for it, by no named key, is theirs)
    account: (key) => { const v = opts.given(key) ? findVault(key) : null; return v ? userOf(v.accessToken) : null; },
    // never from the browser's cache: the hub sends ETag and Last-Modified with no Cache-Control, so a browser may reuse a
    // read of a moment ago (heuristic freshness), and a record just changed would read as it was
    // a read as the hub has it now, kept for the screens that may show it from the copy (vault/readCache.ts); a change
    // goes as it is
    request: (key, method, path, body) => (method === "GET" ? (keptClientFor(rec(key)) as unknown as VaultClient & Requesting).request(`/api${path}`, { method, cache: "reload" })
      : req(key).request(`/api${path}`, { method, cache: "no-store", ...(body === undefined ? {} : { body: JSON.stringify(body) }) })).catch(noReach(key)),
    upload: async (key, name, bytes, mimeType) => {
      const up = await clientFor(rec(key)).uploadStorageFile(new File([new Uint8Array(bytes)], bareName(name), { type: mimeType })).catch(noReach(key));
      return { path: up.path, mimeType: up.mimeType ?? mimeType };
    },
    // a file attached to a record (vaults.ts `file` checks it is one), with this device's sign-in
    file: (key, path) => clientFor(rec(key)).fetchAttachmentBlob(`/api/storage/${path.split("/").map(encodeURIComponent).join("/")}`).catch(noReach(key)),
    view: opts.view ?? openMediaViewer,
    // what a screen shows: from the copy kept of the read at once, the hub asked behind it (vault/readCache.ts)
    // a record for what shows, from the copy kept of it (vault/readCache.ts): only for an applet that redraws when told
    ...(opts.read ? { read: (key: string, path: string) => {
      const r = rec(key);
      // the read as the client asks it (its address without a trailing slash, then /api…), so it is named as onFresh names it
      try { const u = new URL(`${vaultUrlOf(r).replace(/\/+$/, "")}/api${path}`); opts.read?.(key, `${u.pathname}${u.search}`); } catch { /* not a URL */ }
      return (keptClientFor(r) as unknown as VaultClient & Requesting).request(`/api${path}`, { cache: "no-store" }).catch(noReach(key));
    } } : {}),
    // a read answered from its kept copy when the hub can't be reached: what a write kept for later is judged on offline
    kept: (key: string, path: string) => (keptClientFor(rec(key)) as unknown as VaultClient & Requesting).request(`/api${path}`, { cache: "no-store" }).catch(noReach(key)),
    door: doorOf,
    watch(key, type, on: (e: WatchEvent) => void) {
      if (!opts.given(key)) throw new Error(NOT_GIVEN);
      try {
        // the live query sends what matches now first (the hub ignores `limit` there: the whole type, or the whole
        // vault, without bodies), then every change; only the changes go on to the applet, plus diffs on a reconnect snapshot
        const seen = new Map<string, string>();
        let first = true;
        return wakeful(() => clientFor(rec(key)).subscribe({ ...(type ? { tag: type } : {}), includeContent: false } as never, {
          onSnapshot: (notes: unknown) => {
            const list = Array.isArray(notes) ? notes as { id?: unknown; updatedAt?: unknown }[] : [];
            const next = new Map<string, string>();
            for (const n of list) {
              if (!n || typeof n.id !== "string") continue;
              const at = typeof n.updatedAt === "string" ? n.updatedAt : "";
              next.set(n.id, at);
              if (!first && seen.get(n.id) !== at) on({ upsert: n as never });
            }
            if (!first) {
              for (const id of seen.keys()) if (!next.has(id)) on({ remove: id });
            }
            seen.clear();
            for (const [id, at] of next) seen.set(id, at);
            first = false;
          },
          onUpsert: (n: unknown) => {
            const r = n as { id?: unknown; updatedAt?: unknown } | null;
            if (r && typeof r.id === "string") seen.set(r.id, typeof r.updatedAt === "string" ? r.updatedAt : "");
            on({ upsert: n as never });
          },
          onRemove: (id: string) => { seen.delete(id); on({ remove: id }); },
        }));
      } catch { return () => {}; }
    },
    async access(key): Promise<AccessRow> {
      const v = rec(key);
      const grants = deviceGrants();
      if (appletsNow(v.key)?.state !== "ok") await refreshApplets(v).catch(() => false);
      const read = appletsNow(v.key);
      const applets = grants.subjects().filter((s) => s.startsWith(subjectOf(v.key, ""))).map((s) => {
        const id = s.slice(subjectOf(v.key, "").length);
        const e = read?.state === "ok" ? read.found.entries.find((x) => x.noteId === id) : undefined;
        return { noteId: id, name: e?.manifest.name ?? "An applet no longer in the vault", glyph: e?.manifest.glyph ?? "◇", since: grants.record(s)?.grantedAt || null, changes: e ? appletLevel(e.manifest) === "write" : false };
      });
      return { level: heldLevel(v), mine: isMine(v), home: homeVault()?.key === v.key, hub: originOf(v.issuer), connector: connectorAddress(v), applets };
    },
    async applets(key) {
      const v = rec(key);
      // read again each time: an applet an AI just wrote is what the person is looking for
      await refreshApplets(v).catch(() => false);
      const read = appletsNow(v.key);
      const grants = deviceGrants();
      return read?.state === "ok" ? read.found.entries.map((e) => {
        const copy = officialCopyOf(e.manifest.id);
        return { id: e.noteId, name: e.manifest.name, glyph: e.manifest.glyph, href: `/v/${encodeURIComponent(v.key)}/a/${encodeURIComponent(e.noteId)}`,
          allowed: grants.status(subjectOf(v.key, e.noteId), e.keys.scope, e.keys.html) === "ok", ...(copy ? { copyOf: copy.shown } : {}), ...(e.files?.length ? { files: e.files } : {}) };
      }) : [];
    },
    async revoke(key, noteId) {
      const v = rec(key);
      const subject = subjectOf(v.key, noteId);
      const read = appletsNow(v.key);
      const e = read?.state === "ok" ? read.found.entries.find((x) => x.noteId === noteId) : undefined;
      // as Settings' Revoke: the signed approval taken back where the key is, the grant, what it saved here
      await takeBack(v, noteId, e?.manifest.name ?? "this applet", e?.manifest.id ?? null).catch(() => null);
      deviceGrants().revoke(subject);
      // the vaults it was given on this device go with it (a pick kept here, where approvals aren't checked)
      if (e) setDevicePick(dOf(approvalSubjectOf(v, noteId, e.manifest.id)), null);
      forgetSaved(subject);
      void revokeAppletKept(subject).catch(() => {});
      await giveBack(v.key, opts.back());
    },
    async reach(key) {
      const v = rec(key);
      // a hub without the list: nothing to manage here (Sharing keeps the hub's own line)
      if (!(await hubLists(v))) return false;
      if (!manageHeld(v, applet)) return null;
      try {
        return (await listReach(v, applet)).filter((r) => r.state === "in_force").map((r) => reachRow(r, v.clientId ?? null));
      } catch (e) {
        if (e instanceof ManageEndedError) return null;
        throw e;
      }
    },
    async manage(key, record) {
      const v = rec(key);
      const back = new URL(opts.back(), window.location.origin);
      back.searchParams.set("vault", key);
      if (record) {
        // never ask the hub for a vault's admin where working rules can't be written with it (an older door)
        if (!(await readWorkingRules(v).catch(() => null))) throw new Error("This vault's Parachute doesn't keep working rules yet.");
        // back to this record's "Use as working rules" review panel (T-641 A2)
        back.searchParams.set("record", record);
        back.searchParams.set("show", "rules");
      } else {
        // never ask the hub for a vault's admin where nothing could be read with it
        if (!(await hubLists(v))) throw new Error("This vault's Parachute has no list of who reaches it.");
        // back to this vault's Sharing (Vault reads `show`), where the person asked
        back.searchParams.delete("record");
        back.searchParams.set("show", "sharing");
      }
      await goTo(await askManage(v, `${back.pathname}${back.search}`, applet));
    },
    async workingRules(key) {
      const v = rec(key);
      const snap = await readWorkingRules(v).catch(noReach(key));
      return { supported: snap !== null, rev: snap?.rev ?? null, count: snap?.count ?? 0, skills: snap?.skills ?? [], managing: !!manageHeld(v, applet) };
    },
    async useAsWorkingRules(key, opts) {
      const v = rec(key);
      // marked written on any answer from the hub (a refusal or a 5xx may follow a change), not when it reached no one
      let out: Awaited<ReturnType<typeof promoteWorkingRule>>;
      try { out = await promoteWorkingRule(v, applet, await doorOf(key), opts); } catch (e) { if (!reachedNoOne(e)) markWritten(v.key); throw e; }
      markWritten(v.key);
      return out;
    },
    async giveKey(key, k) {
      const v = rec(key);
      const made = await makeKey(v, applet, k);
      return { name: made.name, token: made.token, until: made.expires_at, types: made.types ?? null, address: connectorAddress(v) };
    },
    async endReach(key, id) {
      await endReach(rec(key), applet, id);
    },
    stopManaging(key) {
      const v = findVault(key);
      if (v && manageHeld(v, applet)) endManage(v);
    },
    ...(opts.reveal ? { reveal: opts.reveal } : {}),
    async readOnly(key) {
      const v = rec(key);
      forgetOwnWrite(v);
      await giveBack(v.key, opts.back());
    },
    // sharing with people (docs/design/SHARING.md; vault/sharing.ts)
    names: (key, bys) => (opts.given(key) ? vaultNames(key, bys) : Promise.reject(new Error(NOT_GIVEN))),
    knownNames: (key, bys) => (opts.given(key) ? knownNames(key, bys) : {}),
    people: (key) => vaultPeople(rec(key)),
    invite: (key, name, from, by) => inviteTo(rec(key), name, from, by),
    leave: async (key) => {
      const v = rec(key);
      // leaving discards what hasn't reached it from here: said first, never dropped unasked (shell/Outbox.tsx)
      await deviceOutbox().ready();
      const waiting = unsentFor(v.key).length;
      if (waiting) throw new Error(`${waiting === 1 ? "One thing you wrote hasn't" : `${waiting} things you wrote haven't`} reached ${v.vault} yet. Send or discard ${waiting === 1 ? "it" : "them"} under Waiting to send, then leave.`);
      // and a note begun for it and not saved (vault/drafts.ts): leaving would remove it from this device unasked
      const ds = await draftsFor(v.key, { known: true }).catch(() => { throw new Error("Parachute couldn't check this device for notes not saved yet. Try again."); });
      if (ds.length) throw new Error(leaveRefusal(v.vault, ds));
      const left = await leaveVault(v);
      // the vault's sign-in ended at Cloud with the membership: it is off this device too, with all it left here
      if (left) await signOutVault(v);
      return left;
    },
    copy: async (key) => { const v = rec(key); await downloadVault(v, "copy", `${v.vault}.tar`); },
    takeBack: (key, id) => takeBackInvite(rec(key), id),
    end: (key, pubkey) => endAccess(rec(key), pubkey),
    outbox: (() => {
      const store = deviceOutbox();
      void store.ready().catch(() => {});
      const rowOf = (i: OutboxItem): VaultsQueuedRow => {
        const rid = recordingIdsOf(i)[0];
        const fileBlob = i.kind === "attach" ? (i.blobs ?? []).find((b): b is Extract<OutboxBlob, { key: string }> => "key" in b) : undefined;
        const fallbackName = fileBlob ? `${fileBlob.type.startsWith("audio/") ? "voice" : "file"}${extensionFor(fileBlob.type) ? `.${extensionFor(fileBlob.type)}` : ""}` : "";
        const shownName = fileBlob ? (fileBlob.name ? bareName(fileBlob.name) : fallbackName) : "";
        return {
          id: i.id,
          vault: i.vault.key,
          record: i.record,
          kind: i.kind === "create" ? "create" : i.kind === "attach" ? "attach" : "change",
          path: i.result?.path ?? i.payload.path ?? null,
          ...(i.payload.body !== undefined ? { body: i.payload.body } : {}),
          state: i.state,
          madeAt: i.madeAt,
          last: i.last ?? null,
          ...(rid ? { recording: rid } : {}),
          ...(fileBlob ? {
            attachment: {
              name: shownName,
              type: fileBlob.type,
              kind: fileKind({ mimeType: fileBlob.type, name: shownName }),
              size: fileBlob.size,
              ...(fileBlob.width !== undefined ? { width: fileBlob.width } : {}),
              ...(fileBlob.height !== undefined ? { height: fileBlob.height } : {}),
              ...(fileBlob.seconds !== undefined ? { seconds: fileBlob.seconds } : {}),
            },
          } : {}),
          ...(i.copy ? { copy: i.copy } : {}),
        };
      };
      const ownCreate = (vault: string, id: string) => (applet ? store.all().find((i) => i.vault.key === vault && i.kind === "create" && i.record === id && i.state !== "done" && i.subject.kind === "applet" && i.subject.subject === applet) ?? null : null);
      const list = (vault?: string): VaultsQueuedRow[] => {
        const now = Date.now();
        return store.all()
          .filter((i) => (vault ? i.vault.key === vault : opts.given(i.vault.key))
            && (i.state !== "done" || now - Date.parse(i.doneAt ?? i.madeAt) < DONE_KEEP_MS))
          .map(rowOf);
      };
      return {
        async queue(vault, w) {
          const v = rec(vault);
          const scope = applet ? deviceGrants().record(applet)?.scope : undefined;
          const who = applet
            ? { kind: "applet" as const, subject: applet, name: opts.appletName ?? "Parachute", create: [] as string[], update: [] as string[], ...(scope !== undefined ? { scope } : {}), vaults: true as const }
            : { kind: "shell" as const, name: "Parachute" };
          if (w.kind === "create") {
            const item = await queueWrite(v, who, {
              kind: "create",
              madeAt: w.madeAt,
              after: w.after,
              payload: { path: w.path, body: w.body, tags: w.tags, ...(w.types.length ? { types: w.types } : {}), ...(w.fields && Object.keys(w.fields).length ? { fields: w.fields } : {}), naming: "time" },
            }, store);
            return rowOf(item);
          }
          if (w.kind === "attach") {
            const pending = ownCreate(v.key, w.id);
            const path = w.path ?? pending?.payload.path;
            const item = await queueWrite(v, who, {
              kind: "attach",
              record: w.id,
              after: [...new Set([...w.after, ...(pending ? [pending.id] : [])])],
              payload: path ? { path } : {},
              staged: [{
                key: "file",
                bytes: w.bytes,
                type: w.type,
                ...(w.name !== undefined ? { name: w.name } : {}),
                ...(w.width !== undefined ? { width: w.width } : {}),
                ...(w.height !== undefined ? { height: w.height } : {}),
              }],
            }, store);
            return rowOf(item);
          }
          const payload = {
            ...(w.body !== undefined ? { body: w.body } : {}),
            ...(w.fields ? { fields: w.fields } : {}),
            ...(w.tags ? { tags: w.tags } : {}),
            ...(w.types ? { types: w.types } : {}),
          };
          const pending = ownCreate(v.key, w.id);
          if (pending) {
            const merged = await changeQueuedCreate(pending, payload, store);
            if (merged) return rowOf(merged);
          }
          const item = await queueWrite(v, who, {
            kind: "change",
            record: w.id,
            after: [...new Set([...w.after, ...(pending ? [pending.id] : [])])],
            payload: { ...payload, ...(w.path ? { path: w.path } : {}), ...(w.base ? { base: w.base } : {}) },
          }, store);
          return rowOf(item);
        },
        ready: () => store.ready(),
        ownCreate: (vault, id) => { const p = ownCreate(vault, id); return p ? { path: p.payload.path ?? "" } : null; },
        list,
        subscribe(cb) {
          let last = "";
          return store.subscribe(() => { const now = JSON.stringify(list()); if (now !== last) { last = now; cb(); } });
        },
      };
    })(),
    ...(opts.go || opts.lists?.go ? {
      openCompare: async (vault: string, itemId: string) => {
        rec(vault);
        const tapped = opts.tapped ?? opts.lists?.tapped;
        if (tapped && !tapped()) throw notTapped();
        const store = deviceOutbox();
        await store.ready().catch(() => {});
        const it = store.get(itemId);
        if (!it || it.vault.key !== vault || it.state !== "conflict" || !it.copy) throw new Error("no such conflict copy");
        const go = opts.go ?? opts.lists!.go!;
        go(`/v/${encodeURIComponent(vault)}/compare/${encodeURIComponent(itemId)}`);
      },
    } : {}),
    confirm: opts.confirm,
    emit: opts.emit,
    mediaCache: deviceMediaCache(),
  };
}
