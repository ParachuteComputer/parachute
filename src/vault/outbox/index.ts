// The outbox on this device (T-679 Phase 1, docs/design/OUTBOX.md): the store (store.ts), the sender (flusher.ts) on
// this device's vaults (hub.ts), started once with the shell, and what the shell and the applets ask of it: queue a
// write, list what waits, send now, and the person's own answers to what needs them (Discard, Save as plain note, Save
// as file).
import { deviceGrants } from "../../applet/grants";
import { inScope } from "../../applet/contract";
import { canVaultsWrite } from "../../applet/tiers";
import { inShell } from "../oauth";
import { bodyRev } from "../bodyRev";
import { onHubAnswered } from "../client";
import { findVault, listVaults, originOf, subscribeVaults, type VaultRecord } from "../store";
import { registerVaultForgetter } from "../forget";
import { createFlusher, pathWith, type Flusher } from "./flusher";
import { accountOf, hubFor } from "./hub";
import { deviceOutbox, type OutboxStore } from "./store";
import { ulid } from "./ulid";
import type { DiarizeOption } from "../transcription";
import { BLOB_MAX_NATIVE, BLOB_MAX_WEB, recordingIdsOf, unsent, type OutboxBlob, type OutboxItem, type OutboxPayload, type OutboxSubject } from "./types";

export type { OutboxItem } from "./types";

async function sha256(text: string): Promise<string | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  return [...new Uint8Array(await subtle.digest("SHA-256", new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Whether what queued an item may still do it, at this path (null: it may). The shell's own writes always may; an
 *  applet's only while its grant stands as it was when it queued, and only inside the folders that grant gave it. */
export function allowedNow(item: OutboxItem, path: string | null): string | null {
  const s = item.subject;
  if (s.kind === "shell") return null;
  const official = s.subject.split("\u0000")[1]?.startsWith("parachute:") ?? false;
  if (!official) {
    const g = deviceGrants().record(s.subject);
    if (!g || (g.expires && Date.parse(g.expires) <= Date.now())) return `${s.name} is no longer allowed here: open it and allow it again, or save this as a plain note.`;
    // allowed again since, for other folders or other rights: what it queued under the old grant waits for you
    if (s.scope !== undefined && g.scope !== s.scope) return `${s.name} is allowed differently now: save this as a plain note, or discard it.`;
  }
  if (s.vaults) {
    if (path !== null && !canVaultsWrite(path)) return `${s.name} may no longer write there.`;
    return null;
  }
  const folders = item.kind === "create" ? s.create : s.update;
  if (path !== null && !inScope(folders, path)) return `${s.name} may no longer write there.`;
  return null;
}

let flusher: Flusher | null = null;
const seenTokens = new Map<string, string>();

/** Start the sender for the life of the app (once). It wakes on events: an item queued, online, the app shown again,
 *  a hub answering any request, a sign-in renewed; a timer only for a failure's backoff. */
export function startOutbox(store: OutboxStore = deviceOutbox()): Flusher {
  if (flusher) return flusher;
  const f = createFlusher({
    store,
    hubFor: (item) => {
      const rec = findVault(item.vault.key);
      if (!rec || originOf(rec.issuer) !== item.vault.origin || rec.vault !== item.vault.name) return null;
      // another account signed in under the same name: not theirs to send
      const acct = accountOf(rec);
      if (item.vault.account && acct && acct !== item.vault.account) return null;
      return hubFor(rec);
    },
    allowed: allowedNow,
    bodyRev,
    sha256,
  });
  flusher = f;
  for (const v of listVaults()) seenTokens.set(v.key, v.accessToken);
  if (typeof window !== "undefined") {
    window.addEventListener("online", () => void f.sendNow());
    window.addEventListener("focus", () => void f.kick());
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void f.kick(); });
  }
  onHubAnswered((key) => f.reached(key));
  // a sign-in renewed (a new token for a vault: signed in again, refreshed, write given back): what waited for it goes
  subscribeVaults(() => {
    for (const v of listVaults()) {
      if (seenTokens.get(v.key) === v.accessToken) continue;
      seenTokens.set(v.key, v.accessToken);
      void f.signedIn(v.key, accountOf(v));
    }
  });
  void store.ready().then(() => f.kick(), () => {});
  return f;
}
/** The sender, started (the shell starts it; anything that queues makes sure). */
export const outboxSender = (): Flusher => flusher ?? startOutbox();
/** Tests. */
export const stopOutbox = () => { flusher?.stop(); flusher = null; seenTokens.clear(); };

export type StagedBlob = { key: string; bytes: ArrayBuffer; type: string; name?: string; width?: number; height?: number; seconds?: number; transcribe?: boolean; diarize?: DiarizeOption };

/** Queue a write: kept on disk before this answers. `after`: items it waits on (in the same vault). */
export async function queueWrite(rec: VaultRecord, subject: OutboxSubject, w: { kind: "create" | "change" | "attach"; record?: string; madeAt?: string; payload: OutboxPayload; after?: string[]; blobs?: OutboxItem["blobs"]; staged?: StagedBlob[] }, store: OutboxStore = deviceOutbox()): Promise<OutboxItem> {
  await store.ready();
  const id = ulid();
  const max = inShell() ? BLOB_MAX_NATIVE : BLOB_MAX_WEB;
  const blobs: OutboxBlob[] = [...(w.blobs ?? [])];
  for (const s of w.staged ?? []) {
    if (s.bytes.byteLength > max) throw new Error(`A file kept for later is ${Math.round(max / (1024 * 1024))} MB at most.`);
    await store.backend.blobPut(id, s.key, s.bytes);
    blobs.push({
      key: s.key,
      type: s.type,
      size: s.bytes.byteLength,
      ...(s.name !== undefined ? { name: s.name } : {}),
      ...(s.width !== undefined ? { width: s.width } : {}),
      ...(s.height !== undefined ? { height: s.height } : {}),
      ...(s.seconds !== undefined ? { seconds: s.seconds } : {}),
      ...(s.transcribe ? { transcribe: true } : {}),
      ...(s.diarize !== undefined ? { diarize: s.diarize } : {}),
    });
  }
  const after = (w.after ?? []).filter((a) => store.get(a)?.vault.key === rec.key);
  const madeAt = w.madeAt && !Number.isNaN(Date.parse(w.madeAt)) ? new Date(w.madeAt).toISOString() : new Date().toISOString();
  const item: OutboxItem = {
    id, kind: w.kind, record: w.kind === "create" ? id : w.record!,
    vault: { origin: originOf(rec.issuer), name: rec.vault, key: rec.key, account: accountOf(rec) },
    subject, madeAt, payload: w.payload, state: "waiting", tries: 0,
    ...(after.length ? { after } : {}), ...(blobs.length ? { blobs } : {}),
  };
  try { await store.put(item); } catch (e) { if (w.staged?.length) await store.backend.drop(id).catch(() => {}); throw e; }
  void outboxSender().kick();
  return item;
}

/** A change to a create still waiting (not sent yet) from the same writer: laid on it, so the record goes once, whole. */
export async function changeQueuedCreate(create: OutboxItem, payload: OutboxPayload, store: OutboxStore = deviceOutbox()): Promise<OutboxItem | null> {
  // only while no pass is sending (a create being sent can't take more): read again, then lay it on. A pass sending
  // now: null at once, and the change is queued on its own, after the create (the flusher holds it behind it)
  const lay = async () => { await store.reload(); return layOn(create.id, payload, store); };
  return (await store.backend.exclusive(lay, { ifAvailable: true })) ?? null;
}
/** A mark after every one the item has (each mark a distinct time, as the kept copy shows it). */
function laidAt(i: OutboxItem): string {
  const last = Date.parse(i.folded?.at(-1) ?? i.madeAt);
  return new Date(Math.max(Date.now(), (Number.isNaN(last) ? 0 : last) + 1)).toISOString();
}
async function layOn(id: string, payload: OutboxPayload, store: OutboxStore): Promise<OutboxItem | null> {
  const now = store.get(id);
  if (!now || now.kind !== "create" || now.state !== "waiting" || now.sentOnce) return null;
  const p = now.payload;
  const names = (have: OutboxPayload["tags"], change: OutboxPayload["tags"]) => {
    const list = new Set(Array.isArray(have) ? have : []);
    if (change && !Array.isArray(change)) { for (const n of change.add ?? []) list.add(n); for (const n of change.remove ?? []) list.delete(n); }
    return [...list];
  };
  const next: OutboxItem = { ...now, payload: { ...p, ...(payload.body !== undefined ? { body: payload.body } : {}), fields: { ...p.fields, ...payload.fields },
    tags: names(p.tags, payload.tags), types: names(p.types, payload.types) },
    // (when these words were laid on it: an edit written on the earlier ones isn't sent on these)
    folded: [...(now.folded ?? []), laidAt(now)] };
  await store.update(next);
  // (discarded meanwhile: not laid on it, so the change is queued on its own)
  return store.get(id) === next ? next : null;
}

/** The person's Discard (after they confirmed): gone from this device. */
export const discard = (id: string, store: OutboxStore = deviceOutbox()) => store.drop(id);

/** Its words as a plain note of the shell's own (Needs you → Save as plain note): in the same folder, under its name
 *  and " (saved MM-DD HH-MM)", none of its types or fields; the parked item goes. */
export async function saveAsPlainNote(id: string, store: OutboxStore = deviceOutbox()): Promise<OutboxItem | null> {
  const item = store.get(id);
  const rec = item ? findVault(item.vault.key) : null;
  if (!item || !rec) return null;
  const d = new Date(), two = (n: number) => String(n).padStart(2, "0");
  const path = pathWith(item.payload.path ?? "Notes/Saved", ` (saved ${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}-${two(d.getMinutes())})`);
  const made = await queueWrite(rec, { kind: "shell", name: "Parachute" }, { kind: "create", payload: { path, body: item.payload.body ?? "", naming: "time" } }, store);
  await store.drop(id);
  return made;
}

/** Its words as a file on this device (Needs you → Save as file; Sign out → Save as files): `<name>.md`. */
export function fileOf(item: OutboxItem): { name: string; bytes: ArrayBuffer; type: string } {
  const last = (item.payload.path ?? "Waiting note").split("/").pop() || "Waiting note";
  const name = `${last.replace(/\.[A-Za-z0-9]{1,8}$/, "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").trim().slice(0, 120) || "Waiting note"}.md`;
  return { name, bytes: new TextEncoder().encode(item.payload.body ?? "").buffer as ArrayBuffer, type: "text/markdown" };
}

/** What waits for one vault on this device, not sent yet (Sign out asks first when there is any). */
export const unsentFor = (key: string, store: OutboxStore = deviceOutbox()) => store.all().filter((i) => i.vault.key === key && unsent(i));

/** Signing out and discarding: what waited for that vault goes from this device. */
export async function discardVault(key: string, store: OutboxStore = deviceOutbox()): Promise<void> {
  await store.ready();
  for (const i of store.all()) if (i.vault.key === key) await store.drop(i.id);
}

registerVaultForgetter("outbox", async (scope) => {
  seenTokens.delete(scope.vaultKey);
  await discardVault(scope.vaultKey);
});

/** Unsent outbox attach items still referencing a local device recording (delete guard, §3.6). */
export const unsentForRecording = (recordingId: string, store: OutboxStore = deviceOutbox()): OutboxItem[] =>
  store.all().filter((i) => unsent(i) && i.kind === "attach" && recordingIdsOf(i).includes(recordingId));

/** Drop unsent attach items referencing a recording after the person confirmed removing it from this device. */
export async function discardRecordingAttaches(recordingId: string, store: OutboxStore = deviceOutbox()): Promise<void> {
  await store.ready().catch(() => {});
  for (const i of unsentForRecording(recordingId, store)) await store.drop(i.id).catch(() => {});
}

/** Unresolved conflict items whose original note is `recordId` in `vaultKey`. */
export const conflictsFor = (vaultKey: string, recordId: string, store: OutboxStore = deviceOutbox()): OutboxItem[] =>
  store.all().filter((i) => i.vault.key === vaultKey && i.state === "conflict" && i.copy?.of === recordId);

/** Mark a conflict item resolved after Keep mine / Use theirs / Keep both. */
export async function resolveConflictItem(id: string, last: string, store: OutboxStore = deviceOutbox()): Promise<void> {
  await store.ready();
  const item = store.get(id);
  if (!item) return;
  // (only while it is still kept: another tab's Discard holds)
  await store.update({ ...item, state: "done", doneAt: new Date().toISOString(), last });
}
