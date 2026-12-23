// What waits on this device to go to a vault (T-679 Phase 1, docs/design/OUTBOX.md). Pure: types and the small rules
// every side reads the same way.

import type { DiarizeOption } from "../transcription";

/** Which vault an item goes to: the hub's origin, the vault's name there, and the sign-in on this device it was
 *  written under (`key`, the app's vault key) with the account that sign-in is (`account`, the token's subject when
 *  the hub says one; null when it doesn't). An item goes only to that vault, under that account. */
export type OutboxVault = { origin: string; name: string; key: string; account: string | null };

/** Who queued it: an applet (its subject on this device, its name, and the folders its grant let it add to and change
 *  when it queued), or the shell itself. */
/** an applet: its grant subject, and the folders and scope that grant gave when it queued (sent only while the grant
 *  still gives the same scope) */
export type OutboxSubject = { kind: "applet"; subject: string; name: string; create: string[]; update: string[]; scope?: string; vaults?: true } | { kind: "shell"; name?: string };

export type OutboxKind = "create" | "change" | "attach" | "follow-up";
export type OutboxState = "waiting" | "sending" | "needs-sign-in" | "conflict" | "rejected" | "done";

/** A change to a record's types or tags. */
export type Names = { add?: string[]; remove?: string[] };

export type OutboxPayload = {
  /** create: where it goes; change: where the record was when it was read (for the rescue note and the sheet) */
  path?: string;
  body?: string;
  /** create: the types and tags it has; change: the names it gains and loses */
  types?: string[] | Names;
  tags?: string[] | Names;
  fields?: Record<string, unknown>;
  /** change: the version it was written on (the record's `updatedAt` and its body's revision then) */
  base?: { updatedAt: string; bodyRev?: string | null };
  /** create: what to do when another record holds the path (`time`: " HH-MM" after its name, then a number) */
  naming?: "time";
};

/** A file an item stages: kept beside it on this device (`key`), or one of the device's long recordings (`recording`).
 *  `uploaded`: the storage paths the file went to on earlier tries (looked for on the record before it is sent again);
 *  `done`: it is on the record (an item's later file that has to wait doesn't send it again). */
export type OutboxBlob =
  | { key: string; type: string; size: number; name?: string; width?: number; height?: number; seconds?: number; transcribe?: boolean; diarize?: DiarizeOption; uploaded?: string[]; done?: true }
  | { recording: string; subject?: string; inherits?: string[]; sheetFor?: string; type?: string; transcribe?: boolean; diarize?: DiarizeOption; done?: true };

export type OutboxItem = {
  /** a ULID the device made: for a create, the record's own id */
  id: string;
  vault: OutboxVault;
  subject: OutboxSubject;
  kind: OutboxKind;
  /** when it was written (ISO-8601, UTC): a create's `created_at` */
  madeAt: string;
  /** the record it makes or changes (a create's may move to a fresh ULID when its first one is used up) */
  record: string;
  /** items (in the same vault) that go first */
  after?: string[];
  payload: OutboxPayload;
  blobs?: OutboxBlob[];
  state: OutboxState;
  tries: number;
  /** `needs-sign-in` for this item alone: the hub refused it (a 403), not the sign-in, so the vault's others still go.
   *  `read-only`: the sign-in may not write (signing in again with write sends it); `this-one`: anything else it may
   *  not do there (its own `last` says what) */
  refused?: "read-only" | "this-one";
  /** what went wrong last, in plain words */
  last?: string;
  /** ms since the epoch: not tried again before */
  nextAttemptAt?: number;
  doneAt?: string;
  /** it was sent at least once and no answer came back (a dropped line, the app stopped): the next try looks first */
  sentOnce?: boolean;
  /** server errors (5xx) for this item, and when the first came */
  serverTries?: number;
  firstServerFailAt?: number;
  /** what it became: the record (and its path) it made or changed, an offline copy beside one changed meanwhile, a note
   *  that saved a change to a record that had gone */
  result?: { id: string; path?: string | null };
  copy?: { id: string; path: string; of: string };
  /** the record being written beside it (an offline copy, a recovered note): its id kept before it is sent */
  beside?: { id: string; path: string; as?: "copy" | "rescue" };
  rescued?: { id: string; path: string };
  /** a change or a create: when each later change folded or laid into it was written; only the last (`lastMark`) is
   *  the version it sends, the one an edit written on it names */
  folded?: string[];
};

/** When the words an item sends were written: its own, or the last change folded or laid into it. */
export const lastMark = (i: Pick<OutboxItem, "madeAt" | "folded">) => i.folded?.at(-1) ?? i.madeAt;

/** Kept done items, for the sheet's Sent: a week. */
export const DONE_KEEP_MS = 7 * 24 * 3600_000;
/** A file staged in a browser / on a device. */
export const BLOB_MAX_WEB = 25 * 1024 * 1024;
export const BLOB_MAX_NATIVE = 200 * 1024 * 1024;

/** Items not sent yet, the person's or the vault's to act on included. */
export const unsent = (i: OutboxItem) => i.state !== "done";
/** Those the person is asked about ("needs you"). */
export const needsYou = (i: OutboxItem) => i.state === "needs-sign-in" || i.state === "conflict" || i.state === "rejected";
/** One that holds all of its vault: the sign-in itself ended (not a write the hub refused alone). */
export const holdsVault = (i: Pick<OutboxItem, "state" | "refused">) => i.state === "needs-sign-in" && !i.refused;
/** One a sign-in with write sends: the sign-in ended, or it may only read. */
export const wantsSignIn = (i: Pick<OutboxItem, "state" | "refused">) => i.state === "needs-sign-in" && i.refused !== "this-one";
/** Those still going on their own. */
export const going = (i: OutboxItem) => i.state === "waiting" || i.state === "sending";
/** Device recording ids referenced by an item's blobs (for delete guards and Capture's recording list). */
export const recordingIdsOf = (i: OutboxItem): string[] => (i.blobs ?? []).flatMap((b) => ("recording" in b ? [b.recording] : []));

const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const STATES: readonly OutboxState[] = ["waiting", "sending", "needs-sign-in", "conflict", "rejected", "done"];
const KINDS: readonly OutboxKind[] = ["create", "change", "attach", "follow-up"];

/** An item read back from the store, or null when it isn't one (a newer build's, a damaged one: left alone). */
export function itemOf(v: unknown): OutboxItem | null {
  if (!plain(v) || typeof v.id !== "string" || !isUlid(v.id) || !plain(v.vault) || !plain(v.subject) || !plain(v.payload)) return null;
  if (!KINDS.includes(v.kind as OutboxKind) || !STATES.includes(v.state as OutboxState) || typeof v.madeAt !== "string" || typeof v.record !== "string") return null;
  const vault = v.vault as Record<string, unknown>;
  if (typeof vault.origin !== "string" || typeof vault.name !== "string" || typeof vault.key !== "string") return null;
  return { ...(v as unknown as OutboxItem), tries: typeof v.tries === "number" ? v.tries : 0 };
}

export const isUlid = (s: string) => /^[0-9A-HJKMNP-TV-Z]{26}$/.test(s);
