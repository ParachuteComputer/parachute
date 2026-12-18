// Notifications while Parachute is closed (docs/design/KEYRING.md, docs/design/SERVICES.md "Notifications through an
// open push service"): the list of what allowed applets asked for, handed to the native side (src-tauri/src/notify.rs),
// then each applet's push gateway registered through Rust (`push_register` signs it with that gateway's own endpoint and
// push keys, one UnifiedPush instance per gateway; this side never sees a signature),
// and the gateways of grants that went unregistered. Made again when the app starts, when it comes back to the front,
// and whenever a grant is made or revoked. Only allowed applets of the person's own vaults count, and only `from` keys
// the device trusts. Beside the relay list, its own list of senders (services/senders.ts): doors and vault homes, each
// registered with the detail this device lets through.
import { npubDecode } from "./npub";
import { keyringNow } from "./keyring";
import { knownHubs } from "./hubs";
import { inShell } from "../vault/oauth";
import { findVault, listVaults } from "../vault/store";
import { clientFor, withCurrentToken } from "../vault/client";
import { isMine } from "../vault/whose";
import { readApplets, type Read } from "../applet/useApplets";
import { deviceGrants, subjectOf, type GrantStatus } from "../applet/grants";
import type { KeyringStatus } from "./native";
import { originOf, type VaultRecord } from "../vault/store";
import { gidOf } from "./signals";
import { capDetail, doorSendersFrom, homesOf, hubDeviceBody, hubDeviceOf, hubFresh, hubKey, hubSender, hubsKept, hubTest, isDetail, keepHubs, MAX_SENDERS,
  type Detail, type DoorSender, type Endpoint, type HubFetch, type HubKept, type Sender, type TestOutcome } from "./senders";

export type NotifyEntry = {
  relay: string; me: string; rooms: string[] | null; mentions: boolean; from: string[]; subject: string; name: string;
  gateway?: string; names?: Record<string, string>;
};

/** The list from what was read, or null when anything couldn't be read (the key, or any of the person's vaults): a sync
 *  then sends nothing, since an empty list would stop every notification. Pure. */
export function entriesFrom(k: KeyringStatus | null, reads: readonly { key: string; read: Read | null }[], status: (subject: string, scope: string, html: string) => GrantStatus): NotifyEntry[] | null {
  if (!k) return null;
  const me = npubDecode(k.everyday);
  if (!me || reads.some((r) => !r.read)) return null;
  const out: NotifyEntry[] = [];
  for (const { key, read } of reads) {
    for (const e of read!.entries) {
      if (status(subjectOf(key, e.noteId), e.keys.scope, e.keys.html) !== "ok") continue;
      for (const s of e.services) {
        if (s.kind !== "nostr-relay" || !s.notify) continue;
        out.push({ relay: s.url, me, rooms: s.rooms?.map((r) => r.id) ?? null, mentions: s.notify.mentions, from: s.notify.from.filter((h) => k.approvers.some((a) => a.pubkey === h)),
          subject: `/v/${encodeURIComponent(key)}/a/${encodeURIComponent(e.noteId)}`, name: e.manifest.name,
          ...(s.notify.gateway ? { gateway: s.notify.gateway } : {}),
          ...(s.rooms?.length ? { names: Object.fromEntries(s.rooms.map((r) => [r.id, r.name])) } : {}) });
      }
    }
  }
  return out.slice(0, 8);
}

/** An allowed applet's signal that sends its count to a gateway (applet/signals.ts), as notify.rs `SignalEntry` keeps
 *  it: the opaque id and signal the gateway knows, and what the phone shows for a push of it. */
export type SignalEntry = { gid: string; signal: string; gateway: string; me: string; subject: string; name: string; label: string; relay?: string; rooms?: string[] | null };

/** The signals with a gateway, from what was read (the person's own vaults only). */
export async function signalEntriesFrom(me: string, reads: readonly { rec: VaultRecord; read: Read | null }[], status: (subject: string, scope: string, html: string) => GrantStatus): Promise<SignalEntry[]> {
  const out: SignalEntry[] = [];
  for (const { rec, read } of reads) {
    for (const e of read?.entries ?? []) {
      if (!e.signals?.length || status(subjectOf(rec.key, e.noteId), e.keys.scope, e.keys.html) !== "ok") continue;
      const gid = await gidOf(originOf(rec.issuer), rec.vault, e.noteId);
      for (const s of e.signals) {
        if (!s.via) continue;
        const relay = s.from.kind === "relay" ? e.services.find((v) => v.id === (s.from as { service: string }).service) : undefined;
        out.push({ gid, signal: s.id, gateway: s.via, me, subject: `/v/${encodeURIComponent(rec.key)}/a/${encodeURIComponent(e.noteId)}`, name: e.manifest.name, label: s.name,
          ...(relay?.kind === "nostr-relay" ? { relay: relay.url, rooms: relay.rooms?.map((r) => r.id) ?? null } : {}) });
      }
    }
  }
  return out.slice(0, 32);
}

/** What allowed applets of the person's own vaults ask for (null when something couldn't be read), and the vaults that
 *  couldn't be read. */
export async function notifyEntries(): Promise<{ entries: NotifyEntry[] | null; signals: SignalEntry[]; doors: DoorSender[]; me: string | null; unread: string[]; noKey: boolean }> {
  const k = await keyringNow(true);
  // read as the applet screen keys them (refreshApplets): with the vault record, so an applet that imports a component
  // (Rooms and an area import Room) hashes with its imports and its grant reads as allowed
  const reads = await Promise.all(listVaults().filter((rec) => isMine(rec)).map(async (rec) => ({ key: rec.key, name: rec.vault, rec, read: await readApplets(clientFor(rec), rec.key, false, rec).catch(() => null) })));
  const g = deviceGrants();
  const status = (subject: string, scope: string, html: string) => g.status(subject, scope, html);
  const me = k ? npubDecode(k.everyday) : null;
  return { entries: entriesFrom(k, reads, status), signals: me ? await signalEntriesFrom(me, reads, status) : [], doors: me ? await doorSendersFrom(me, reads, status) : [], me,
    unread: reads.filter((r) => !r.read).map((r) => r.name), noKey: !k || !me };
}

/** How the last bringing-up-to-date went, for Settings: vaults it couldn't read (then nothing was handed on), how many
 *  applets ask to tell the person something, and each gateway that didn't take this phone, with why. `off`: applets ask,
 *  and the phone's notifications for Parachute are off (the person said no to the one question, or turned them off
 *  since): Settings says so and opens the phone's switch, since Parachute never asks again by itself. */
export type NotifyOutcome = { unread: string[]; noKey: boolean; asking: number; failed: { gateway: string; why: string }[]; error?: string; off?: boolean };
let outcome: NotifyOutcome | null = null;
const outcomeListeners = new Set<() => void>();
export const notifyOutcome = () => outcome;
export function onNotifyOutcome(f: () => void): () => void { outcomeListeners.add(f); return () => { outcomeListeners.delete(f); }; }
const said = (e: unknown) => (e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : String(e));

/** What Settings says about it, a line each, none twice. Pure. */
export function outcomeLines(o: NotifyOutcome | null, host: (url: string) => string): string[] {
  if (!o) return [];
  if (o.noKey) return ["Couldn't read this device's key just now, so notifications weren't updated."];
  if (o.unread.length) return [`Couldn't reach ${o.unread.join(", ")} just now, so notifications weren't updated. Parachute tries again when you come back to it.`];
  const lines = [
    ...(o.error ? [`Notifications weren't updated: ${o.error}`] : []),
    ...(o.asking || o.error ? [] : ["No applet asks to tell you anything yet. Rooms does once you allow it."]),
    ...o.failed.map((f) => `Couldn't register with ${host(f.gateway)}: ${f.why}`),
  ];
  return [...new Set(lines)];
}

export type PushStatus = {
  /** How much a notification on this phone may say (PushV2.kt holds every push to it; "sender" until the person picks). */
  detail?: Detail;
  /** When a push from each sender origin last arrived on this phone (seconds), for Send test. */
  heard?: Record<string, number>;
  /** The doors Rust registered with (notify.rs `DoorKept`). */
  doors?: { gateway: string }[];
  /** The senders Rust holds now (the last `notify_senders`): Settings lists them, with Send test. */
  senders?: Sender[];
  available: boolean;
  /** Installed UnifiedPush distributors (package names) and the one in use. */
  distributors?: { id: string; name: string }[];
  distributor?: string | null;
  /** Some gateway's push instance has an endpoint (each gateway gets its own, asked for when it registers). */
  endpoint?: boolean;
  /** Parachute's own connection for what no push service delivers: on unless the person turned it off. */
  fallback?: boolean;
  /** How many applets' asks the own connection is serving now (0: it isn't running). */
  listening?: number;
  registered?: { gateway: string; relay: string }[];
};

/** What to register and unregister: each (gateway, relay) the list names, and each one registered that it no longer
 *  names. Pure. */
export function pushPlan(entries: readonly NotifyEntry[], registered: readonly { gateway: string; relay: string }[]) {
  const want = new Map<string, { gateway: string; relay: string }>();
  for (const e of entries) if (e.gateway && (e.mentions || e.from.length)) want.set(`${e.gateway} ${e.relay}`, { gateway: e.gateway, relay: e.relay });
  const drop = registered.filter((r) => !want.has(`${r.gateway} ${r.relay}`));
  return { register: [...want.values()], unregister: drop };
}

/** The registrations to make: with a push service in use, all of them; none without one (Parachute's own connection then
 *  serves the applets, and a registration would only fail). A distributor first: with none chosen and only one
 *  installed, that one (`setup`; with several, the person picks in Settings: no chooser pops up on its own). Each
 *  gateway's endpoint is asked of the distributor when that gateway registers. */
export async function toRegister<T>(want: readonly T[], status: Pick<PushStatus, "distributors" | "distributor">, setup: () => Promise<unknown>): Promise<T[]> {
  if (!want.length) return [];
  if (status.distributors?.some((d) => d.id === status.distributor)) return [...want];
  if (status.distributors?.length === 1 && await setup().then(() => true, () => false)) return [...want];
  return [];
}

/** How many ask to tell the person something: the relay list's applets, and every door and vault home. Pure. */
export const askingCount = (entries: readonly unknown[] | null, senders: readonly Sender[]) => (entries?.length ?? 0) + senders.length;

/** A vault's sign-in for its hub's account routes (as vault/words.ts asks). */
const hubFetch: HubFetch = (rec, path, init) => withCurrentToken(rec.key, fetch)(`${originOf(rec.issuer)}${path}`, {
  method: init?.method ?? "GET", cache: "no-store",
  headers: { Authorization: `Bearer ${findVault(rec.key)?.accessToken ?? rec.accessToken}`, ...(init?.body !== undefined ? { "content-type": "application/json" } : {}) },
  ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
});

/** This phone's label at a vault home (its device list). */
const LABEL = "Parachute on Android";

/** Register this phone with each vault home that pushes (its endpoint for that home's instance, sealed to with the
 *  home's VAPID key), and remove it from homes no longer there. The kept list after. */
export type Home = { origin: string; rec: VaultRecord; sender: Sender & { kind: "hub" }; held?: boolean };
export async function syncHomes(homes: readonly Home[], detail: Detail, pushOn: boolean,
  endpointOf: (gateway: string) => Promise<Endpoint>, f: HubFetch, kept: HubKept[], now: number, failed: NotifyOutcome["failed"], hold: ReadonlySet<string> = new Set()): Promise<HubKept[]> {
  const out: HubKept[] = [];
  for (const h of homes) {
    const k = kept.find((x) => x.origin === h.origin);
    // without a push service, or a home that couldn't be asked just now (`held`): its registration stands as it was
    if (!pushOn || h.held) { if (k) out.push(k); continue; }
    try {
      const ep = await endpointOf(h.sender.gateway);
      const body = hubDeviceBody(ep, h.sender.key_id, capDetail(detail, h.sender.detail_ceiling), LABEL);
      const hash = JSON.stringify(body);
      const key = { key_id: h.sender.key_id, vapid: h.sender.vapid, account_id: h.sender.account_id };
      if (k && hubFresh(k, ep.endpoint, hash, now)) { out.push({ ...k, key }); continue; }
      const res = await f(h.rec, "/account/push/devices", { method: "POST", body });
      const dev = res.ok ? hubDeviceOf(await res.json().catch(() => null)) : null;
      if (!dev) { failed.push({ gateway: h.sender.gateway, why: res.ok ? "its answer had no device id." : `it answered ${res.status}.` }); if (k) out.push(k); continue; }
      // the registration before this one (another endpoint, another detail, a week old) goes once the new one is in,
      // so the home never keeps pushing to it with what it said then
      if (k && k.id !== dev.id) await f(h.rec, `/account/push/devices/${encodeURIComponent(k.id)}`, { method: "DELETE" }).catch(() => null);
      out.push({ origin: h.origin, id: dev.id, endpoint: ep.endpoint, hash, at: now, key });
    } catch (e) {
      failed.push({ gateway: h.sender.gateway, why: said(e) });
      if (k) out.push(k);
    }
  }
  // homes gone (no key now, or no vault there): their registrations go, where a vault there can still ask
  for (const k of kept) {
    if (out.some((x) => x.origin === k.origin)) continue;
    // couldn't be asked just now (and nothing kept to keep it a sender): its registration stays until a real answer
    if (hold.has(k.origin)) { out.push(k); continue; }
    const rec = listVaults().find((r) => isMine(r) && originOf(r.issuer) === k.origin);
    if (rec && !homes.some((h) => h.origin === k.origin)) await f(rec, `/account/push/devices/${encodeURIComponent(k.id)}`, { method: "DELETE" }).catch(() => null);
  }
  return out;
}

/** Send test (Settings): ask one sender to push to this phone now. A door through Rust (`push_door`, signed); a vault
 *  home with the vault's sign-in. */
export async function sendTest(s: Sender, detail: Detail): Promise<TestOutcome> {
  if (s.kind === "door") {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<TestOutcome>("push_door", { gateway: s.gateway, op: "test", detail, hubs: knownHubs() }).catch((e: unknown) => ({ status: "unreachable" as const, reason: said(e) }));
  }
  const k = hubsKept().find((x) => x.origin === s.origin);
  const rec = listVaults().find((r) => isMine(r) && originOf(r.issuer) === s.origin);
  if (!k || !rec) return { status: "refused", reason: "This phone isn't registered there yet." };
  return hubTest(rec, k.id, hubFetch);
}

let running: Promise<void> | null = null;
/** Hand the list to the native side, then bring the gateways in line (or renew browser Web Push when already turned on).
 *  A second call while one runs waits for it, then runs. */
export function syncNotify(): Promise<void> {
  if (!inShell()) {
    return import("./webPush").then((w) => w.syncWebPush()).catch(() => {});
  }
  const go = async () => {
    const failed: NotifyOutcome["failed"] = [];
    let read: Awaited<ReturnType<typeof notifyEntries>> | null = null;
    let off = false;
    let senders: Sender[] = [];
    const told = (error?: string) => {
      outcome = { unread: read?.unread ?? [], noKey: read?.noKey ?? false, asking: askingCount(read?.entries ?? null, senders.length ? senders : read?.doors ?? []), failed,
        ...(error ? { error } : {}), ...(off ? { off } : {}) };
      outcomeListeners.forEach((f) => f());
    };
    try {
      read = await notifyEntries();
      const entries = read.entries;
      if (!entries) { told(); return; } // something couldn't be read: the native side keeps the last list
      const { invoke } = await import("@tauri-apps/api/core");
      // Android asks for the permission once, the first time an applet asks (notify.rs `take_ask`); after that its answer
      // only shows here
      // `on`: what Rust kept still asks something (it drops `from` keys this device doesn't trust)
      const set = await invoke<{ permission?: boolean; on?: boolean } | null>("notify_set", { entries, signals: read.signals });
      off = set?.on === true && set.permission === false;
      // the shell sends counts only for signals on the list just set: now they can go
      void import("./signals").then((s) => s.exchange());
      const status = await invoke<PushStatus>("push_status");
      if (!status.available) { senders = read.doors; told(); return; }
      // the senders: each door, and each vault home of the person's own vaults that pushes (an older hub says nothing)
      const kept = hubsKept();
      const unasked = new Set<string>();
      const asked: (Home | null)[] = read.me ? await Promise.all(homesOf(listVaults().filter((r) => isMine(r))).map(async (h): Promise<Home | null> => {
        const key = await hubKey(h.rec, hubFetch);
        const k = kept.find((x) => x.origin === h.origin);
        if (key === "none") return null;
        if (key === "unknown") unasked.add(h.origin);
        // couldn't ask just now: the home stays a sender, with the key kept at its last registration
        if (key === "unknown") return k?.key ? { ...h, sender: hubSender(h.origin, k.key, read!.me!, k), held: true } : null;
        return { ...h, sender: hubSender(h.origin, key, read!.me!, k) };
      })) : [];
      const wanted = [...read.doors, ...asked.filter((h) => h !== null).map((h) => h.sender)].slice(0, MAX_SENDERS);
      // their own list, beside the relay list (never in it): Rust checks it, hands it to the phone, and answers what it
      // kept; only those are registered and counted
      const held = await invoke<{ permission?: boolean; senders?: Sender[] } | null>("notify_senders", { senders: wanted });
      senders = Array.isArray(held?.senders) ? held.senders : wanted;
      off = off || (senders.length > 0 && held?.permission === false);
      const homes = asked.filter((h): h is Home => h !== null && senders.some((s) => s.gateway === h.sender.gateway));
      const plan = pushPlan(entries, status.registered ?? []);
      const pushOn = (await toRegister(plan.register.length || senders.length ? [true] : [], status, () => invoke("push_setup", {}))).length > 0;
      const register = pushOn ? plan.register : [];
      const detail: Detail = isDetail(status.detail) ? status.detail : "sender";
      const hubs = knownHubs();
      for (const r of plan.unregister) await invoke("push_register", { ...r, op: "unregister", hubs }).catch(() => {});
      for (const r of register) await invoke("push_register", { ...r, op: "register", hubs }).catch((e: unknown) => { failed.push({ gateway: r.gateway, why: said(e) }); });
      const doors = senders.filter((s): s is DoorSender => s.kind === "door");
      for (const d of status.doors ?? []) if (!doors.some((s) => s.gateway === d.gateway)) await invoke("push_door", { gateway: d.gateway, op: "unregister", detail, hubs }).catch(() => {});
      if (pushOn) for (const d of doors) await invoke("push_door", { gateway: d.gateway, op: "register", detail, hubs }).catch((e: unknown) => { failed.push({ gateway: d.gateway, why: said(e) }); });
      // without the person's key no home was asked: what was kept stands
      if (read.me) keepHubs(await syncHomes(homes, detail, pushOn, (gateway) => invoke<Endpoint>("push_sender_endpoint", { gateway }), hubFetch, kept, Date.now(), failed, unasked));
      told();
    } catch (e) { told(said(e)); }
  };
  running = (running ?? Promise.resolve()).then(go, go).catch(() => {});
  return running;
}

/** Before dropping a vault's bearer token on sign-out: unregister this device at the hub's push endpoint when this was
 *  the person's last owned vault on that hub, and unregister any push doors belonging to this vault in the shell.
 *  Best-effort on network failure (offline sign-out still wipes locally). */
export async function unregisterVaultNotifications(
  rec: VaultRecord,
  scope: { origin: string; vaultKey: string; isLastOwnedVaultOnHub: boolean },
  opts?: { fetch?: HubFetch; invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T> },
): Promise<void> {
  const f = opts?.fetch ?? hubFetch;
  if (scope.isLastOwnedVaultOnHub) {
    const off = async () => {
      const hit = hubsKept().find((k) => k.origin === scope.origin);
      if (hit) await f(rec, `/account/push/devices/${encodeURIComponent(hit.id)}`, { method: "DELETE" }).catch(() => null);
      return true;
    };
    if (inShell()) {
      const kept = hubsKept();
      if (kept.some((k) => k.origin === scope.origin)) { await off(); keepHubs(kept.filter((k) => k.origin !== scope.origin)); }
    } else {
      // a browser: in turn with its push syncs (webPush.ts), and its subscription goes with the last hub; without that
      // module (a build gone from the host) the hub is still told
      const w = await import("./webPush").catch(() => null);
      if (w) await w.forgetWebPushHub(scope.origin, off);
      else { await off(); keepHubs(hubsKept().filter((k) => k.origin !== scope.origin)); }
    }
  }
  const call = opts?.invoke ?? (inShell()
    ? (async <T>(cmd: string, args?: Record<string, unknown>) => (await import("@tauri-apps/api/core")).invoke<T>(cmd, args))
    : null);
  if (!call) return;
  try {
    const status = await call<PushStatus>("push_status");
    const detail: Detail = isDetail(status?.detail) ? status.detail : "sender";
    const hubs = knownHubs();
    const prefix = `/v/${encodeURIComponent(scope.vaultKey)}/`;
    const otherGateways = new Set(
      (status?.senders ?? [])
        .filter((s): s is DoorSender => s.kind === "door" && (!s.open || !s.open.startsWith(prefix)))
        .map((s) => s.gateway),
    );
    const toUnregister = new Set<string>();
    for (const s of status?.senders ?? []) {
      if (s.kind === "door" && s.open?.startsWith(prefix) && !otherGateways.has(s.gateway)) {
        toUnregister.add(s.gateway);
      }
    }
    if (scope.isLastOwnedVaultOnHub) {
      for (const d of status?.doors ?? []) {
        try {
          if (new URL(d.gateway).origin === scope.origin && !otherGateways.has(d.gateway)) {
            toUnregister.add(d.gateway);
          }
        } catch { /* ignore invalid gateway */ }
      }
    }
    for (const gateway of toUnregister) {
      await call("push_door", { gateway, op: "unregister", detail, hubs }).catch(() => {});
    }
  } catch { /* shell push unavailable */ }
}
