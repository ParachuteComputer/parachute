// A file the person picked, carried by the shell onto a record (docs/design/UPLOADS.md): `app.pick({bytes: false})`
// gives the applet a handle, never the bytes, and `vault.upload(id, handle)` sends the file here.
//
// Today's transport needs nothing new of the hub: a file up to PART goes up whole (its own name and extension, one
// attachment); a larger one in PART-sized pieces, each its own stored file (`.part`, kept as octet-stream) attached to
// the record in order, each with its SHA-256. After each piece the record's `upload` field says what has landed, so
// the record is the manifest: picked again and sent onto the same record, the pieces already there (same size, same
// hash) are not sent again. A piece is read alone (`Blob.slice`), so a file of any size holds PART in memory; a piece
// that fails on the network is tried again, waiting longer each time and for the device to be back online.
// When the hub has a resumable route (UPLOADS.md §6.1) it goes there instead, and the answer keeps this shape.

import type { ChosenFile } from "./modules/app.ts";
import { mediaType } from "./files.ts";

/** A piece: 8 MiB, far under every hub's limit (core's 100 MiB, Cloudflare's 100 MB a request). */
export const PART = 8 * 1024 * 1024;
/** The largest file an applet may have uploaded: 256 pieces. */
export const UPLOAD_MAX = 2 * 1024 * 1024 * 1024;

export type Part = { path: string; size: number; sha256: string; id: string | null };
/** The record's `upload` field: the file, and its pieces in order (one piece: the whole file). */
export type Manifest = { name: string; type: string; size: number; parts: Part[] };
export type Progress = { sent: number; size: number };

/** What it needs of the hub and the device (vaultDeps.ts gives the real ones). */
export type UploadIo = {
  /** The record's `upload` field as the hub has it now (and `uploaded`, earlier files' finished manifests), and the
   *  version it read. */
  read(): Promise<{ upload: unknown; uploaded?: unknown; updatedAt: string | null }>;
  /** One piece into the vault's storage; `onSent(loaded)` as its bytes go. */
  put(piece: Blob, name: string, type: string, onSent: (loaded: number) => void): Promise<{ path: string; original_name?: string }>;
  /** A stored piece onto the record; `name`, the name a file in one piece came with (the stored path keeps none of it). */
  attach(path: string, type: string, name?: string): Promise<{ id: string | null }>;
  /** Whether a stored file is attached to the record already (asked only when an attach is tried again: its first
   *  answer may have been lost after it landed). */
  attached(path: string): Promise<boolean>;
  /** The record's `upload` field set (the hub merges fields: nothing else changes), on version `updatedAt`; and
   *  `uploaded` with it when given. */
  write(upload: Manifest, updatedAt: string | null, uploaded?: Manifest[]): Promise<void>;
  hash(bytes: ArrayBuffer): Promise<string>;
  online(): boolean;
  /** Resolves when the device says it is online again, or after a few seconds (to look whether the screen closed). */
  whenOnline(): Promise<void>;
  sleep(ms: number): Promise<void>;
  /** The applet's screen is gone: stop between steps. */
  closed(): boolean;
};

/** How many times an offline device is waited on (each a few seconds, about ten minutes) in one spell offline before
 *  a step is tried anyway, and its tries count. */
const OFFLINE_LOOKS = 120;
/** Waits between tries of one step, about two minutes in all; time offline doesn't count. */
export const WAITS = [1000, 2000, 4000, 8000, 15000, 30000, 30000, 30000];

/** The hub's answer's status on an error, or 0 for none (the network). surface-client says most refusals only in its
 *  message ("POST /api/… failed (400): …"). */
export const statusOf = (e: unknown): number => {
  const s = (e as { status?: unknown } | null)?.status;
  if (typeof s === "number") return s;
  const m = /\bfailed \((\d{3})\)/.exec(String((e as Error)?.message ?? ""));
  return m ? Number(m[1]) : 0;
};
/** Worth trying again: no answer, a timeout, too many, a hub restarting; a sign-in being renewed. */
const again = (e: unknown) => { const s = statusOf(e); return s === 0 || s === 401 || s === 408 || s === 429 || s >= 500; };
export const conflict = (e: unknown) => statusOf(e) === 409 || /conflict/i.test(String((e as Error)?.message ?? e));

export class UploadError extends Error {}

/** A manifest as the hub kept it, or null for anything else. */
export function asManifest(raw: unknown): Manifest | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Record<string, unknown>;
  if (typeof m.name !== "string" || typeof m.type !== "string" || typeof m.size !== "number" || !Array.isArray(m.parts)) return null;
  const parts: Part[] = [];
  for (const p of m.parts as unknown[]) {
    const q = p as Record<string, unknown> | null;
    if (!q || typeof q.path !== "string" || typeof q.size !== "number" || typeof q.sha256 !== "string") return null;
    parts.push({ path: q.path, size: q.size, sha256: q.sha256, id: typeof q.id === "string" ? q.id : null });
  }
  return { name: m.name, type: m.type, size: m.size, parts };
}

/** One step of a long send, tried again while that can help (no answer, a timeout, a hub restarting): it waits for
 *  an offline device, longer after each failure, and stops when the applet's screen closes. `renew` is asked after a
 *  401 (a read takes the renewed sign-in, which the next try then goes with). Also what a recording is sent with
 *  (shell/recorder/send.ts). */
/** `patient: false`: a send something else keeps for later when it fails (a short voice note, which the outbox takes):
 *  tried once more at most (a sign-in renewed), with no wait for the device to be back online. */
export function stepper(io: Pick<UploadIo, "closed" | "online" | "whenOnline" | "sleep">, renew: () => Promise<unknown> = async () => {}, patient = true) {
  // looks at an offline device in this spell offline: the device back online starts the count again (one that says
  // offline all along is waited on once, about ten minutes, for the whole upload)
  let waited = 0;
  return async <T,>(what: string, run: () => Promise<T>): Promise<T> => {
    for (let tries = 0; ; ) {
      if (io.closed()) throw new UploadError("the applet's screen closed");
      // offline: wait for it, but not for ever on the device's word (a webview can say offline while it isn't)
      if (patient && !io.online() && waited++ < OFFLINE_LOOKS) { await io.whenOnline(); continue; }
      try { const r = await run(); if (io.online()) waited = 0; return r; } catch (e) {
        if (e instanceof UploadError || !again(e) || tries >= (patient ? WAITS.length : 1)) throw new UploadError(`${what}: ${e instanceof Error ? e.message.slice(0, 200) : "it failed"}`);
        await io.sleep(WAITS[tries++]);
        // a sign-in renewed meanwhile: a read takes the new one, which the next piece then goes with
        if (statusOf(e) === 401) await renew().catch(() => {});
      }
    }
  };
}

/** How many pieces a file of `size` goes up in. */
export const pieces = (size: number) => (size <= PART ? 1 : Math.ceil(size / PART));

/** The finished manifests of earlier files in pieces on a record (its `uploaded` field): each is listed as one file. */
export const asManifests = (raw: unknown): Manifest[] => (Array.isArray(raw) ? raw.map(asManifest).filter((m): m is Manifest => !!m) : []);

/** Every piece of the file is there: its pieces add up to its size. */
const finished = (m: Manifest) => m.parts.length === pieces(m.size) && m.parts.reduce((s, p) => s + p.size, 0) === m.size;

/** Send `file` (named `name`, of `type`) onto the record `io` writes to; the manifest when every piece is there. */
export async function uploadInParts(file: Blob, name: string, type: string, io: UploadIo, progress: (p: Progress) => void = () => {}): Promise<Manifest> {
  const size = file.size;
  if (!size) throw new UploadError("the file is empty");
  if (size > UPLOAD_MAX) throw new UploadError("the file is over 2 GB");
  const n = pieces(size);
  const piece = (i: number) => file.slice(i * PART, Math.min(size, (i + 1) * PART));
  const step = stepper(io, () => io.read());

  // what landed before: kept only while it is this file's, piece by piece (same size, same hash)
  const read = asManifest((await step("reading the record", () => io.read())).upload);
  // the same file is its name and size (the pieces' hashes check the rest)
  const other = !!read && (read.name !== name || read.size !== size);
  // another file's upload that finished is done with: this one takes the field. One still going stays, so it can
  // resume (picked again), and this file is refused.
  if (other && read.parts.length && !finished(read)) throw new UploadError(`this record holds another file's unfinished upload (${read.name.slice(0, 100)})`);
  // a finished one in several pieces moves to `uploaded` as this one takes the field: still listed (and detached) as
  // one file. (One in a single piece is a plain attachment: nothing to keep.)
  let retired = other && read.parts.length > 1 ? read : null;
  const was = other ? null : read;
  const m: Manifest = { name, type, size, parts: [] };
  for (const p of was?.parts.slice(0, n) ?? []) {
    const b = piece(m.parts.length);
    if (p.size !== b.size || p.sha256 !== await io.hash(await b.arrayBuffer())) break;
    m.parts.push(p);
  }
  // going on with what is there: its type as the record has it (a picker elsewhere may name it otherwise)
  if (m.parts.length) m.type = mediaType(was!.type) ?? type;
  let done = m.parts.reduce((s, p) => s + p.size, 0), last = 0;
  const say = (sent: number, force = false) => { const t = Date.now(); if (force || t - last >= 250) { last = t; progress({ sent, size }); } };
  say(done, true);

  for (let i = m.parts.length; i < n; i++) {
    const b = piece(i);
    // read once: hashed, and sent from the same bytes
    const bytes = await b.arrayBuffer();
    const sha = await io.hash(bytes);
    const body = new Blob([bytes]);
    const one = n === 1;
    const stored = await step(`piece ${i + 1} of ${n}`, () => io.put(body, one ? name : `${String(i + 1).padStart(4, "0")}.part`, one ? m.type : "application/octet-stream", (loaded) => say(done + Math.min(loaded, b.size))));
    let tried = false;
    const att = await step(`attaching piece ${i + 1}`, async () => {
      // tried before: it may have landed with its answer lost
      if (tried && await io.attached(stored.path)) return { id: null };
      tried = true;
      // a file in one piece shows by its own name (the hub's clean copy of it, else the picked file's: T-700 R2);
      // one in several is named by its upload manifest
      return one ? io.attach(stored.path, m.type, stored.original_name || name) : io.attach(stored.path, "application/octet-stream");
    });
    m.parts.push({ path: stored.path, size: b.size, sha256: sha, id: att.id });
    done += b.size;
    // the record says what landed: read fresh each time (the applet may write it too), once more on a conflict
    await step("saving what landed", async () => {
      for (let k = 0; ; k++) {
        const now = await io.read();
        // another upload of this file onto the record (another device) is further on: its list stays
        const there = asManifest(now.upload);
        if (there && there.name === name && there.size === size && there.parts.length > m.parts.length
          && m.parts.every((p, k) => there.parts[k].sha256 === p.sha256)) return;
        const same = (x: Manifest) => !!retired && x.name === retired.name && x.size === retired.size && x.parts[0]?.path === retired.parts[0]?.path;
        const uploaded = retired ? [...asManifests(now.uploaded).filter((x) => !same(x)), retired] : undefined;
        try { await io.write({ ...m, parts: [...m.parts] }, now.updatedAt, uploaded); retired = null; return; } catch (e) { if (!conflict(e) || k >= 3) throw e; }
      }
    });
    say(done, true);
  }
  // nothing new landed (all there before): the record already says so
  return m;
}

/** A file's SHA-256 as hex (WebCrypto). */
export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(d, (x) => x.toString(16).padStart(2, "0")).join("");
}

/** The files picked on one applet's screen, by the handle the applet holds (`f1`, `f2`…): only the shell holds them. */
export function chosenFiles() {
  const files = new Map<string, ChosenFile>();
  let next = 0;
  return {
    add(f: ChosenFile): string { const h = `f${++next}`; files.set(h, f); while (files.size > 50) files.delete(files.keys().next().value as string); return h; },
    get: (h: string): ChosenFile | undefined => files.get(h),
    clear: () => files.clear(),
  };
}
export type ChosenFiles = ReturnType<typeof chosenFiles>;
